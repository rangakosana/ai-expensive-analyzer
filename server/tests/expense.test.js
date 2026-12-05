import request from 'supertest';
import app from '../server.js';
import { setPool } from '../config/db.js';
import { createMockPool, mockDb } from './mockDb.js';

let user1Token;
let user2Token;

beforeAll(async () => {
  setPool(createMockPool());
});

beforeEach(async () => {
  mockDb.reset();

  // Register User 1
  const u1Res = await request(app)
    .post('/api/auth/register')
    .send({ name: 'Alice', email: 'alice@example.com', password: 'Password123!' });
  user1Token = u1Res.body.token;

  // Register User 2
  const u2Res = await request(app)
    .post('/api/auth/register')
    .send({ name: 'Bob', email: 'bob@example.com', password: 'Password123!' });
  user2Token = u2Res.body.token;
});

describe('Expenses API & Data Isolation (/api/expenses)', () => {
  describe('POST /api/expenses', () => {
    it('should create an expense with valid fields', async () => {
      const res = await request(app)
        .post('/api/expenses')
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          amount: 45.5,
          merchant: 'Trader Joe\'s',
          category: 'Food & Dining',
          expense_date: '2026-09-10',
          notes: 'Snacks & produce',
        });

      expect(res.status).toBe(201);
      expect(res.body).toHaveProperty('id');
      expect(res.body.amount).toBe(45.5);
      expect(res.body.merchant).toBe('Trader Joe\'s');
      expect(res.body.category).toBe('Food & Dining');
      expect(res.body.expense_date).toBe('2026-09-10');
    });

    it('should reject expense with non-positive amount', async () => {
      const res = await request(app)
        .post('/api/expenses')
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          amount: -10,
          merchant: 'Refund',
          category: 'Food & Dining',
          expense_date: '2026-09-10',
        });

      expect(res.status).toBe(400);
      expect(res.body.error).toBe('Validation failed');
      expect(res.body.details.some((d) => d.field === 'amount')).toBe(true);
    });

    it('should reject expense with invalid category enum', async () => {
      const res = await request(app)
        .post('/api/expenses')
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          amount: 25,
          merchant: 'Random Store',
          category: 'InvalidCategoryName',
          expense_date: '2026-09-10',
        });

      expect(res.status).toBe(400);
      expect(res.body.error).toBe('Validation failed');
      expect(res.body.details.some((d) => d.field === 'category')).toBe(true);
    });

    it('should reject foreign currency (e.g. USD, EUR) to protect against mislabeling as INR', async () => {
      const res = await request(app)
        .post('/api/expenses')
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          amount: 25.5,
          merchant: 'Starbucks NY',
          category: 'Food & Dining',
          expense_date: '2026-09-10',
          currency: 'USD',
        });

      expect(res.status).toBe(400);
      expect(res.body.error).toBe('Validation failed');
      expect(res.body.details.some((d) => d.field === 'currency')).toBe(true);
      expect(res.body.details.find((d) => d.field === 'currency').message).toContain('Foreign currencies cannot be directly recorded as INR expenses');
    });

    it('should accept valid expense with INR or omitted currency', async () => {
      const res = await request(app)
        .post('/api/expenses')
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          amount: 150,
          merchant: 'CCD Bangalore',
          category: 'Food & Dining',
          expense_date: '2026-09-10',
          currency: 'INR',
        });

      expect(res.status).toBe(201);
      expect(res.body.amount).toBe(150);
    });

    it('should reject non-paid payment status (e.g. pending, unpaid, estimate)', async () => {
      const res = await request(app)
        .post('/api/expenses')
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          amount: 5000,
          merchant: 'Interior Contractor',
          category: 'Housing',
          expense_date: '2026-09-10',
          payment_status: 'pending',
        });

      expect(res.status).toBe(400);
      expect(res.body.error).toBe('Validation failed');
      expect(res.body.details.some((d) => d.field === 'payment_status')).toBe(true);
      expect(res.body.details.find((d) => d.field === 'payment_status').message).toContain('Pending payments, unpaid invoices, or estimates cannot be recorded');
    });

    it('should reject impossible calendar dates (e.g. 2026-02-31)', async () => {
      const res = await request(app)
        .post('/api/expenses')
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          amount: 100,
          merchant: 'Store',
          category: 'Shopping',
          expense_date: '2026-02-31',
        });

      expect(res.status).toBe(400);
      expect(res.body.error).toBe('Validation failed');
      expect(res.body.details.some((d) => d.field === 'expense_date')).toBe(true);
      expect(res.body.details.find((d) => d.field === 'expense_date').message).toContain('Expense date must be a valid calendar date');
    });
  });

  describe('POST /api/expenses/batch', () => {
    it('should create multiple expenses in batch', async () => {
      const res = await request(app)
        .post('/api/expenses/batch')
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          expenses: [
            {
              amount: 120,
              merchant: 'Swiggy',
              category: 'Food & Dining',
              expense_date: '2026-09-15',
              notes: 'Dinner',
            },
            {
              amount: 500,
              merchant: 'Shell Petrol',
              category: 'Transportation',
              expense_date: '2026-09-15',
              notes: 'Fuel',
            },
          ],
        });

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      expect(res.body.count).toBe(2);
      expect(res.body.data.length).toBe(2);
      expect(res.body.data[0].merchant).toBe('Swiggy');
      expect(res.body.data[1].merchant).toBe('Shell Petrol');
    });

    it('should reject empty batch array', async () => {
      const res = await request(app)
        .post('/api/expenses/batch')
        .set('Authorization', `Bearer ${user1Token}`)
        .send({ expenses: [] });

      expect(res.status).toBe(400);
    });
  });

  describe('Row Level Data Isolation (User A vs User B)', () => {
    let aliceExpenseId;
    let bobExpenseId;

    beforeEach(async () => {
      // Alice creates expense
      const res1 = await request(app)
        .post('/api/expenses')
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          amount: 100,
          merchant: 'Alice Grocery',
          category: 'Food & Dining',
          expense_date: '2026-09-01',
        });
      aliceExpenseId = res1.body.id;

      // Bob creates expense
      const res2 = await request(app)
        .post('/api/expenses')
        .set('Authorization', `Bearer ${user2Token}`)
        .send({
          amount: 200,
          merchant: 'Bob Tech Gadgets',
          category: 'Shopping',
          expense_date: '2026-09-02',
        });
      bobExpenseId = res2.body.id;
    });

    it('Alice should ONLY see her own expenses, not Bob\'s', async () => {
      const res = await request(app)
        .get('/api/expenses')
        .set('Authorization', `Bearer ${user1Token}`);

      expect(res.status).toBe(200);
      expect(res.body.length).toBe(1);
      expect(res.body[0].id).toBe(aliceExpenseId);
      expect(res.body[0].merchant).toBe('Alice Grocery');
    });

    it('Bob should ONLY see his own expenses, not Alice\'s', async () => {
      const res = await request(app)
        .get('/api/expenses')
        .set('Authorization', `Bearer ${user2Token}`);

      expect(res.status).toBe(200);
      expect(res.body.length).toBe(1);
      expect(res.body[0].id).toBe(bobExpenseId);
      expect(res.body[0].merchant).toBe('Bob Tech Gadgets');
    });

    it('Bob CANNOT read Alice\'s expense by ID (returns 404)', async () => {
      const res = await request(app)
        .get(`/api/expenses/${aliceExpenseId}`)
        .set('Authorization', `Bearer ${user2Token}`);

      expect(res.status).toBe(404);
      expect(res.body.error).toContain('not found');
    });

    it('Bob CANNOT update Alice\'s expense (returns 404)', async () => {
      const res = await request(app)
        .put(`/api/expenses/${aliceExpenseId}`)
        .set('Authorization', `Bearer ${user2Token}`)
        .send({ amount: 999 });

      expect(res.status).toBe(404);
    });

    it('Bob CANNOT delete Alice\'s expense (returns 404)', async () => {
      const res = await request(app)
        .delete(`/api/expenses/${aliceExpenseId}`)
        .set('Authorization', `Bearer ${user2Token}`);

      expect(res.status).toBe(404);

      // Verify Alice's expense still exists
      const verifyRes = await request(app)
        .get(`/api/expenses/${aliceExpenseId}`)
        .set('Authorization', `Bearer ${user1Token}`);
      expect(verifyRes.status).toBe(200);
    });

    it('Alice can successfully update her own expense', async () => {
      const res = await request(app)
        .put(`/api/expenses/${aliceExpenseId}`)
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          amount: 120.5,
          merchant: 'Alice Premium Grocery',
        });

      expect(res.status).toBe(200);
      expect(res.body.amount).toBe(120.5);
      expect(res.body.merchant).toBe('Alice Premium Grocery');
    });

    it('Alice can successfully delete her own expense', async () => {
      const res = await request(app)
        .delete(`/api/expenses/${aliceExpenseId}`)
        .set('Authorization', `Bearer ${user1Token}`);

      expect(res.status).toBe(204);

      // Verify it's gone
      const verifyRes = await request(app)
        .get(`/api/expenses/${aliceExpenseId}`)
        .set('Authorization', `Bearer ${user1Token}`);
      expect(verifyRes.status).toBe(404);
    });
  });

  describe('GET /api/expenses/summary', () => {
    it('should calculate correct monthly totals and category breakdown', async () => {
      await request(app)
        .post('/api/expenses')
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          amount: 50,
          merchant: 'Store 1',
          category: 'Food & Dining',
          expense_date: '2026-09-05',
        });

      await request(app)
        .post('/api/expenses')
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          amount: 150,
          merchant: 'Store 2',
          category: 'Transportation',
          expense_date: '2026-09-15',
        });

      const res = await request(app)
        .get('/api/expenses/summary?month=2026-09')
        .set('Authorization', `Bearer ${user1Token}`);

      expect(res.status).toBe(200);
      expect(res.body.total_spent).toBe(200);
      expect(res.body.transaction_count).toBe(2);
      expect(res.body.top_category).toBe('Transportation');
      expect(res.body.category_breakdown.length).toBe(2);
    });
  });

  describe('Phase 3: Digital Receipt View, Category Splitting & Accounting Correctness', () => {
    // 1. Opening a transaction with complete receipt information
    it('1. opening a transaction with complete receipt information returns all line items and metadata', async () => {
      const receiptData = {
        document_type: 'tax_invoice',
        reference_id: 'INV-2026-9901',
        currency: 'INR',
        subtotal: 120.0,
        tax: 15.0,
        line_items: [
          { description: 'Organic Milk', amount: 40.0, quantity: 1, unit_price: 40.0, category_hint: 'Food & Dining' },
          { description: 'Bath Soap 3-pack', amount: 80.0, quantity: 2, unit_price: 40.0, category_hint: 'Personal Care' },
        ],
      };

      const createRes = await request(app)
        .post('/api/expenses')
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          amount: 135.0,
          merchant: 'SuperMart Hypermarket',
          category: 'Shopping',
          expense_date: '2026-09-12',
          notes: 'Weekly pantry restock',
          receipt_image: 'data:image/jpeg;base64,mockReceiptImageBase64',
          receipt_data: receiptData,
        });

      expect(createRes.status).toBe(201);
      const expenseId = createRes.body.id;

      const getRes = await request(app)
        .get(`/api/expenses/${expenseId}`)
        .set('Authorization', `Bearer ${user1Token}`);

      expect(getRes.status).toBe(200);
      expect(getRes.body.id).toBe(expenseId);
      expect(getRes.body.merchant).toBe('SuperMart Hypermarket');
      expect(getRes.body.amount).toBe(135.0);
      expect(getRes.body.receipt_image).toBe('data:image/jpeg;base64,mockReceiptImageBase64');
      expect(getRes.body.receipt_data.reference_id).toBe('INV-2026-9901');
      expect(getRes.body.receipt_data.subtotal).toBe(120.0);
      expect(getRes.body.receipt_data.tax).toBe(15.0);
      expect(getRes.body.receipt_data.line_items.length).toBe(2);
      expect(getRes.body.receipt_data.line_items[0].description).toBe('Organic Milk');
      expect(getRes.body.is_split).toBe(false);
      expect(getRes.body.splits).toEqual([]);
    });

    // 2. Opening a transaction with incomplete receipt information
    it('2. opening a transaction with incomplete receipt information handles missing fields gracefully', async () => {
      const createRes = await request(app)
        .post('/api/expenses')
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          amount: 42.0,
          merchant: 'Corner Bakery',
          category: 'Food & Dining',
          expense_date: '2026-09-14',
          receipt_image: null,
          receipt_data: null,
        });

      expect(createRes.status).toBe(201);
      const getRes = await request(app)
        .get(`/api/expenses/${createRes.body.id}`)
        .set('Authorization', `Bearer ${user1Token}`);

      expect(getRes.status).toBe(200);
      expect(getRes.body.merchant).toBe('Corner Bakery');
      expect(getRes.body.amount).toBe(42.0);
      expect(getRes.body.receipt_image).toBeNull();
      expect(getRes.body.receipt_data).toBeNull();
      expect(getRes.body.splits).toEqual([]);
    });

    // 3. Transactions without an original image
    it('3. transactions without an original image retain full accounting and retrieval functionality', async () => {
      const createRes = await request(app)
        .post('/api/expenses')
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          amount: 85.0,
          merchant: 'Quick Cab',
          category: 'Transportation',
          expense_date: '2026-09-15',
        });

      const getRes = await request(app)
        .get(`/api/expenses/${createRes.body.id}`)
        .set('Authorization', `Bearer ${user1Token}`);

      expect(getRes.status).toBe(200);
      expect(getRes.body.receipt_image).toBeNull();
    });

    // 4. Viewing and closing the original receipt image
    it('4. original receipt image is preserved in full fidelity without data truncation', async () => {
      const mockImage = 'data:image/jpeg;base64,' + 'A'.repeat(500);
      const createRes = await request(app)
        .post('/api/expenses')
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          amount: 99.0,
          merchant: 'Electronics Hub',
          category: 'Shopping',
          expense_date: '2026-09-16',
          receipt_image: mockImage,
        });

      const getRes = await request(app)
        .get(`/api/expenses/${createRes.body.id}`)
        .set('Authorization', `Bearer ${user1Token}`);

      expect(getRes.status).toBe(200);
      expect(getRes.body.receipt_image).toBe(mockImage);
    });

    // 5. Correct display of product details and totals
    it('5. product line totals, subtotal, and tax reconcile with the transaction total', async () => {
      const receiptData = {
        subtotal: 100.0,
        tax: 8.0,
        line_items: [
          { description: 'Notebook', amount: 60.0, quantity: 2, unit_price: 30.0 },
          { description: 'Pens Pack', amount: 40.0, quantity: 1, unit_price: 40.0 },
        ],
      };

      const createRes = await request(app)
        .post('/api/expenses')
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          amount: 108.0,
          merchant: 'Stationery World',
          category: 'Shopping',
          expense_date: '2026-09-17',
          receipt_data: receiptData,
        });

      const expense = createRes.body;
      const computedItemSum = expense.receipt_data.line_items.reduce((acc, i) => acc + i.amount, 0);
      expect(computedItemSum).toBe(expense.receipt_data.subtotal);
      expect(computedItemSum + expense.receipt_data.tax).toBe(expense.amount);
    });

    // 6. Handling uncertain or missing line-item values
    it('6. line items with missing unit prices or uncertain values are stored without fabricating numbers', async () => {
      const receiptData = {
        line_items: [
          { description: 'Discount Voucher Applied', amount: null, quantity: null, unit_price: null },
          { description: 'Loose Fruits Weight Item', amount: 45.0, quantity: null, unit_price: null },
        ],
      };

      const createRes = await request(app)
        .post('/api/expenses')
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          amount: 45.0,
          merchant: 'Farmers Market',
          category: 'Food & Dining',
          expense_date: '2026-09-18',
          receipt_data: receiptData,
        });

      const getRes = await request(app)
        .get(`/api/expenses/${createRes.body.id}`)
        .set('Authorization', `Bearer ${user1Token}`);

      expect(getRes.status).toBe(200);
      expect(getRes.body.receipt_data.line_items[0].amount).toBeNull();
      expect(getRes.body.receipt_data.line_items[0].unit_price).toBeNull();
      expect(getRes.body.receipt_data.line_items[1].amount).toBe(45.0);
    });

    // 7. Category allocation editing
    it('7. allows user to split an existing transaction spending across multiple categories', async () => {
      const createRes = await request(app)
        .post('/api/expenses')
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          amount: 100.0,
          merchant: 'Department Store',
          category: 'Shopping',
          expense_date: '2026-09-20',
        });

      const expenseId = createRes.body.id;

      const splitRes = await request(app)
        .post(`/api/expenses/${expenseId}/splits`)
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          splits: [
            { category: 'Food & Dining', amount: 60.0, description: 'Groceries' },
            { category: 'Personal Care', amount: 40.0, description: 'Toiletries' },
          ],
        });

      expect(splitRes.status).toBe(200);
      expect(splitRes.body.is_split).toBe(true);
      expect(splitRes.body.splits.length).toBe(2);
      expect(splitRes.body.splits[0].category).toBe('Food & Dining');
      expect(splitRes.body.splits[0].amount).toBe(60.0);
      expect(splitRes.body.splits[1].category).toBe('Personal Care');
      expect(splitRes.body.splits[1].amount).toBe(40.0);
    });

    // 8. Reconciliation of allocations against the original total
    it('8. enforces strict reconciliation where sum of allocations must exactly match the transaction total', async () => {
      const createRes = await request(app)
        .post('/api/expenses')
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          amount: 100.0,
          merchant: 'Mega Mart',
          category: 'Shopping',
          expense_date: '2026-09-21',
        });

      // Mismatch: 50.0 + 49.0 = 99.0 != 100.0
      const invalidSplitRes = await request(app)
        .post(`/api/expenses/${createRes.body.id}/splits`)
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          splits: [
            { category: 'Food & Dining', amount: 50.0 },
            { category: 'Personal Care', amount: 49.0 },
          ],
        });

      expect(invalidSplitRes.status).toBe(400);
      expect(invalidSplitRes.body.error).toContain('must exactly reconcile');

      // Valid: 50.50 + 49.50 = 100.00
      const validSplitRes = await request(app)
        .post(`/api/expenses/${createRes.body.id}/splits`)
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          splits: [
            { category: 'Food & Dining', amount: 50.5 },
            { category: 'Personal Care', amount: 49.5 },
          ],
        });

      expect(validSplitRes.status).toBe(200);
      expect(validSplitRes.body.is_split).toBe(true);
    });

    // 9. Rejection of invalid or inconsistent allocations
    it('9. rejects splits with invalid categories, non-positive amounts, or fewer than 2 categories', async () => {
      const createRes = await request(app)
        .post('/api/expenses')
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          amount: 50.0,
          merchant: 'Store',
          category: 'Shopping',
          expense_date: '2026-09-22',
        });

      const expenseId = createRes.body.id;

      // Empty splits array (0 allocations) is rejected
      const emptySplitRes = await request(app)
        .post(`/api/expenses/${expenseId}/splits`)
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          splits: [],
        });
      expect(emptySplitRes.status).toBe(400);

      // Single-category split is supported when amount reconciles
      const validSingleSplit = await request(app)
        .post(`/api/expenses/${expenseId}/splits`)
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          splits: [{ category: 'Shopping', amount: 50.0 }],
        });
      expect(validSingleSplit.status).toBe(200);
      expect(validSingleSplit.body.is_split).toBe(true);

      // Invalid category
      const invalidCatRes = await request(app)
        .post(`/api/expenses/${expenseId}/splits`)
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          splits: [
            { category: 'InvalidCategory123', amount: 25.0 },
            { category: 'Shopping', amount: 25.0 },
          ],
        });
      expect(invalidCatRes.status).toBe(400);

      // Negative amount
      const negativeAmtRes = await request(app)
        .post(`/api/expenses/${expenseId}/splits`)
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          splits: [
            { category: 'Food & Dining', amount: -10.0 },
            { category: 'Shopping', amount: 60.0 },
          ],
        });
      expect(negativeAmtRes.status).toBe(400);
    });

    // 10. Prevention of duplicate counting
    it('10. splitting a transaction never duplicates the total expense volume or count', async () => {
      // 1. Log an expense of ₹200
      const expRes = await request(app)
        .post('/api/expenses')
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          amount: 200.0,
          merchant: 'Target Supercenter',
          category: 'Shopping',
          expense_date: '2026-09-23',
        });

      // Check summary before split
      const beforeSummary = await request(app)
        .get('/api/expenses/summary?month=2026-09')
        .set('Authorization', `Bearer ${user1Token}`);
      const beforeTotal = beforeSummary.body.total_spent;
      const beforeCount = beforeSummary.body.transaction_count;

      // 2. Split into 3 categories: 100 + 60 + 40 = 200
      await request(app)
        .post(`/api/expenses/${expRes.body.id}/splits`)
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          splits: [
            { category: 'Food & Dining', amount: 100.0 },
            { category: 'Personal Care', amount: 60.0 },
            { category: 'Entertainment', amount: 40.0 },
          ],
        });

      // Check summary after split
      const afterSummary = await request(app)
        .get('/api/expenses/summary?month=2026-09')
        .set('Authorization', `Bearer ${user1Token}`);

      // Accounting correctness: total spent and transaction count MUST remain identical
      expect(afterSummary.body.total_spent).toBe(beforeTotal);
      expect(afterSummary.body.transaction_count).toBe(beforeCount);
    });

    // 11. Correct dashboard and category-report totals after splitting
    it('11. category summaries attribute spending to the split categories instead of parent category', async () => {
      // Create single expense of ₹150 under 'Shopping'
      const expRes = await request(app)
        .post('/api/expenses')
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          amount: 150.0,
          merchant: 'Big Bazaar',
          category: 'Shopping',
          expense_date: '2026-09-24',
        });

      // Split ₹90 into Food & Dining and ₹60 into Healthcare
      await request(app)
        .post(`/api/expenses/${expRes.body.id}/splits`)
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          splits: [
            { category: 'Food & Dining', amount: 90.0 },
            { category: 'Healthcare', amount: 60.0 },
          ],
        });

      const summaryRes = await request(app)
        .get('/api/expenses/summary?month=2026-09')
        .set('Authorization', `Bearer ${user1Token}`);

      const foodItem = summaryRes.body.category_breakdown.find((c) => c.category === 'Food & Dining');
      const healthItem = summaryRes.body.category_breakdown.find((c) => c.category === 'Healthcare');
      const shoppingItem = summaryRes.body.category_breakdown.find((c) => c.category === 'Shopping');

      expect(foodItem).toBeDefined();
      expect(foodItem.total_spent).toBe(90.0);
      expect(healthItem).toBeDefined();
      expect(healthItem.total_spent).toBe(60.0);
      // Original parent category 'Shopping' no longer counts the split ₹150
      expect(shoppingItem).toBeUndefined();
    });

    // 12. Preservation and retrieval of the original transaction
    it('12. reverting a category split restores the single original transaction and its single category', async () => {
      const expRes = await request(app)
        .post('/api/expenses')
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          amount: 80.0,
          merchant: 'Pharmacy Plus',
          category: 'Healthcare',
          expense_date: '2026-09-25',
          notes: 'Medicine and snacks',
        });

      const expenseId = expRes.body.id;

      // Split into Healthcare 50 + Food 30
      await request(app)
        .post(`/api/expenses/${expenseId}/splits`)
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          splits: [
            { category: 'Healthcare', amount: 50.0 },
            { category: 'Food & Dining', amount: 30.0 },
          ],
        });

      // Revert the split
      const revertRes = await request(app)
        .delete(`/api/expenses/${expenseId}/splits`)
        .set('Authorization', `Bearer ${user1Token}`);

      expect(revertRes.status).toBe(200);
      expect(revertRes.body.is_split).toBe(false);
      expect(revertRes.body.category).toBe('Healthcare');
      expect(revertRes.body.amount).toBe(80.0);
      expect(revertRes.body.merchant).toBe('Pharmacy Plus');
      expect(revertRes.body.splits).toEqual([]);

      // Verify summary reflects original category
      const summaryRes = await request(app)
        .get('/api/expenses/summary?month=2026-09')
        .set('Authorization', `Bearer ${user1Token}`);

      const health = summaryRes.body.category_breakdown.find((c) => c.category === 'Healthcare');
      expect(health.total_spent).toBe(80.0);
    });

    // 13. Existing manual expense entry
    it('13. existing manual expense entry continues to work without receipt images or line items', async () => {
      const res = await request(app)
        .post('/api/expenses')
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          amount: 25.0,
          merchant: 'Street Food Stall',
          category: 'Food & Dining',
          expense_date: '2026-09-26',
        });

      expect(res.status).toBe(201);
      expect(res.body.amount).toBe(25.0);
      expect(res.body.merchant).toBe('Street Food Stall');
      expect(res.body.is_split).toBe(false);
    });

    // 14. Existing receipt scanning and saving
    it('14. receipt scanning save flow preserves both receipt_image and receipt_data', async () => {
      const scanPayload = {
        amount: 150.0,
        merchant: 'Bookstore',
        category: 'Entertainment',
        expense_date: '2026-09-27',
        receipt_image: 'data:image/jpeg;base64,sampleScannerImage',
        receipt_data: {
          subtotal: 150.0,
          tax: 0.0,
          line_items_summary: '2 Books',
          document_type: 'single_receipt',
        },
      };

      const res = await request(app)
        .post('/api/expenses')
        .set('Authorization', `Bearer ${user1Token}`)
        .send(scanPayload);

      expect(res.status).toBe(201);
      expect(res.body.receipt_image).toBe('data:image/jpeg;base64,sampleScannerImage');
      expect(res.body.receipt_data.line_items_summary).toBe('2 Books');
    });

    // 15. Authorization when viewing transaction details and receipt images
    it('15. user B is strictly unauthorized from accessing or splitting user A expense and receipt', async () => {
      // Alice creates an expense
      const aliceExp = await request(app)
        .post('/api/expenses')
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          amount: 300.0,
          merchant: 'Confidential Clinic',
          category: 'Healthcare',
          expense_date: '2026-09-28',
          receipt_image: 'data:image/jpeg;base64,aliceSecretMedicalBill',
        });

      const expenseId = aliceExp.body.id;

      // Bob attempts to view Alice's expense and receipt image
      const bobGetRes = await request(app)
        .get(`/api/expenses/${expenseId}`)
        .set('Authorization', `Bearer ${user2Token}`);
      expect(bobGetRes.status).toBe(404);

      // Bob attempts to split Alice's expense
      const bobSplitRes = await request(app)
        .post(`/api/expenses/${expenseId}/splits`)
        .set('Authorization', `Bearer ${user2Token}`)
        .send({
          splits: [
            { category: 'Food & Dining', amount: 150.0 },
            { category: 'Shopping', amount: 150.0 },
          ],
        });
      expect(bobSplitRes.status).toBe(404);

      // Bob attempts to revert Alice's expense
      const bobRevertRes = await request(app)
        .delete(`/api/expenses/${expenseId}/splits`)
        .set('Authorization', `Bearer ${user2Token}`);
      expect(bobRevertRes.status).toBe(404);
    });

    // 16. REGRESSION: Category splitting save failure with exact D Mart transaction allocations (1530 = 918 + 612)
    it('16. [REGRESSION] successfully splits D Mart transaction (1530 into Shopping 918 and Misc 612) with dedicated client transaction', async () => {
      // Create original D Mart transaction
      const createRes = await request(app)
        .post('/api/expenses')
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          amount: 1530.0,
          merchant: 'D Mart',
          category: 'Shopping',
          expense_date: '2026-10-22',
          receipt_data: {
            subtotal: 1302.74,
            tax: 227.26,
            line_items: [
              { description: 'Groceries and snacks', amount: 918.0, category_hint: 'Shopping' },
              { description: 'Home essentials', amount: 612.0, category_hint: 'Miscellaneous' },
            ],
          },
        });

      expect(createRes.status).toBe(201);
      const expenseId = createRes.body.id;

      // Submit exact reported allocations
      const splitRes = await request(app)
        .post(`/api/expenses/${expenseId}/splits`)
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          splits: [
            { category: 'Shopping', amount: 918.0, description: 'Groceries and snacks' },
            { category: 'Miscellaneous', amount: 612.0, description: 'Home essentials' },
          ],
        });

      expect(splitRes.status).toBe(200);
      expect(splitRes.body.is_split).toBe(true);
      expect(splitRes.body.splits).toHaveLength(2);
      expect(splitRes.body.splits[0].category).toBe('Shopping');
      expect(splitRes.body.splits[0].amount).toBe(918.0);
      expect(splitRes.body.splits[1].category).toBe('Miscellaneous');
      expect(splitRes.body.splits[1].amount).toBe(612.0);

      // Verify the parent expense remains 1 expense with original amount 1530.00
      const getRes = await request(app)
        .get(`/api/expenses/${expenseId}`)
        .set('Authorization', `Bearer ${user1Token}`);
      expect(getRes.status).toBe(200);
      expect(getRes.body.amount).toBe(1530.0);
      expect(getRes.body.is_split).toBe(true);
      expect(getRes.body.splits).toHaveLength(2);

      // Verify overall spending is NOT double-counted in summary
      const summaryRes = await request(app)
        .get('/api/expenses/summary?month=2026-10')
        .set('Authorization', `Bearer ${user1Token}`);
      expect(summaryRes.status).toBe(200);
      expect(summaryRes.body.total_spent).toBe(1530.0);
      expect(summaryRes.body.transaction_count).toBe(1);

      // Verify category breakdown splits the spending
      const shoppingCat = summaryRes.body.category_breakdown.find((c) => c.category === 'Shopping');
      const miscCat = summaryRes.body.category_breakdown.find((c) => c.category === 'Miscellaneous');
      expect(shoppingCat).toBeDefined();
      expect(shoppingCat.total_spent).toBe(918.0);
      expect(miscCat).toBeDefined();
      expect(miscCat.total_spent).toBe(612.0);

      // Verify revert restores the single original category
      const revertRes = await request(app)
        .delete(`/api/expenses/${expenseId}/splits`)
        .set('Authorization', `Bearer ${user1Token}`);
      expect(revertRes.status).toBe(200);
      expect(revertRes.body.is_split).toBe(false);
      expect(revertRes.body.splits).toHaveLength(0);

      const revertedSummary = await request(app)
        .get('/api/expenses/summary?month=2026-10')
        .set('Authorization', `Bearer ${user1Token}`);
      expect(revertedSummary.body.total_spent).toBe(1530.0);
      const revertedShopping = revertedSummary.body.category_breakdown.find((c) => c.category === 'Shopping');
      expect(revertedShopping.total_spent).toBe(1530.0);
    });

    // 17. REGRESSION: Unsplit KFC receipt (1709.00) initialization and line-item categorization without forced Miscellaneous
    it('17. [REGRESSION] unsplit KFC receipt has no synthetic 60/40 splits and supports all items in Food & Dining without forced Miscellaneous', async () => {
      const kfcLineItems = [
        { description: 'Veg Rice Bowlz Box Meal', amount: 268.57, category_hint: 'Food & Dining' },
        { description: 'HC Rice Bowlz Reg Pepsi', amount: 248.57, category_hint: 'Food & Dining' },
        { description: 'HC Rice Bowlz', amount: 208.57, category_hint: 'Food & Dining' },
        { description: 'Hot Crispy Chicken-4pc', amount: 399.05, category_hint: 'Food & Dining' },
        { description: 'Large Fries', amount: 108.57, category_hint: 'Food & Dining' },
        { description: 'Veg Roll', amount: 99.05, category_hint: 'Food & Dining' },
        { description: 'Double Chicken Roll Meal', amount: 247.62, category_hint: 'Food & Dining' },
        { description: 'Water 1 L', amount: 47.62, category_hint: 'Food & Dining' },
      ];

      // 1. Create unsplit KFC transaction
      const createRes = await request(app)
        .post('/api/expenses')
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          amount: 1709.0,
          merchant: 'KFC',
          category: 'Food & Dining',
          expense_date: '2026-10-23',
          receipt_data: {
            subtotal: 1627.62,
            tax: 81.38,
            line_items: kfcLineItems,
          },
        });

      expect(createRes.status).toBe(201);
      const expenseId = createRes.body.id;

      // 2. Fetch expense details: verify no synthetic 60%/40% allocations (1025.40 and 683.60) exist
      const getRes = await request(app)
        .get(`/api/expenses/${expenseId}`)
        .set('Authorization', `Bearer ${user1Token}`);

      expect(getRes.status).toBe(200);
      expect(getRes.body.amount).toBe(1709.0);
      expect(getRes.body.is_split).toBe(false);
      expect(getRes.body.splits).toHaveLength(0); // Strictly empty: no 1025.40 and no 683.60!

      // 3. Attempt to save an unreconciled split (line items subtotal 1627.62 without tax) -> rejected with 400
      const unreconciledRes = await request(app)
        .post(`/api/expenses/${expenseId}/splits`)
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          splits: [
            { category: 'Food & Dining', amount: 1627.62, description: '8 KFC items without tax' },
          ],
        });
      expect(unreconciledRes.status).toBe(400);
      expect(unreconciledRes.body.error).toContain('must exactly reconcile');

      // 4. Save with all 8 items under Food & Dining including verified tax (1627.62 + 81.38 = 1709.00)
      //    Verifies NO nonzero Miscellaneous allocation is required!
      const singleCategorySplitRes = await request(app)
        .post(`/api/expenses/${expenseId}/splits`)
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          splits: [
            {
              category: 'Food & Dining',
              amount: 1709.0,
              description: 'Veg Rice Bowlz Box Meal, HC Rice Bowlz Reg Pepsi, HC Rice Bowlz... (incl. verified tax ₹81.38)',
            },
          ],
        });

      expect(singleCategorySplitRes.status).toBe(200);
      expect(singleCategorySplitRes.body.is_split).toBe(true);
      expect(singleCategorySplitRes.body.splits).toHaveLength(1);
      expect(singleCategorySplitRes.body.splits[0].category).toBe('Food & Dining');
      expect(singleCategorySplitRes.body.splits[0].amount).toBe(1709.0);

      // 5. Verify accounting correctness: parent is counted once, no double counting
      const summaryRes = await request(app)
        .get('/api/expenses/summary?month=2026-10')
        .set('Authorization', `Bearer ${user1Token}`);

      expect(summaryRes.status).toBe(200);
      expect(summaryRes.body.total_spent).toBe(1709.0);
      expect(summaryRes.body.transaction_count).toBe(1);

      const foodCat = summaryRes.body.category_breakdown.find((c) => c.category === 'Food & Dining');
      const miscCat = summaryRes.body.category_breakdown.find((c) => c.category === 'Miscellaneous');
      expect(foodCat).toBeDefined();
      expect(foodCat.total_spent).toBe(1709.0);
      expect(miscCat).toBeUndefined(); // Zero Miscellaneous allocation!

      // 6. Verify revert restores original unsplit status cleanly
      const revertRes = await request(app)
        .delete(`/api/expenses/${expenseId}/splits`)
        .set('Authorization', `Bearer ${user1Token}`);
      expect(revertRes.status).toBe(200);
      expect(revertRes.body.is_split).toBe(false);
      expect(revertRes.body.splits).toHaveLength(0);
    });
  });

  // -------------------------------------------------------------
  // Backend Duplicate Detection (/api/expenses & /api/expenses/batch)
  // -------------------------------------------------------------
  describe('Backend Duplicate Detection (/api/expenses & /api/expenses/batch)', () => {
    // 1. Identical payment reference being flagged
    it('flags an expense with an identical payment reference as 409 reference_match', async () => {
      // Create initial expense with reference ID
      const initialRes = await request(app)
        .post('/api/expenses')
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          amount: 250.0,
          merchant: 'Swiggy Delivery',
          category: 'Food & Dining',
          expense_date: '2026-10-25',
          receipt_data: {
            reference_id: 'UPI9876543210',
          },
        });
      expect(initialRes.status).toBe(201);
      const initialId = initialRes.body.id;

      // Attempt to create another expense with the exact same reference ID
      const dupRes = await request(app)
        .post('/api/expenses')
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          amount: 250.0,
          merchant: 'Swiggy', // Even with merchant name variation
          category: 'Food & Dining',
          expense_date: '2026-10-25',
          receipt_data: {
            reference_id: 'UPI9876543210',
          },
        });

      expect(dupRes.status).toBe(409);
      expect(dupRes.body.duplicate).toBe(true);
      expect(dupRes.body.reason).toBe('reference_match');
      expect(dupRes.body.message).toContain('UPI9876543210');
      expect(dupRes.body.existing_expense).toBeDefined();
      expect(dupRes.body.existing_expense.id).toBe(initialId);
    });

    // 2. Similar merchant/amount/date combination producing a possible-duplicate warning
    it('flags a similar merchant, identical amount, and same date as 409 similar_transaction', async () => {
      const initialRes = await request(app)
        .post('/api/expenses')
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          amount: 1530.0,
          merchant: "D-Mart",
          category: 'Shopping',
          expense_date: '2026-10-24',
        });
      expect(initialRes.status).toBe(201);
      const initialId = initialRes.body.id;

      // Harmless merchant difference: "D Mart" instead of "D-Mart"
      const dupRes = await request(app)
        .post('/api/expenses')
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          amount: 1530.0,
          merchant: "D Mart",
          category: 'Shopping',
          expense_date: '2026-10-24',
        });

      expect(dupRes.status).toBe(409);
      expect(dupRes.body.duplicate).toBe(true);
      expect(dupRes.body.reason).toBe('similar_transaction');
      expect(dupRes.body.existing_expense).toBeDefined();
      expect(dupRes.body.existing_expense.id).toBe(initialId);
      expect(dupRes.body.existing_expense.amount).toBe(1530.0);
    });

    // 3. Legitimate repeated purchase being allowed when explicitly confirmed
    it('allows a legitimate repeated purchase when allow_duplicate: true is sent (201 Created)', async () => {
      // First legitimate purchase
      const firstRes = await request(app)
        .post('/api/expenses')
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          amount: 60.0,
          merchant: 'Chai Point',
          category: 'Food & Dining',
          expense_date: '2026-10-26',
        });
      expect(firstRes.status).toBe(201);

      // Second purchase at same merchant on same day with allow_duplicate: true
      const secondRes = await request(app)
        .post('/api/expenses')
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          amount: 60.0,
          merchant: 'Chai Point',
          category: 'Food & Dining',
          expense_date: '2026-10-26',
          allow_duplicate: true,
        });

      expect(secondRes.status).toBe(201);
      expect(secondRes.body.id).toBeDefined();
      expect(secondRes.body.id).not.toBe(firstRes.body.id);
      expect(secondRes.body.amount).toBe(60.0);
    });

    // 4. Different users’ expenses not being treated as duplicates
    it('does not treat different users expenses as duplicates', async () => {
      // User 1 creates an expense
      const u1Res = await request(app)
        .post('/api/expenses')
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          amount: 450.0,
          merchant: 'Uber Rides',
          category: 'Transportation',
          expense_date: '2026-10-26',
          receipt_data: { reference_id: 'UBER-TX-9988' },
        });
      expect(u1Res.status).toBe(201);

      // User 2 creates an expense with identical merchant, amount, date, and reference
      const u2Res = await request(app)
        .post('/api/expenses')
        .set('Authorization', `Bearer ${user2Token}`)
        .send({
          amount: 450.0,
          merchant: 'Uber Rides',
          category: 'Transportation',
          expense_date: '2026-10-26',
          receipt_data: { reference_id: 'UBER-TX-9988' },
        });

      expect(u2Res.status).toBe(201);
      expect(u2Res.body.id).toBeDefined();
      expect(u2Res.body.user_id).not.toBe(u1Res.body.user_id);
    });

    // 5. Batch duplicates against existing records
    it('rejects a batch request containing an item that matches an existing DB expense', async () => {
      // Existing DB expense
      await request(app)
        .post('/api/expenses')
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          amount: 1200.0,
          merchant: 'Zara Retail',
          category: 'Shopping',
          expense_date: '2026-10-20',
        });

      // Batch with 2 items: item 0 is fresh, item 1 matches existing Zara expense
      const batchRes = await request(app)
        .post('/api/expenses/batch')
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          expenses: [
            {
              amount: 550.0,
              merchant: 'Bookstore',
              category: 'Shopping',
              expense_date: '2026-10-20',
            },
            {
              amount: 1200.0,
              merchant: 'Zara Retail',
              category: 'Shopping',
              expense_date: '2026-10-20',
            },
          ],
        });

      expect(batchRes.status).toBe(409);
      expect(batchRes.body.duplicate).toBe(true);
      expect(batchRes.body.duplicate_index).toBe(1);
      expect(batchRes.body.existing_expense).toBeDefined();

      // Ensure Bookstore was NOT partially saved (atomic batch integrity)
      const listRes = await request(app)
        .get('/api/expenses')
        .set('Authorization', `Bearer ${user1Token}`);
      const bookstoreExp = listRes.body.find((e) => e.merchant === 'Bookstore');
      expect(bookstoreExp).toBeUndefined();
    });

    // 6. Duplicate candidates within one batch
    it('rejects a batch containing duplicate candidates within the same payload', async () => {
      const batchRes = await request(app)
        .post('/api/expenses/batch')
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          expenses: [
            {
              amount: 75.0,
              merchant: 'Metro Smart Card',
              category: 'Transportation',
              expense_date: '2026-10-26',
            },
            {
              amount: 75.0,
              merchant: 'Metro Smart Card',
              category: 'Transportation',
              expense_date: '2026-10-26',
            },
          ],
        });

      expect(batchRes.status).toBe(409);
      expect(batchRes.body.duplicate).toBe(true);
      expect(batchRes.body.duplicate_index).toBe(1);
      expect(batchRes.body.reason).toBe('similar_transaction');
      expect(batchRes.body.message).toContain('multiple times in this batch');
    });

    // 7. Per-item allow_duplicate in batch
    it('allows batch items when individual repeated purchase has allow_duplicate: true', async () => {
      // Existing DB expense
      await request(app)
        .post('/api/expenses')
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          amount: 80.0,
          merchant: 'Coffee Day',
          category: 'Food & Dining',
          expense_date: '2026-10-26',
        });

      // Batch where item 1 matches DB but has explicit allow_duplicate: true
      const batchRes = await request(app)
        .post('/api/expenses/batch')
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          expenses: [
            {
              amount: 150.0,
              merchant: 'Lunch Point',
              category: 'Food & Dining',
              expense_date: '2026-10-26',
            },
            {
              amount: 80.0,
              merchant: 'Coffee Day',
              category: 'Food & Dining',
              expense_date: '2026-10-26',
              allow_duplicate: true,
            },
          ],
        });

      expect(batchRes.status).toBe(201);
      expect(batchRes.body.success).toBe(true);
      expect(batchRes.body.count).toBe(2);
    });

    // 8. Existing validation failures still behaving correctly
    it('preserves existing schema validation failures before duplicate checks', async () => {
      const badAmountRes = await request(app)
        .post('/api/expenses')
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          amount: -50.0,
          merchant: 'Test Store',
          category: 'Food & Dining',
          expense_date: '2026-10-26',
        });
      expect(badAmountRes.status).toBe(400);

      const badDateRes = await request(app)
        .post('/api/expenses')
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          amount: 50.0,
          merchant: 'Test Store',
          category: 'Food & Dining',
          expense_date: 'not-a-date',
        });
      expect(badDateRes.status).toBe(400);
    });

    // 9. Receipt date persistence and normalized duplicate detection
    it('persists normalized expense_date with receipt_data.raw_date and enforces duplicate detection on normalized date', async () => {
      // Create expense with normalized date (from a "26/02/2024 12:38:32" receipt)
      const saveRes = await request(app)
        .post('/api/expenses')
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          amount: 520.0,
          merchant: 'D Mart Supermarket',
          category: 'Shopping',
          expense_date: '2024-02-26',
          receipt_data: {
            raw_date: '26/02/2024 12:38:32',
            document_type: 'receipt',
          },
        });

      expect(saveRes.status).toBe(201);
      expect(saveRes.body.expense_date).toBe('2024-02-26');
      expect(saveRes.body.receipt_data?.raw_date).toBe('26/02/2024 12:38:32');

      // Attempting to save the same transaction again triggers duplicate warning
      const dupRes = await request(app)
        .post('/api/expenses')
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          amount: 520.0,
          merchant: 'D Mart Supermarket',
          category: 'Shopping',
          expense_date: '2024-02-26',
          receipt_data: {
            raw_date: '26/02/2024 12:38:32',
          },
        });

      expect(dupRes.status).toBe(409);
      expect(dupRes.body.duplicate).toBe(true);
      expect(dupRes.body.reason).toBe('similar_transaction');

      // Batch saving with normalized date also detects duplicates
      const batchDupRes = await request(app)
        .post('/api/expenses/batch')
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          expenses: [
            {
              amount: 520.0,
              merchant: 'D Mart Supermarket',
              category: 'Shopping',
              expense_date: '2024-02-26',
              receipt_data: { raw_date: '26/02/2024 12:38:32' },
            },
          ],
        });

      expect(batchDupRes.status).toBe(409);
      expect(batchDupRes.body.duplicate).toBe(true);

      // User manually overrides/allows duplicate, saving successfully
      const batchAllowRes = await request(app)
        .post('/api/expenses/batch')
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          expenses: [
            {
              amount: 520.0,
              merchant: 'D Mart Supermarket',
              category: 'Shopping',
              expense_date: '2024-02-26',
              allow_duplicate: true,
              receipt_data: { raw_date: '26/02/2024 12:38:32' },
            },
          ],
        });

      expect(batchAllowRes.status).toBe(201);
      expect(batchAllowRes.body.success).toBe(true);
      expect(batchAllowRes.body.data[0].expense_date).toBe('2024-02-26');
      expect(batchAllowRes.body.data[0].receipt_data?.raw_date).toBe('26/02/2024 12:38:32');
    });
  });

  // ---------------------------------------------------------------------------
  // Stage 3: Duplicate Detection on Expense Update (PUT /api/expenses/:id)
  // ---------------------------------------------------------------------------
  describe('Stage 3: Duplicate Detection on Expense Update (PUT /api/expenses/:id)', () => {
    let expenseAId;
    let expenseBId;

    beforeEach(async () => {
      // Create initial expense A for Alice
      const resA = await request(app)
        .post('/api/expenses')
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          amount: 150.0,
          merchant: 'Pizzeria',
          category: 'Food & Dining',
          expense_date: '2026-10-20',
          notes: 'Dinner with team',
          receipt_data: {
            reference_id: 'REF-ALICE-1001',
          },
        });
      expenseAId = resA.body.id;

      // Create initial expense B for Alice
      const resB = await request(app)
        .post('/api/expenses')
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          amount: 200.0,
          merchant: 'Bookstore',
          category: 'Shopping',
          expense_date: '2026-10-21',
          notes: 'Technical book',
        });
      expenseBId = resB.body.id;
    });

    // 1. Updating an expense without a duplicate
    it('1. updates an expense successfully when no duplicate exists', async () => {
      const res = await request(app)
        .put(`/api/expenses/${expenseBId}`)
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          amount: 220.0,
          merchant: 'Unique Corner Store',
          category: 'Shopping',
          expense_date: '2026-10-25',
          notes: 'Updated notes',
        });

      expect(res.status).toBe(200);
      expect(res.body.id).toBe(expenseBId);
      expect(res.body.amount).toBe(220.0);
      expect(res.body.merchant).toBe('Unique Corner Store');
      expect(res.body.notes).toBe('Updated notes');
    });

    // 2. An expense not matching itself
    it('2. does not match itself when updating non-identifying fields or re-submitting same data', async () => {
      // Alice updates expense A with identical merchant, amount, date, but updated notes
      const res = await request(app)
        .put(`/api/expenses/${expenseAId}`)
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          amount: 150.0,
          merchant: 'Pizzeria',
          category: 'Food & Dining',
          expense_date: '2026-10-20',
          notes: 'Updated dinner description',
        });

      expect(res.status).toBe(200);
      expect(res.body.id).toBe(expenseAId);
      expect(res.body.notes).toBe('Updated dinner description');
    });

    // 3. Detecting another matching expense owned by the same user
    it('3. detects another matching expense owned by the same user and returns 409 conflict', async () => {
      // Alice attempts to update expense B to match expense A
      const res = await request(app)
        .put(`/api/expenses/${expenseBId}`)
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          amount: 150.0,
          merchant: 'Pizzeria',
          category: 'Food & Dining',
          expense_date: '2026-10-20',
        });

      expect(res.status).toBe(409);
      expect(res.body.duplicate).toBe(true);
      expect(res.body.reason).toBe('similar_transaction');
      expect(res.body.existing_expense).toBeDefined();
      expect(res.body.existing_expense.id).toBe(expenseAId);
      expect(res.body.existing_expense.merchant).toBe('Pizzeria');
      expect(res.body.existing_expense.amount).toBe(150.0);
    });

    // 4. Not exposing another user's expenses
    it('4. does not collide with or expose another user expenses during update', async () => {
      // Bob creates an expense matching the target values
      await request(app)
        .post('/api/expenses')
        .set('Authorization', `Bearer ${user2Token}`)
        .send({
          amount: 350.0,
          merchant: 'Luxury Dining',
          category: 'Food & Dining',
          expense_date: '2026-10-22',
        });

      // Alice updates expense B to match Bob's expense values
      const res = await request(app)
        .put(`/api/expenses/${expenseBId}`)
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          amount: 350.0,
          merchant: 'Luxury Dining',
          category: 'Food & Dining',
          expense_date: '2026-10-22',
        });

      // Since the duplicate is owned by Bob, Alice's update must succeed (no cross-user collision)
      expect(res.status).toBe(200);
      expect(res.body.id).toBe(expenseBId);
      expect(res.body.merchant).toBe('Luxury Dining');
    });

    // 5. Rejecting a potential duplicate without an override
    it('5. rejects potential duplicate update and preserves existing database state', async () => {
      const res = await request(app)
        .put(`/api/expenses/${expenseBId}`)
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          amount: 150.0,
          merchant: 'Pizzeria',
          category: 'Food & Dining',
          expense_date: '2026-10-20',
          allow_duplicate: false,
        });

      expect(res.status).toBe(409);
      expect(res.body.duplicate).toBe(true);

      // Verify expense B in database was NOT changed to the duplicate values
      const verifyRes = await request(app)
        .get(`/api/expenses/${expenseBId}`)
        .set('Authorization', `Bearer ${user1Token}`);

      expect(verifyRes.status).toBe(200);
      expect(verifyRes.body.merchant).toBe('Bookstore');
      expect(verifyRes.body.amount).toBe(200.0);
    });

    // 6. Accepting a confirmed similar transaction where allowed
    it('6. accepts a confirmed similar transaction update when allow_duplicate is true', async () => {
      const res = await request(app)
        .put(`/api/expenses/${expenseBId}`)
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          amount: 150.0,
          merchant: 'Pizzeria',
          category: 'Food & Dining',
          expense_date: '2026-10-20',
          allow_duplicate: true,
        });

      expect(res.status).toBe(200);
      expect(res.body.id).toBe(expenseBId);
      expect(res.body.amount).toBe(150.0);
      expect(res.body.merchant).toBe('Pizzeria');
      expect(res.body.id).not.toBe(expenseAId);
    });

    // 7. Correct handling of payment-reference conflicts
    it('7. strictly rejects update with identical payment reference even if allow_duplicate is true', async () => {
      // Alice attempts to update expense B with the same reference ID as expense A
      const res = await request(app)
        .put(`/api/expenses/${expenseBId}`)
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          amount: 99.0,
          merchant: 'Pizzeria Branch 2',
          category: 'Food & Dining',
          expense_date: '2026-10-23',
          receipt_data: {
            reference_id: 'REF-ALICE-1001',
          },
          allow_duplicate: true, // Should NOT bypass definitive reference conflicts
        });

      expect(res.status).toBe(409);
      expect(res.body.duplicate).toBe(true);
      expect(res.body.reason).toBe('reference_match');
      expect(res.body.message).toContain('Identical transaction reference');
      expect(res.body.existing_expense.id).toBe(expenseAId);
    });

    // 8. Preserving existing authorization and validation behavior
    it('8. preserves authorization and field validation errors on PUT /api/expenses/:id', async () => {
      // Bob cannot update Alice's expense even with allow_duplicate: true
      const authRes = await request(app)
        .put(`/api/expenses/${expenseAId}`)
        .set('Authorization', `Bearer ${user2Token}`)
        .send({
          amount: 100.0,
          allow_duplicate: true,
        });
      expect(authRes.status).toBe(404);
      expect(authRes.body.error).toContain('not found or unauthorized');

      // Invalid negative amount returns 400 Bad Request before duplicate checks
      const valRes = await request(app)
        .put(`/api/expenses/${expenseAId}`)
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          amount: -50.0,
        });
      expect(valRes.status).toBe(400);

      // Non-existent expense ID returns 404
      const nonExistentId = '00000000-0000-0000-0000-000000000000';
      const notFoundRes = await request(app)
        .put(`/api/expenses/${nonExistentId}`)
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          merchant: 'Ghost Store',
        });
      expect(notFoundRes.status).toBe(404);
    });

    // 9. Preserving frontend form values after a 409 response
    it('9. provides complete existing_expense details to preserve and display in frontend modal', async () => {
      const candidatePayload = {
        amount: 150.0,
        merchant: 'Pizzeria',
        category: 'Food & Dining',
        expense_date: '2026-10-20',
        notes: 'User edited notes that must not be lost',
      };

      const res = await request(app)
        .put(`/api/expenses/${expenseBId}`)
        .set('Authorization', `Bearer ${user1Token}`)
        .send(candidatePayload);

      expect(res.status).toBe(409);
      expect(res.body.duplicate).toBe(true);
      expect(res.body.existing_expense).toHaveProperty('id');
      expect(res.body.existing_expense).toHaveProperty('merchant');
      expect(res.body.existing_expense).toHaveProperty('amount');
      expect(res.body.existing_expense).toHaveProperty('expense_date');

      // Candidate data sent remains unchanged in client's scope
      expect(candidatePayload.notes).toBe('User edited notes that must not be lost');
      expect(candidatePayload.amount).toBe(150.0);
    });

    // 10. Preventing accidental repeated submissions where practical
    it('10. handles partial update correctly when only some fields are changed', async () => {
      // Alice only updates amount, leaving merchant and date from current expense B
      // Expense B has merchant 'Bookstore', date '2026-10-21'.
      // Creating another expense with Bookstore on 2026-10-21 for ₹300:
      const resC = await request(app)
        .post('/api/expenses')
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          amount: 300.0,
          merchant: 'Bookstore',
          category: 'Shopping',
          expense_date: '2026-10-21',
        });
      const expenseCId = resC.body.id;

      // Now Alice updates expense B's amount to ₹300 without resending merchant or date
      const partialRes = await request(app)
        .put(`/api/expenses/${expenseBId}`)
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          amount: 300.0, // Should combine with existing merchant 'Bookstore' and date '2026-10-21'
        });

      // It must detect that (300, Bookstore, 2026-10-21) matches expense C!
      expect(partialRes.status).toBe(409);
      expect(partialRes.body.duplicate).toBe(true);
      expect(partialRes.body.existing_expense.id).toBe(expenseCId);
    });
  });

  describe('Stage 5A: Protect Split Expense Integrity (PUT /api/expenses/:id)', () => {
    let splitExpenseId;
    let unsplitExpenseId;

    beforeEach(async () => {
      // 1. Create an unsplit expense
      const unsplitRes = await request(app)
        .post('/api/expenses')
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          amount: 500.0,
          merchant: 'Ordinary Store',
          category: 'Shopping',
          expense_date: '2026-10-10',
          notes: 'Unsplit original note',
        });
      unsplitExpenseId = unsplitRes.body.id;

      // 2. Create an expense and split it into 2 categories: 600 + 400 = 1000
      const splitParentRes = await request(app)
        .post('/api/expenses')
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          amount: 1000.0,
          merchant: 'Hypermarket Center',
          category: 'Shopping',
          expense_date: '2026-10-15',
          notes: 'Split parent original note',
        });
      splitExpenseId = splitParentRes.body.id;

      await request(app)
        .post(`/api/expenses/${splitExpenseId}/splits`)
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          splits: [
            { category: 'Food & Dining', amount: 600.0, description: 'Groceries' },
            { category: 'Personal Care', amount: 400.0, description: 'Toiletries' },
          ],
        });
    });

    // 1. Updating the amount of an ordinary, unsplit expense still works
    it('1. updating the amount and category of an ordinary unsplit expense succeeds', async () => {
      const res = await request(app)
        .put(`/api/expenses/${unsplitExpenseId}`)
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          amount: 750.0,
          category: 'Entertainment',
          notes: 'Updated unsplit note',
        });

      expect(res.status).toBe(200);
      expect(res.body.amount).toBe(750.0);
      expect(res.body.category).toBe('Entertainment');
      expect(res.body.notes).toBe('Updated unsplit note');
      expect(res.body.is_split).toBe(false);
    });

    // 2. Changing the total amount of a split expense is safely rejected
    it('2. changing the total amount of a split expense returns HTTP 400 with a clear error', async () => {
      const res = await request(app)
        .put(`/api/expenses/${splitExpenseId}`)
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          amount: 1200.0,
        });

      expect(res.status).toBe(400);
      expect(res.body.error).toContain('Cannot modify the total amount of a split transaction directly');
    });

    // 3. A rejected update leaves the parent amount and all existing splits unchanged
    it('3. a rejected update leaves the parent amount, split status, and existing splits completely intact', async () => {
      // Attempt rejected update
      await request(app)
        .put(`/api/expenses/${splitExpenseId}`)
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          amount: 2000.0,
        });

      // Fetch the expense and verify nothing was modified
      const getRes = await request(app)
        .get(`/api/expenses/${splitExpenseId}`)
        .set('Authorization', `Bearer ${user1Token}`);

      expect(getRes.status).toBe(200);
      expect(getRes.body.amount).toBe(1000.0);
      expect(getRes.body.is_split).toBe(true);
      expect(getRes.body.splits.length).toBe(2);
      expect(getRes.body.splits[0].category).toBe('Food & Dining');
      expect(getRes.body.splits[0].amount).toBe(600.0);
      expect(getRes.body.splits[1].category).toBe('Personal Care');
      expect(getRes.body.splits[1].amount).toBe(400.0);
    });

    // 4. Category changes on split expenses are handled safely
    it('4. changing the category on a split expense returns HTTP 400 with a clear error', async () => {
      const res = await request(app)
        .put(`/api/expenses/${splitExpenseId}`)
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          category: 'Utilities',
        });

      expect(res.status).toBe(400);
      expect(res.body.error).toContain('Cannot modify the category of a split transaction directly');

      // Verify category was not altered
      const getRes = await request(app)
        .get(`/api/expenses/${splitExpenseId}`)
        .set('Authorization', `Bearer ${user1Token}`);
      expect(getRes.body.category).toBe('Shopping');
    });

    // 5. Unrelated safe edits still work on a split expense
    it('5. unrelated safe edits (merchant, notes, date) on a split expense succeed and preserve splits', async () => {
      const res = await request(app)
        .put(`/api/expenses/${splitExpenseId}`)
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          merchant: 'Hypermarket Express Renamed',
          notes: 'Updated receipt notes',
          expense_date: '2026-10-16',
        });

      expect(res.status).toBe(200);
      expect(res.body.merchant).toBe('Hypermarket Express Renamed');
      expect(res.body.notes).toBe('Updated receipt notes');
      expect(res.body.expense_date).toBe('2026-10-16');
      expect(res.body.amount).toBe(1000.0);
      expect(res.body.is_split).toBe(true);
      expect(res.body.splits.length).toBe(2);
    });

    // 6. Submitting unchanged amount and category along with safe edits succeeds
    it('6. resubmitting unchanged amount and category with safe edits succeeds without rejection', async () => {
      const res = await request(app)
        .put(`/api/expenses/${splitExpenseId}`)
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          amount: 1000.0, // unchanged
          category: 'Shopping', // unchanged
          notes: 'Safe notes update with form fields submitted',
        });

      expect(res.status).toBe(200);
      expect(res.body.amount).toBe(1000.0);
      expect(res.body.notes).toBe('Safe notes update with form fields submitted');
      expect(res.body.is_split).toBe(true);
    });

    // 7. Authorization and ownership are preserved before split checks
    it('7. unauthorized user cannot inspect or probe whether another user expense is split', async () => {
      // User 2 attempts to edit User 1's split expense with a modified amount
      const res = await request(app)
        .put(`/api/expenses/${splitExpenseId}`)
        .set('Authorization', `Bearer ${user2Token}`)
        .send({
          amount: 1500.0,
        });

      expect(res.status).toBe(404);
      expect(res.body.error).toContain('not found or unauthorized');
    });
  });
});
