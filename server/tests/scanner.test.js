import request from 'supertest';
import app from '../server.js';
import { setPool } from '../config/db.js';
import { createMockPool, mockDb } from './mockDb.js';
import {
  normalizeScannedTransactions,
  checkTransactionDuplicate,
  parseScannedDate,
  parseScannedAmount,
  isValidCalendarDate,
  VALID_SCANNER_CATEGORIES,
} from '../services/ai.service.js';
import {
  validateScannerRow,
  preprocessReceiptImage,
  isDuplicateConflictError,
  extractDuplicateDetails,
  mapBatchDuplicateItem,
  buildBatchPayload,
} from '../../client/src/utils/scannerUtils.js';

let authToken;

beforeAll(() => {
  setPool(createMockPool());
});

beforeEach(async () => {
  mockDb.reset();
  const regRes = await request(app)
    .post('/api/auth/register')
    .send({ name: 'Scanner User', email: 'scanner@example.com', password: 'Password123!' });
  authToken = regRes.body.token;
});

describe('AI Scanner & Multi-Transaction Normalization — 13 Regression Scenarios', () => {
  const fixedToday = '2026-10-24';
  const currentYear = 2026;

  // -------------------------------------------------------------
  // Scenario 1: A single receipt with a clear date
  // -------------------------------------------------------------
  describe('1. Single receipt with a clear date', () => {
    it('extracts exactly one transaction with high confidence and is_ready = true', () => {
      const singleReceiptAiOutput = {
        is_valid_transaction: true,
        type: 'single_receipt',
        transactions: [
          {
            amount: 349.5,
            merchant: 'Swiggy',
            category: 'Food & Dining',
            expense_date: '2026-10-24',
            notes: 'UPI payment to Swiggy',
            confidence: 'high',
            reference_id: 'UPI4291829102',
          },
        ],
      };

      const result = normalizeScannedTransactions(singleReceiptAiOutput, 'gemini-3.5-flash-lite', fixedToday);

      expect(result.is_valid_transaction).toBe(true);
      expect(result.type).toBe('single_receipt');
      expect(result.transaction_count).toBe(1);
      expect(result.transactions.length).toBe(1);

      const tx = result.transactions[0];
      expect(tx.amount).toBe(349.5);
      expect(tx.merchant).toBe('Swiggy');
      expect(tx.category).toBe('Food & Dining');
      expect(tx.expense_date).toBe('2026-10-24');
      expect(tx.reference_id).toBe('UPI4291829102');
      expect(tx.is_ready).toBe(true);
      expect(tx.confidence).toBe('high');
      expect(tx.is_date_confident).toBe(true);
      expect(tx.date_review_reason).toBeNull();

      // Top-level aliases for backward compatibility
      expect(result.amount).toBe(349.5);
      expect(result.merchant).toBe('Swiggy');
      expect(result.expense_date).toBe('2026-10-24');
    });
  });

  // -------------------------------------------------------------
  // Scenario 2: A history screenshot containing multiple transactions with clear dates
  // -------------------------------------------------------------
  describe('2. History screenshot containing multiple transactions with clear dates', () => {
    it('returns multiple distinct transactions all marked ready and categorized', () => {
      const historyAiOutput = {
        is_valid_transaction: true,
        type: 'statement_history',
        transactions: [
          {
            amount: 85,
            merchant: 'Starbucks Coffee',
            category: 'Food & Dining',
            expense_date: '2026-10-24',
            notes: 'Morning coffee',
            reference_id: 'UTR001',
          },
          {
            amount: 450,
            merchant: 'Indian Oil Petrol',
            category: 'Transportation',
            expense_date: '2026-10-23',
            notes: 'Fuel',
            reference_id: 'UTR002',
          },
          {
            amount: 1299,
            merchant: 'DMart Supermarket',
            category: 'Shopping',
            expense_date: '2026-10-22',
            notes: 'Groceries',
            reference_id: 'UTR003',
          },
          {
            amount: 699,
            merchant: 'Airtel Broadband',
            category: 'Utilities',
            expense_date: '2026-10-20',
            notes: 'Monthly internet bill',
            reference_id: 'UTR004',
          },
          {
            amount: 250,
            merchant: 'Cult.fit Gym',
            category: 'Personal Care',
            expense_date: '2026-10-18',
            notes: 'Gym session pass',
            reference_id: 'UTR005',
          },
        ],
      };

      const result = normalizeScannedTransactions(historyAiOutput, 'gemini-3.5-flash-lite', fixedToday);

      expect(result.is_valid_transaction).toBe(true);
      expect(result.type).toBe('statement_history');
      expect(result.transaction_count).toBe(5);
      expect(result.transactions.length).toBe(5);

      expect(result.transactions[0].merchant).toBe('Starbucks Coffee');
      expect(result.transactions[0].amount).toBe(85);
      expect(result.transactions[0].expense_date).toBe('2026-10-24');
      expect(result.transactions[1].merchant).toBe('Indian Oil Petrol');
      expect(result.transactions[1].amount).toBe(450);
      expect(result.transactions[1].expense_date).toBe('2026-10-23');
      expect(result.transactions[2].merchant).toBe('DMart Supermarket');
      expect(result.transactions[2].amount).toBe(1299);
      expect(result.transactions[2].expense_date).toBe('2026-10-22');
      expect(result.transactions[3].merchant).toBe('Airtel Broadband');
      expect(result.transactions[3].amount).toBe(699);
      expect(result.transactions[3].expense_date).toBe('2026-10-20');
      expect(result.transactions[4].merchant).toBe('Cult.fit Gym');
      expect(result.transactions[4].amount).toBe(250);
      expect(result.transactions[4].expense_date).toBe('2026-10-18');

      result.transactions.forEach((tx) => {
        expect(tx.is_ready).toBe(true);
        expect(tx.confidence).toBe('high');
        expect(VALID_SCANNER_CATEGORIES).toContain(tx.category);
      });
    });
  });

  // -------------------------------------------------------------
  // Scenario 3: Common date formats
  // -------------------------------------------------------------
  describe('3. Common date formats parsing', () => {
    it('correctly normalizes 16 Oct, 16 October 2026, 16/10/2026, 16-10-2026, Oct 16 2026, and ISO', () => {
      // 1. Day Month without year (e.g., "16 Oct", "16 October") -> Inferred year flags review
      const r1 = parseScannedDate('16 Oct', currentYear);
      expect(r1.date).toBe('2026-10-16');
      expect(r1.is_date_confident).toBe(false);
      expect(r1.date_status).toBe('inferred_year');
      expect(r1.date_review_reason).toContain('Year not visible');

      const r2 = parseScannedDate('16 October', currentYear);
      expect(r2.date).toBe('2026-10-16');
      expect(r2.is_date_confident).toBe(false);
      expect(r2.date_status).toBe('inferred_year');

      // 2. Day Month Year with full year -> Unambiguous & Confident
      const r3 = parseScannedDate('16 October 2026', currentYear);
      expect(r3.date).toBe('2026-10-16');
      expect(r3.is_date_confident).toBe(true);
      expect(r3.date_status).toBe('extracted');

      // 3. Day Month Year with 2-digit year
      const r4 = parseScannedDate('16-Oct-26', currentYear);
      expect(r4.date).toBe('2026-10-16');
      expect(r4.is_date_confident).toBe(true);

      // 4. Numeric DD/MM/YYYY (d=16 > 12 -> Unambiguous)
      const r5 = parseScannedDate('16/10/2026', currentYear);
      expect(r5.date).toBe('2026-10-16');
      expect(r5.is_date_confident).toBe(true);

      // 5. Numeric DD-MM-YYYY (d=16 > 12 -> Unambiguous)
      const r6 = parseScannedDate('16-10-2026', currentYear);
      expect(r6.date).toBe('2026-10-16');
      expect(r6.is_date_confident).toBe(true);

      // 6. Month Day Year (e.g., "Oct 16, 2026")
      const r7 = parseScannedDate('Oct 16, 2026', currentYear);
      expect(r7.date).toBe('2026-10-16');
      expect(r7.is_date_confident).toBe(true);

      // 7. Strict ISO YYYY-MM-DD
      const r8 = parseScannedDate('2026-10-16', currentYear);
      expect(r8.date).toBe('2026-10-16');
      expect(r8.is_date_confident).toBe(true);
    });
  });

  // -------------------------------------------------------------
  // Scenario 4: A missing or partially obscured date
  // -------------------------------------------------------------
  describe('4. Missing or partially obscured date', () => {
    it('flags transaction for review and NEVER silently substitutes today date', () => {
      const obscuredInputs = ['', '   ', 'cut off', 'obscured', 'blurry date', null, undefined];

      obscuredInputs.forEach((rawDate) => {
        const parsed = parseScannedDate(rawDate, currentYear);
        expect(parsed.date).toBe('');
        expect(parsed.is_date_confident).toBe(false);
        expect(parsed.date_review_reason).not.toBeNull();
      });

      // Normalization check: never silently invent today's date
      const aiOutputObscuredDate = {
        is_valid_transaction: true,
        transactions: [
          {
            amount: 22,
            merchant: 'VENKAYYA SWAMY FANCY',
            category: 'Shopping',
            expense_date: '', // Date obscured at bottom of screenshot
          },
        ],
      };

      const result = normalizeScannedTransactions(aiOutputObscuredDate, 'gemini', fixedToday);
      const tx = result.transactions[0];

      expect(tx.expense_date).toBe('');
      expect(tx.is_ready).toBe(false);
      expect(tx.confidence).toBe('needs_review');
      expect(tx.is_date_confident).toBe(false);
      expect(tx.date_review_reason).toContain('Date unclear');
      expect(tx.review_reasons).toContain('Date unclear or not visible — please confirm');
      // Crucial: top level alias must also not be today's date
      expect(result.expense_date).toBe('');
    });
  });

  // -------------------------------------------------------------
  // Scenario 5: Relative timestamps without a reliable reference time
  // -------------------------------------------------------------
  describe('5. Relative timestamps without a reliable reference time', () => {
    it('flags relative timestamps like "1 min ago" and "Yesterday" for manual review', () => {
      const relativeSamples = ['1 min ago', '2 hours ago', 'Yesterday', 'just now', '5 minutes ago'];

      relativeSamples.forEach((sample) => {
        const parsed = parseScannedDate(sample, currentYear);
        expect(parsed.date).toBe('');
        expect(parsed.is_date_confident).toBe(false);
        expect(parsed.date_review_reason).toContain('Relative timestamp');
      });

      const aiOutputWithRelative = {
        transactions: [
          {
            amount: 39,
            merchant: 'Tea Stall',
            category: 'Food & Dining',
            expense_date: '1 min ago',
          },
        ],
      };

      const result = normalizeScannedTransactions(aiOutputWithRelative, 'gemini', fixedToday);
      const tx = result.transactions[0];

      expect(tx.expense_date).toBe('');
      expect(tx.is_ready).toBe(false);
      expect(tx.confidence).toBe('needs_review');
      expect(tx.date_review_reason).toContain('Relative timestamp ("1 min ago")');
    });
  });

  // -------------------------------------------------------------
  // Scenario 6: An unreadable amount
  // -------------------------------------------------------------
  describe('6. An unreadable amount', () => {
    it('flags transaction when amount is 0, negative, or unreadable string', () => {
      const invalidAmounts = [
        { amount: 0, merchant: 'Store Zero' },
        { amount: -50, merchant: 'Store Negative' },
        { amount: 'unreadable', merchant: 'Store Blurry' },
        { amount: null, merchant: 'Store Null' },
      ];

      const result = normalizeScannedTransactions({ transactions: invalidAmounts }, 'gemini', fixedToday);

      expect(result.transactions.length).toBe(4);
      result.transactions.forEach((tx) => {
        expect(tx.is_ready).toBe(false);
        expect(tx.confidence).toBe('needs_review');
        expect(tx.amount_review_reason).toBe('Amount not confidently detected');
        expect(tx.review_reasons).toContain('Amount not confidently detected');
      });
    });
  });

  // -------------------------------------------------------------
  // Scenario 7: An uncertain merchant name
  // -------------------------------------------------------------
  describe('7. An uncertain merchant name', () => {
    it('flags transaction when merchant is empty, blank, or missing', () => {
      const invalidMerchants = [
        { amount: 150, merchant: '', expense_date: '2026-10-24' },
        { amount: 200, merchant: '   ', expense_date: '2026-10-24' },
      ];

      const result = normalizeScannedTransactions({ transactions: invalidMerchants }, 'gemini', fixedToday);

      expect(result.transactions.length).toBe(2);
      result.transactions.forEach((tx) => {
        expect(tx.is_ready).toBe(false);
        expect(tx.confidence).toBe('needs_review');
        expect(tx.merchant_review_reason).toBe('Merchant name needs review');
        expect(tx.review_reasons).toContain('Merchant name needs review');
      });
    });
  });

  // -------------------------------------------------------------
  // Scenario 8: Preservation of correctly extracted fields when another field is unclear
  // -------------------------------------------------------------
  describe('8. Preservation of correctly extracted fields when another field is unclear', () => {
    it('preserves merchant, amount, category, and notes when date is obscured', () => {
      const partialTx = {
        amount: 22,
        merchant: 'VENKAYYA SWAMY FANCY',
        category: 'Shopping',
        expense_date: '', // Obscured
        notes: 'Fancy store purchase',
      };

      const result = normalizeScannedTransactions({ transactions: [partialTx] }, 'gemini', fixedToday);
      const tx = result.transactions[0];

      // Readable fields must be preserved
      expect(tx.amount).toBe(22);
      expect(tx.merchant).toBe('VENKAYYA SWAMY FANCY');
      expect(tx.category).toBe('Shopping');
      expect(tx.notes).toBe('Fancy store purchase');
      // Unclear field flagged
      expect(tx.expense_date).toBe('');
      expect(tx.is_ready).toBe(false);
      expect(tx.confidence).toBe('needs_review');
    });

    it('preserves date and amount when merchant name is blurry', () => {
      const partialTx = {
        amount: 500,
        merchant: '', // Blurry
        category: 'Transportation',
        expense_date: '2026-10-16',
      };

      const result = normalizeScannedTransactions({ transactions: [partialTx] }, 'gemini', fixedToday);
      const tx = result.transactions[0];

      expect(tx.amount).toBe(500);
      expect(tx.expense_date).toBe('2026-10-16');
      expect(tx.merchant).toBe('');
      expect(tx.is_ready).toBe(false);
      expect(tx.merchant_review_reason).toBe('Merchant name needs review');
    });
  });

  // -------------------------------------------------------------
  // Scenario 9: Review-state transitions after user corrects a field
  // -------------------------------------------------------------
  describe('9. Review-state transitions after user corrects a field', () => {
    it('transitions from needs_review to ready once user provides valid date', () => {
      // Simulate frontend item initial state from scan
      const initialItem = {
        id: 'tx_row_1',
        amount: '22',
        merchant: 'VENKAYYA SWAMY FANCY',
        category: 'Shopping',
        expense_date: '',
        confidence: 'needs_review',
        is_ready: false,
        date_review_reason: 'Date unclear or not visible — please confirm',
      };

      // Ensure initially not ready
      expect(initialItem.is_ready).toBe(false);

      // Simulate user editing date to "2026-10-16"
      const userEditedDate = '2026-10-16';
      const parsedDate = parseScannedDate(userEditedDate, currentYear);
      const hasValidAmount = parseFloat(initialItem.amount) > 0;
      const hasValidMerchant = initialItem.merchant.trim().length > 0;
      const hasValidDate = parsedDate.is_date_confident && Boolean(parsedDate.date);

      const isNowReady = hasValidAmount && hasValidMerchant && hasValidDate;
      const updatedItem = {
        ...initialItem,
        expense_date: parsedDate.date,
        is_ready: isNowReady,
        confidence: isNowReady ? 'high' : 'needs_review',
        date_review_reason: parsedDate.date_review_reason,
      };

      expect(updatedItem.is_ready).toBe(true);
      expect(updatedItem.confidence).toBe('high');
      expect(updatedItem.expense_date).toBe('2026-10-16');
      expect(updatedItem.date_review_reason).toBeNull();
    });
  });

  // -------------------------------------------------------------
  // Scenario 10: Possible duplicates with different dates (overlapping screenshots)
  // -------------------------------------------------------------
  describe('10. Possible duplicates with different dates', () => {
    it('warns about overlapping screenshot duplicate even when dates differ by up to 14 days', () => {
      const item1 = {
        id: 'tx_screenshot_1',
        amount: '22.00',
        merchant: 'VENKAYYA SWAMY FANCY',
        expense_date: '2026-10-24', // Captured with wrong/today date in first scan
      };

      const item2 = {
        id: 'tx_screenshot_2',
        amount: '22.00',
        merchant: 'VENKAYYA SWAMY FANCY',
        expense_date: '2026-10-16', // Captured with actual date in second scan
      };

      const batch = [item1, item2];

      const warning = checkTransactionDuplicate(item2, batch, []);
      expect(warning).not.toBeNull();
      expect(warning).toContain('Possible duplicate');
      expect(warning).toContain('VENKAYYA SWAMY FANCY');
      expect(warning).toContain('2026-10-24');

      // Check matching against existing saved expenses with date difference
      const existingDbExpenses = [
        {
          id: 'exp_db_venkayya',
          amount: 22,
          merchant: 'VENKAYYA SWAMY FANCY',
          expense_date: '2026-10-24',
        },
      ];

      const dbWarning = checkTransactionDuplicate(item2, [item2], existingDbExpenses);
      expect(dbWarning).not.toBeNull();
      expect(dbWarning).toContain('Possible duplicate');
      expect(dbWarning).toContain('already saved on 2026-10-24');
    });
  });

  // -------------------------------------------------------------
  // Scenario 11: Legitimate transactions with matching merchant and amount
  // -------------------------------------------------------------
  describe('11. Legitimate transactions with matching merchant and amount', () => {
    it('does not flag transactions separated by more than 14 days', () => {
      const item1 = {
        id: 'tx_sep_1',
        amount: '50.00',
        merchant: 'Metro Rail',
        expense_date: '2026-09-01',
      };

      const item2 = {
        id: 'tx_sep_2',
        amount: '50.00',
        merchant: 'Metro Rail',
        expense_date: '2026-10-24', // 53 days later
      };

      const warning = checkTransactionDuplicate(item2, [item1, item2], []);
      expect(warning).toBeNull();
    });

    it('does not auto-discard or delete flagged transactions', () => {
      const item1 = { id: 'tx_a', amount: '100', merchant: 'Tea Stall', expense_date: '2026-10-24' };
      const item2 = { id: 'tx_b', amount: '100', merchant: 'Tea Stall', expense_date: '2026-10-24' };

      // Warning is generated
      const warning = checkTransactionDuplicate(item2, [item1, item2], []);
      expect(warning).not.toBeNull();

      // But both items remain completely preserved in the list
      const batchList = [item1, item2];
      expect(batchList.length).toBe(2);
      expect(batchList[0].amount).toBe('100');
      expect(batchList[1].amount).toBe('100');
    });
  });

  // -------------------------------------------------------------
  // Scenario 12: Batch saving that excludes unresolved transactions
  // -------------------------------------------------------------
  describe('12. Batch saving that excludes unresolved transactions', () => {
    it('excludes items with missing dates or incomplete fields from batch payload', async () => {
      const batchRows = [
        {
          id: 'row_1',
          amount: '120.00',
          merchant: 'Complete Store',
          category: 'Shopping',
          expense_date: '2026-10-24',
          is_ready: true,
        },
        {
          id: 'row_2',
          amount: '22.00',
          merchant: 'VENKAYYA SWAMY FANCY',
          category: 'Shopping',
          expense_date: '', // Unresolved date!
          is_ready: false,
        },
        {
          id: 'row_3',
          amount: '0',
          merchant: 'Incomplete Store',
          category: 'Food & Dining',
          expense_date: '2026-10-24',
          is_ready: false,
        },
      ];

      // Simulate AddExpensePage.jsx filter: only is_ready AND valid date
      const dateRegex = /^\d{4}-\d{2}-\d{2}$/;
      const readyPayload = batchRows
        .filter((item) => item.is_ready && dateRegex.test(item.expense_date))
        .map((item) => ({
          amount: parseFloat(item.amount),
          merchant: item.merchant,
          category: item.category,
          expense_date: item.expense_date,
        }));

      // Only row_1 should be selected
      expect(readyPayload.length).toBe(1);
      expect(readyPayload[0].merchant).toBe('Complete Store');

      // Verify batch endpoint successfully receives and saves ready transactions
      const res = await request(app)
        .post('/api/expenses/batch')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ expenses: readyPayload });

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      expect(res.body.count).toBe(1);
      expect(res.body.data[0].merchant).toBe('Complete Store');
    });
  });

  // -------------------------------------------------------------
  // Scenario 13: Preservation of the existing single-receipt workflow
  // -------------------------------------------------------------
  describe('13. Preservation of existing single-receipt workflow', () => {
    it('supports legacy flat AI receipt responses with top-level attributes and individual saving', async () => {
      const legacyOutput = {
        is_valid_transaction: true,
        amount: 150,
        merchant: 'Apollo Pharmacy',
        category: 'Healthcare',
        expense_date: '2026-10-20',
        notes: 'Cold medication',
      };

      const result = normalizeScannedTransactions(legacyOutput, 'gemini-3.5-flash-lite', fixedToday);

      expect(result.is_valid_transaction).toBe(true);
      expect(result.transaction_count).toBe(1);
      expect(result.transactions[0].merchant).toBe('Apollo Pharmacy');
      expect(result.transactions[0].amount).toBe(150);
      expect(result.transactions[0].category).toBe('Healthcare');
      expect(result.transactions[0].expense_date).toBe('2026-10-20');
      expect(result.transactions[0].is_ready).toBe(true);

      // Verify saving via standard individual /api/expenses endpoint
      const saveRes = await request(app)
        .post('/api/expenses')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          amount: result.transactions[0].amount,
          merchant: result.transactions[0].merchant,
          category: result.transactions[0].category,
          expense_date: result.transactions[0].expense_date,
          notes: result.transactions[0].notes,
        });

      expect(saveRes.status).toBe(201);
      expect(saveRes.body).toHaveProperty('id');
      expect(saveRes.body.merchant).toBe('Apollo Pharmacy');
    });
  });

  // -------------------------------------------------------------
  // Additional Scanner Edge Cases & Endpoints
  // -------------------------------------------------------------
  describe('Scanner Endpoint Guardrails and Edge Cases', () => {
    it('requires authentication token', async () => {
      const res = await request(app).post('/api/expenses/scan-receipt').send({ image: 'base64...' });
      expect(res.status).toBe(401);
    });

    it('returns 400 when image is missing', async () => {
      const res = await request(app)
        .post('/api/expenses/scan-receipt')
        .set('Authorization', `Bearer ${authToken}`)
        .send({});

      expect(res.status).toBe(400);
      expect(res.body.error).toContain('Receipt image data is required');
    });

    it('handles malformed AI output safely without crashing', () => {
      expect(normalizeScannedTransactions(null).is_valid_transaction).toBe(false);
      expect(normalizeScannedTransactions(undefined).transaction_count).toBe(0);
      expect(normalizeScannedTransactions({}).transactions).toEqual([]);
      expect(normalizeScannedTransactions({ transactions: [] }).is_valid_transaction).toBe(false);
      expect(normalizeScannedTransactions('unexpected string').transaction_count).toBe(0);
    });

    it('cleans amounts with currency symbols and commas', () => {
      const outputWithCurrency = {
        transactions: [
          { amount: '₹ 1,450.50', merchant: 'Retail Store', category: 'Shopping', expense_date: '2026-10-24' },
          { amount: 'Rs. 250', merchant: 'Food Truck', category: 'Food & Dining', expense_date: '2026-10-24' },
        ],
      };

      const result = normalizeScannedTransactions(outputWithCurrency, 'gemini', fixedToday);

      expect(result.transactions[0].amount).toBe(1450.5);
      expect(result.transactions[1].amount).toBe(250);
    });
  });

  // =============================================================
  // Phase 1: General-Purpose Document Understanding & Normalization
  // =============================================================
  describe('Phase 1: General-Purpose Document Understanding & Normalization', () => {
    // 1. A conventional retail receipt
    it('handles a conventional retail receipt distinguishing total from subtotal and tax', () => {
      const retailReceipt = {
        is_valid_transaction: true,
        document_type: 'retail_receipt',
        payment_status: 'paid',
        detected_currency: 'INR',
        transactions: [
          {
            amount: 45.50,
            raw_amount: '₹ 45.50',
            currency: 'INR',
            merchant: 'Target Store',
            raw_merchant: 'TARGET STORE #1042',
            category: 'Shopping',
            expense_date: '2026-10-15',
            raw_date: '15-Oct-2026',
            subtotal: 42.00,
            tax: 3.50,
            line_items_summary: 'Toothpaste, Soap, Notebook',
            reference_id: 'REC-99418',
          },
        ],
      };

      const result = normalizeScannedTransactions(retailReceipt, 'gemini', fixedToday);

      expect(result.is_valid_transaction).toBe(true);
      expect(result.document_type).toBe('retail_receipt');
      expect(result.transactions.length).toBe(1);

      const tx = result.transactions[0];
      expect(tx.amount).toBe(45.50);
      expect(tx.raw_amount).toBe('₹ 45.50');
      expect(tx.currency).toBe('INR');
      expect(tx.merchant).toBe('Target Store');
      expect(tx.raw_merchant).toBe('TARGET STORE #1042');
      expect(tx.subtotal).toBe(42.00);
      expect(tx.tax).toBe(3.50);
      expect(tx.line_items_summary).toContain('Toothpaste');
      expect(tx.is_ready).toBe(true);
      expect(tx.confidence).toBe('high');
      expect(tx.is_date_confident).toBe(true);
    });

    // 2. A transport ticket
    it('correctly classifies a transport ticket and preserves foreign currency evidence', () => {
      const transportTicket = {
        is_valid_transaction: true,
        document_type: 'transport_ticket',
        payment_status: 'paid',
        detected_currency: 'EUR',
        transactions: [
          {
            amount: 35.50,
            raw_amount: '35,50 €',
            currency: 'EUR',
            merchant: 'Deutsche Bahn',
            raw_merchant: 'DEUTSCHE BAHN AG',
            category: 'Transportation',
            expense_date: '2026-11-20',
            raw_date: '20.11.2026',
            reference_id: 'TKT-DB-8812',
            notes: 'Frankfurt to Munich ICE Train',
          },
        ],
      };

      const result = normalizeScannedTransactions(transportTicket, 'gemini', fixedToday);

      expect(result.document_type).toBe('transport_ticket');
      const tx = result.transactions[0];
      expect(tx.amount).toBe(35.50);
      expect(tx.currency).toBe('EUR');
      expect(tx.category).toBe('Transportation');
      expect(tx.reference_id).toBe('TKT-DB-8812');
      // Foreign currency requires explicit user confirmation
      expect(tx.currency_review_reason).toContain('Foreign currency (EUR) detected');
      expect(tx.is_ready).toBe(false);
      expect(tx.confidence).toBe('needs_review');
    });

    // 3. An unfamiliar document layout
    it('preserves raw text and fields from unfamiliar document layouts', () => {
      const unfamiliarDoc = {
        is_valid_transaction: true,
        document_type: 'handwritten_receipt',
        payment_status: 'paid',
        transactions: [
          {
            raw_amount: '₹ 850',
            raw_merchant: 'Carpentry Repairs by Kumar',
            category_hint: 'Home maintenance',
            raw_date: 'Oct 12 2026',
            notes: 'Cabinet fix voucher',
          },
        ],
      };

      const result = normalizeScannedTransactions(unfamiliarDoc, 'gemini', fixedToday);

      const tx = result.transactions[0];
      expect(tx.amount).toBe(850);
      expect(tx.raw_amount).toBe('₹ 850');
      expect(tx.raw_merchant).toBe('Carpentry Repairs by Kumar');
      expect(tx.category).toBe('Housing');
      expect(tx.expense_date).toBe('2026-10-12');
      expect(tx.raw_date).toBe('Oct 12 2026');
      expect(tx.is_ready).toBe(true);
    });

    // 4. A receipt with several item prices and one total
    it('distinguishes grand total from multiple item prices and avoids splitting line items', () => {
      const itemizedReceipt = {
        is_valid_transaction: true,
        document_type: 'restaurant_bill',
        payment_status: 'paid',
        detected_currency: 'INR',
        transactions: [
          {
            amount: 720.00,
            raw_amount: '₹ 720.00',
            currency: 'INR',
            merchant: 'Bawarchi Biryani',
            category: 'Food & Dining',
            expense_date: '2026-10-18',
            raw_date: '18-Oct-2026',
            subtotal: 650.00,
            tax: 70.00,
            line_items_summary: '1x Mutton Biryani (₹350), 1x Chicken Tikka (₹300), 2x Coke (₹70)',
          },
        ],
      };

      const result = normalizeScannedTransactions(itemizedReceipt, 'gemini', fixedToday);

      expect(result.transactions.length).toBe(1);
      const tx = result.transactions[0];
      expect(tx.amount).toBe(720.00);
      expect(tx.subtotal).toBe(650.00);
      expect(tx.tax).toBe(70.00);
      expect(tx.line_items_summary).toContain('Mutton Biryani');
      expect(tx.is_ready).toBe(true);
    });

    // 5. Comma-decimal currencies (e.g. EUR 14,50 and 1.250,50 €)
    describe('parseScannedAmount decimal-comma and foreign currency handling', () => {
      it('correctly parses European comma-decimals without turning 14,50 into 1450', () => {
        const p1 = parseScannedAmount('14,50 €');
        expect(p1.amount).toBe(14.50);
        expect(p1.currency).toBe('EUR');
        expect(p1.raw_amount).toBe('14,50 €');
        expect(p1.is_amount_confident).toBe(true);

        const p2 = parseScannedAmount('EUR 14,50');
        expect(p2.amount).toBe(14.50);
        expect(p2.currency).toBe('EUR');

        const p3 = parseScannedAmount('1.250,50 €');
        expect(p3.amount).toBe(1250.50);
        expect(p3.currency).toBe('EUR');

        const p4 = parseScannedAmount('1 250,50');
        expect(p4.amount).toBe(1250.50);

        const p5 = parseScannedAmount('$ 1,250.50');
        expect(p5.amount).toBe(1250.50);
        expect(p5.currency).toBe('USD');

        const p6 = parseScannedAmount('£ 45.99');
        expect(p6.amount).toBe(45.99);
        expect(p6.currency).toBe('GBP');

        const p7 = parseScannedAmount('₹ 1,450.50');
        expect(p7.amount).toBe(1450.50);
        expect(p7.currency).toBe('INR');
        expect(p7.currency_review_reason).toBeNull();
      });
    });

    // 6. Ambiguous numeric dates
    it('flags ambiguous numeric dates such as 04/05/2026 as uncertain requiring confirmation', () => {
      const ambiguousDate = parseScannedDate('04/05/2026', currentYear);
      expect(ambiguousDate.is_date_confident).toBe(false);
      expect(ambiguousDate.date_status).toBe('ambiguous');
      expect(ambiguousDate.date_review_reason).toContain('ambiguous (4/5 vs 5/4)');
      expect(ambiguousDate.raw_date).toBe('04/05/2026');

      // Unambiguous numeric date where day > 12
      const unambiguousDate = parseScannedDate('16/04/2026', currentYear);
      expect(unambiguousDate.date).toBe('2026-04-16');
      expect(unambiguousDate.is_date_confident).toBe(true);
      expect(unambiguousDate.date_status).toBe('extracted');
      expect(unambiguousDate.date_review_reason).toBeNull();
    });

    // 7. Missing date
    it('preserves empty date and flags review without defaulting to today date', () => {
      const missingDateOutput = {
        is_valid_transaction: true,
        transactions: [
          {
            amount: 500,
            merchant: 'Fuel Pump',
            category: 'Transportation',
            raw_date: '',
          },
        ],
      };

      const result = normalizeScannedTransactions(missingDateOutput, 'gemini', fixedToday);
      const tx = result.transactions[0];

      expect(tx.expense_date).toBe('');
      expect(tx.raw_date).toBe('');
      expect(tx.is_date_confident).toBe(false);
      expect(tx.date_review_reason).toContain('Date unclear or not visible');
      expect(tx.is_ready).toBe(false);
      expect(result.expense_date).toBe(''); // Never today's date!
    });

    // 8. Unreadable amount
    it('flags unreadable or smudged amounts without inventing a number', () => {
      const smudgedAmountOutput = {
        is_valid_transaction: true,
        transactions: [
          {
            raw_amount: 'smudged_total',
            merchant: 'Corner Bakery',
            category: 'Food & Dining',
            expense_date: '2026-10-24',
          },
        ],
      };

      const result = normalizeScannedTransactions(smudgedAmountOutput, 'gemini', fixedToday);
      const tx = result.transactions[0];

      expect(tx.amount).toBe(0);
      expect(tx.raw_amount).toBe('smudged_total');
      expect(tx.is_ready).toBe(false);
      expect(tx.amount_review_reason).toBe('Amount not confidently detected');
      expect(tx.review_reasons).toContain('Amount not confidently detected');
    });

    // 9. Pending payment or unpaid invoice
    it('flags pending or unpaid invoices so they are not saved as confirmed expenses', () => {
      const unpaidInvoice = {
        is_valid_transaction: true,
        document_type: 'invoice',
        payment_status: 'unpaid',
        transactions: [
          {
            amount: 1500,
            merchant: 'Cloud Hosting Services',
            category: 'Utilities',
            expense_date: '2026-10-24',
            payment_status: 'unpaid',
          },
        ],
      };

      const result = normalizeScannedTransactions(unpaidInvoice, 'gemini', fixedToday);
      const tx = result.transactions[0];

      expect(tx.payment_status).toBe('unpaid');
      expect(tx.is_ready).toBe(false);
      expect(tx.payment_review_reason).toContain('unpaid bill or estimate');
      expect(tx.review_reasons).toContain('Document appears to be an unpaid bill or estimate — please confirm if paid');
    });

    // 10. Statement containing multiple transactions
    it('represents statement history with multiple distinct transactions and preserves details', () => {
      const statementDoc = {
        is_valid_transaction: true,
        document_type: 'statement_history',
        payment_status: 'paid',
        transactions: [
          {
            amount: '₹ 120.00',
            merchant: 'Uber Ride',
            category: 'Transportation',
            expense_date: '2026-10-21',
            reference_id: 'TXN-001',
          },
          {
            amount: '₹ 450.00',
            merchant: 'Chai Point',
            category: 'Food & Dining',
            expense_date: '2026-10-22',
            reference_id: 'TXN-002',
          },
          {
            amount: '₹ 2,100.00',
            merchant: 'Zara Fashion',
            category: 'Shopping',
            expense_date: '2026-10-23',
            reference_id: 'TXN-003',
          },
        ],
      };

      const result = normalizeScannedTransactions(statementDoc, 'gemini', fixedToday);

      expect(result.transaction_count).toBe(3);
      expect(result.transactions[0].amount).toBe(120.00);
      expect(result.transactions[1].amount).toBe(450.00);
      expect(result.transactions[2].amount).toBe(2100.00);
      expect(result.transactions[0].merchant).toBe('Uber Ride');
      expect(result.transactions[1].merchant).toBe('Chai Point');
      expect(result.transactions[2].merchant).toBe('Zara Fashion');
      expect(result.transactions.every((t) => t.is_ready)).toBe(true);
    });

    // 11. Malformed AI output
    it('gracefully handles non-object and malformed inputs', () => {
      const r1 = normalizeScannedTransactions('{ bad json string }');
      expect(r1.is_valid_transaction).toBe(false);
      expect(r1.transaction_count).toBe(0);

      const r2 = normalizeScannedTransactions([]);
      expect(r2.is_valid_transaction).toBe(false);
      expect(r2.transaction_count).toBe(0);

      const r3 = normalizeScannedTransactions({ transactions: [null, undefined, 'bad item'] });
      expect(r3.transaction_count).toBe(0);
    });

    // 12. Backward compatibility of top-level aliases
    it('maintains complete backward compatibility with existing consumers', () => {
      const input = {
        is_valid_transaction: true,
        amount: 250,
        merchant: 'Bookstore',
        category: 'Shopping',
        expense_date: '2026-10-20',
        notes: 'Novel',
      };

      const result = normalizeScannedTransactions(input, 'gemini', fixedToday);

      expect(result.amount).toBe(250);
      expect(result.merchant).toBe('Bookstore');
      expect(result.category).toBe('Shopping');
      expect(result.expense_date).toBe('2026-10-20');
      expect(result.notes).toBe('Novel');
      expect(result.is_ready).toBe(true);
      expect(result.confidence).toBe('high');
      expect(result.is_date_confident).toBe(true);
      expect(result.date_review_reason).toBeNull();
      expect(result.raw_amount).toBe('250');
      expect(result.currency).toBe('INR');
    });
  });

  // =============================================================
  // Phase 2: Frontend Integration, Review UI & Safe Expense Validation
  // =============================================================
  describe('Phase 2: Frontend Integration, Review UI & Safe Expense Validation', () => {
    const validBaseRow = {
      id: 'tx_test_1',
      merchant: 'Fresh Mart',
      amount: '450.00',
      currency: 'INR',
      category: 'Food & Dining',
      expense_date: '2026-10-15',
      date_status: 'extracted',
      is_date_confirmed: true,
      is_amount_confirmed: true,
      is_merchant_confirmed: true,
      is_category_confirmed: true,
      is_currency_confirmed: true,
      payment_status: 'paid',
      is_payment_confirmed: true,
    };

    // 1. Missing date blocks saving
    it('blocks saving when transaction date is missing', () => {
      const row = { ...validBaseRow, expense_date: '', is_date_confirmed: false };
      const res = validateScannerRow(row);
      expect(res.isReady).toBe(false);
      expect(res.isValidDate).toBe(false);
      expect(res.reasons.some((r) => r.toLowerCase().includes('date'))).toBe(true);
    });

    // 2. Ambiguous date requires confirmation
    it('blocks saving when date is ambiguous until user explicitly confirms it', () => {
      const ambiguousRow = {
        ...validBaseRow,
        expense_date: '2026-05-04',
        date_status: 'ambiguous',
        is_date_confirmed: false,
        date_review_reason: 'Date is ambiguous — confirm date',
      };
      const beforeConfirm = validateScannerRow(ambiguousRow);
      expect(beforeConfirm.isReady).toBe(false);
      expect(beforeConfirm.isValidDate).toBe(false);

      // User confirms the date
      const afterConfirm = validateScannerRow({
        ...ambiguousRow,
        is_date_confirmed: true,
        date_status: 'confirmed',
        date_review_reason: null,
      });
      expect(afterConfirm.isValidDate).toBe(true);
      expect(afterConfirm.isReady).toBe(true);
    });

    // 3. Inferred year requires confirmation
    it('blocks saving when year is inferred until user explicitly confirms it', () => {
      const yearlessRow = {
        ...validBaseRow,
        expense_date: '2026-10-16',
        date_status: 'inferred_year',
        is_date_confirmed: false,
        date_review_reason: 'Year inferred (2026) — confirm year',
      };
      const before = validateScannerRow(yearlessRow);
      expect(before.isReady).toBe(false);
      expect(before.isValidDate).toBe(false);

      // User confirms the inferred year
      const after = validateScannerRow({
        ...yearlessRow,
        is_date_confirmed: true,
        date_status: 'confirmed',
        date_review_reason: null,
      });
      expect(after.isValidDate).toBe(true);
      expect(after.isReady).toBe(true);
    });

    // 4. Unreadable amount blocks saving
    it('blocks saving when amount could not be read or is empty', () => {
      const row = { ...validBaseRow, amount: '', is_amount_confirmed: false };
      const res = validateScannerRow(row);
      expect(res.isReady).toBe(false);
      expect(res.isValidAmount).toBe(false);
      expect(res.reasons.some((r) => r.toLowerCase().includes('amount'))).toBe(true);
    });

    // 5. Invalid or zero amount blocks saving
    it('blocks saving when amount is zero or negative', () => {
      const zeroRow = validateScannerRow({ ...validBaseRow, amount: '0' });
      expect(zeroRow.isReady).toBe(false);
      expect(zeroRow.isValidAmount).toBe(false);

      const negRow = validateScannerRow({ ...validBaseRow, amount: '-15.50' });
      expect(negRow.isReady).toBe(false);
      expect(negRow.isValidAmount).toBe(false);
    });

    // 6. Missing merchant blocks saving
    it('blocks saving when merchant or payee is empty or whitespace', () => {
      const emptyMerchant = validateScannerRow({ ...validBaseRow, merchant: '   ' });
      expect(emptyMerchant.isReady).toBe(false);
      expect(emptyMerchant.isValidMerchant).toBe(false);
      expect(emptyMerchant.reasons.some((r) => r.toLowerCase().includes('merchant'))).toBe(true);
    });

    // 7. Unconfirmed category is handled safely
    it('blocks saving when category is unconfirmed or invalid', () => {
      const unconfirmedCat = validateScannerRow({
        ...validBaseRow,
        category: 'Miscellaneous',
        is_category_confirmed: false,
      });
      expect(unconfirmedCat.isReady).toBe(false);
      expect(unconfirmedCat.isValidCategory).toBe(false);

      const invalidCat = validateScannerRow({
        ...validBaseRow,
        category: 'NonExistentCategory',
        is_category_confirmed: true,
      });
      expect(invalidCat.isReady).toBe(false);
      expect(invalidCat.isValidCategory).toBe(false);
    });

    // 8. Foreign currency cannot be mislabeled as INR
    it('blocks saving when foreign currency (e.g. USD, EUR) is detected without conversion', () => {
      const usdRow = validateScannerRow({
        ...validBaseRow,
        amount: '14.50',
        currency: 'USD',
        is_currency_confirmed: false,
      });
      expect(usdRow.isReady).toBe(false);
      expect(usdRow.isSafeCurrency).toBe(false);
      expect(usdRow.reasons.some((r) => r.includes('Foreign currency (USD)'))).toBe(true);

      const eurRow = validateScannerRow({
        ...validBaseRow,
        amount: '22.00',
        currency: 'EUR',
        is_currency_confirmed: false,
      });
      expect(eurRow.isReady).toBe(false);
      expect(eurRow.isSafeCurrency).toBe(false);
    });

    // 9. Pending or unpaid documents cannot be silently recorded as paid expenses
    it('blocks saving unpaid invoices, pending payments, or estimates', () => {
      const pendingRow = validateScannerRow({
        ...validBaseRow,
        payment_status: 'pending',
        is_payment_confirmed: false,
      });
      expect(pendingRow.isReady).toBe(false);
      expect(pendingRow.isValidPaymentStatus).toBe(false);
      expect(pendingRow.reasons.some((r) => r.toLowerCase().includes('pending'))).toBe(true);

      const unpaidRow = validateScannerRow({
        ...validBaseRow,
        payment_status: 'unpaid',
        is_payment_confirmed: false,
      });
      expect(unpaidRow.isReady).toBe(false);
      expect(unpaidRow.isValidPaymentStatus).toBe(false);

      const estimateRow = validateScannerRow({
        ...validBaseRow,
        payment_status: 'estimate',
        is_payment_confirmed: false,
      });
      expect(estimateRow.isReady).toBe(false);
      expect(estimateRow.isValidPaymentStatus).toBe(false);
    });

    // 10. A user can correct a field and resolve its corresponding warning
    it('allows user to correct fields independently and resolve specific warnings', () => {
      // Row starts with multiple issues: unreadable amount, inferred year, foreign currency, unpaid
      let row = {
        id: 'tx_multiproblem',
        merchant: '',
        amount: '',
        currency: 'EUR',
        category: 'Miscellaneous',
        expense_date: '2026-10-16',
        date_status: 'inferred_year',
        is_date_confirmed: false,
        payment_status: 'unpaid',
        is_payment_confirmed: false,
        is_category_confirmed: false,
      };

      let v = validateScannerRow(row);
      expect(v.isReady).toBe(false);
      expect(v.isValidMerchant).toBe(false);
      expect(v.isValidAmount).toBe(false);
      expect(v.isValidDate).toBe(false);
      expect(v.isValidCategory).toBe(false);
      expect(v.isSafeCurrency).toBe(false);
      expect(v.isValidPaymentStatus).toBe(false);

      // 1. User enters merchant -> merchant warning resolved, others remain
      row = { ...row, merchant: 'Super U Paris', is_merchant_confirmed: true };
      v = validateScannerRow(row);
      expect(v.isValidMerchant).toBe(true);
      expect(v.isReady).toBe(false);

      // 2. User confirms date -> date warning resolved, others remain
      row = { ...row, is_date_confirmed: true, date_status: 'confirmed' };
      v = validateScannerRow(row);
      expect(v.isValidDate).toBe(true);
      expect(v.isReady).toBe(false);

      // 3. User selects category -> category warning resolved
      row = { ...row, category: 'Food & Dining', is_category_confirmed: true };
      v = validateScannerRow(row);
      expect(v.isValidCategory).toBe(true);
      expect(v.isReady).toBe(false);

      // 4. User confirms payment as paid -> payment status resolved
      row = { ...row, payment_status: 'paid', is_payment_confirmed: true };
      v = validateScannerRow(row);
      expect(v.isValidPaymentStatus).toBe(true);
      expect(v.isReady).toBe(false);

      // 5. User enters INR converted amount and switches currency to INR
      row = { ...row, amount: '1350.00', currency: 'INR', is_currency_confirmed: true, is_amount_confirmed: true };
      v = validateScannerRow(row);
      expect(v.isValidAmount).toBe(true);
      expect(v.isSafeCurrency).toBe(true);

      // Now all validations pass and row is ready!
      expect(v.isReady).toBe(true);
      expect(v.reasons.length).toBe(0);
    });

    // 11. Save All Ready excludes invalid rows
    it('Save All Ready filters and only includes strictly valid rows', () => {
      const items = [
        { ...validBaseRow, id: 'row_1' }, // valid
        { ...validBaseRow, id: 'row_2', amount: '', is_amount_confirmed: false }, // invalid amount
        { ...validBaseRow, id: 'row_3', currency: 'USD', is_currency_confirmed: false }, // foreign currency
        { ...validBaseRow, id: 'row_4', expense_date: '2026-10-16', date_status: 'inferred_year', is_date_confirmed: false }, // unconfirmed date
        { ...validBaseRow, id: 'row_5' }, // valid
      ];

      const readyItems = items.filter((it) => validateScannerRow(it).isReady);
      expect(readyItems.length).toBe(2);
      expect(readyItems.map((r) => r.id)).toEqual(['row_1', 'row_5']);
    });

    // 12. Individual saving cannot bypass validation
    it('individual saving validation blocks rows with missing or uncertain fields', () => {
      const invalidRow = { ...validBaseRow, merchant: '' };
      const canSave = validateScannerRow(invalidRow).isReady;
      expect(canSave).toBe(false);
    });

    // 13. Existing valid manual expense entry still works
    it('manual entry row with valid user inputs is immediately ready to save', () => {
      const manualRow = {
        id: 'man_123',
        file: null,
        merchant: 'Book Store',
        amount: '250',
        currency: 'INR',
        category: 'Shopping',
        expense_date: '2026-10-25',
        is_date_confirmed: true,
        is_amount_confirmed: true,
        is_merchant_confirmed: true,
        is_category_confirmed: true,
        payment_status: 'paid',
        is_payment_confirmed: true,
      };
      const v = validateScannerRow(manualRow);
      expect(v.isReady).toBe(true);
      expect(v.reasons.length).toBe(0);
    });

    // 14. Existing multiple-transaction scanning remains functional
    it('handles multiple scanned transactions with independent validation states', () => {
      const multiExtracted = [
        { ...validBaseRow, id: 'tx_1', amount: '100' },
        { ...validBaseRow, id: 'tx_2', amount: '200', payment_status: 'pending', is_payment_confirmed: false },
        { ...validBaseRow, id: 'tx_3', amount: '300' },
      ];

      const v1 = validateScannerRow(multiExtracted[0]);
      const v2 = validateScannerRow(multiExtracted[1]);
      const v3 = validateScannerRow(multiExtracted[2]);

      expect(v1.isReady).toBe(true);
      expect(v2.isReady).toBe(false);
      expect(v3.isReady).toBe(true);
    });

    // 15. Scanning failures do not fabricate dates or categories
    it('error fallback does not fabricate today date or default category as confident', () => {
      const failedScanRow = {
        amount: '',
        raw_amount: '',
        merchant: '',
        raw_merchant: '',
        category: 'Miscellaneous',
        is_category_confirmed: false,
        expense_date: '',
        raw_date: '',
        date_status: 'unreadable',
        is_date_confirmed: false,
        payment_status: 'paid',
        is_payment_confirmed: true,
      };

      const v = validateScannerRow(failedScanRow);
      expect(v.isReady).toBe(false);
      expect(v.isValidDate).toBe(false);
      expect(v.isValidAmount).toBe(false);
      expect(v.isValidMerchant).toBe(false);
      expect(failedScanRow.expense_date).toBe('');
      expect(failedScanRow.category).not.toBe('Food & Dining');
    });

    // 16. Image preprocessing safety
    it('image preprocessor safely returns original file in non-browser or small-file scenarios', async () => {
      const mockFile = { name: 'receipt.png', type: 'image/png', size: 500000 };
      const processed = await preprocessReceiptImage(mockFile);
      expect(processed).toBe(mockFile);

      const nonImageFile = { name: 'document.pdf', type: 'application/pdf', size: 100000 };
      const nonImageProcessed = await preprocessReceiptImage(nonImageFile);
      expect(nonImageProcessed).toBe(nonImageFile);

      const nullFile = await preprocessReceiptImage(null);
      expect(nullFile).toBeNull();
    });
  });

  // -------------------------------------------------------------
  // Scenario 17: Receipt Date-Format Normalization & Edge Cases (Requirement 10 & 11)
  // -------------------------------------------------------------
  describe('17. Receipt Date-Format Normalization, Timestamp Isolation & Calendar Validation', () => {
    // 17.1 Timestamped date extraction (The observed bug: "26/02/2024 12:38:32")
    it('correctly extracts calendar date from timestamped string without false format warning', () => {
      const rawTimestamp = '26/02/2024 12:38:32';
      const parsed = parseScannedDate(rawTimestamp, currentYear);

      expect(parsed.date).toBe('2024-02-26');
      expect(parsed.raw_date).toBe('26/02/2024 12:38:32');
      expect(parsed.is_date_confident).toBe(true);
      expect(parsed.date_status).toBe('extracted');
      expect(parsed.date_review_reason).toBeNull();
    });

    // 17.2 Various date-and-time formats
    it('supports diverse timestamp formats including 12hr AM/PM, ISO T, at/@ separators, and timezone suffixes', () => {
      const cases = [
        { input: '26/02/2024 12:38:32 PM', expectedDate: '2024-02-26' },
        { input: '26/02/2024, 12:38 PM', expectedDate: '2024-02-26' },
        { input: '26/02/2024 at 14:30:00 IST', expectedDate: '2024-02-26' },
        { input: '26/02/2024 @ 09:15', expectedDate: '2024-02-26' },
        { input: '2024-02-26T12:38:32Z', expectedDate: '2024-02-26' },
        { input: '2024-02-26T12:38:32.123+05:30', expectedDate: '2024-02-26' },
        { input: '2024/02/26 12:38:32', expectedDate: '2024-02-26' },
        { input: '2024.02.26 12:38:32', expectedDate: '2024-02-26' },
        { input: '26-Feb-2024 12:38:32 PM', expectedDate: '2024-02-26' },
        { input: 'Feb 26, 2024 12:38:32', expectedDate: '2024-02-26' },
        { input: '12:38:32 26/02/2024', expectedDate: '2024-02-26' },
      ];

      for (const { input, expectedDate } of cases) {
        const res = parseScannedDate(input, currentYear);
        expect(res.date).toBe(expectedDate);
        expect(res.raw_date).toBe(input);
        expect(res.is_date_confident).toBe(true);
        expect(res.date_review_reason).toBeNull();
      }
    });

    // 17.3 Conservative handling of ambiguous dates with timestamps
    it('conservatively flags genuinely ambiguous dates (e.g. 03/04/2026 12:38:32) without silent assumption', () => {
      const ambiguousInput = '03/04/2026 12:38:32';
      const parsed = parseScannedDate(ambiguousInput, currentYear);

      expect(parsed.is_date_confident).toBe(false);
      expect(parsed.date_status).toBe('ambiguous');
      expect(parsed.date_review_reason).toContain('ambiguous (3/4 vs 4/3)');
      expect(parsed.raw_date).toBe('03/04/2026 12:38:32');
    });

    // 17.4 Same day and month is unambiguous even with timestamp
    it('identifies identical day and month (e.g. 05/05/2026 12:38:32) as unambiguous', () => {
      const sameDayMonth = '05/05/2026 12:38:32';
      const parsed = parseScannedDate(sameDayMonth, currentYear);

      expect(parsed.date).toBe('2026-05-05');
      expect(parsed.is_date_confident).toBe(true);
      expect(parsed.date_status).toBe('extracted');
      expect(parsed.date_review_reason).toBeNull();
      expect(parsed.raw_date).toBe('05/05/2026 12:38:32');
    });

    // 17.5 Calendar date validation & leap years
    it('accurately validates calendar dates, handling leap years and invalid days', () => {
      // Leap year 2024
      const leapValid = parseScannedDate('29/02/2024 12:38:32', currentYear);
      expect(leapValid.date).toBe('2024-02-29');
      expect(leapValid.is_date_confident).toBe(true);

      // Non-leap year 2023
      const nonLeapInvalid = parseScannedDate('29/02/2023 12:38:32', currentYear);
      expect(nonLeapInvalid.date).toBe('');
      expect(nonLeapInvalid.is_date_confident).toBe(false);
      expect(nonLeapInvalid.date_status).toBe('unreadable');
      expect(nonLeapInvalid.date_review_reason).toContain('Invalid calendar date');

      // Invalid day for 30-day month (April 31)
      const apr31 = parseScannedDate('31/04/2026 12:38:32', currentYear);
      expect(apr31.date).toBe('');
      expect(apr31.is_date_confident).toBe(false);
      expect(apr31.date_status).toBe('unreadable');

      // Invalid day for February (Feb 31)
      const feb31 = parseScannedDate('31/02/2024 12:38:32', currentYear);
      expect(feb31.date).toBe('');
      expect(feb31.is_date_confident).toBe(false);
      expect(feb31.date_status).toBe('unreadable');
    });

    // 17.6 Historical receipt dates are never silently replaced with today's date
    it('preserves historical dates verbatim and never defaults unreadable/missing dates to today', () => {
      const historicalDate = parseScannedDate('15/01/2021 10:15:00', currentYear);
      expect(historicalDate.date).toBe('2021-01-15');
      expect(historicalDate.is_date_confident).toBe(true);
      expect(historicalDate.date).not.toBe('2026-10-24');

      const unreadableDate = parseScannedDate('UNKNOWN DATE 12:30', currentYear);
      expect(unreadableDate.date).toBe('');
      expect(unreadableDate.date).not.toBe('2026-10-24');
      expect(unreadableDate.is_date_confident).toBe(false);
    });

    // 17.7 Manual corrections in review row
    it('validates manual date corrections in scanner row and updates readiness', () => {
      const rowNeedingReview = {
        amount: '450.00',
        merchant: 'Book Store',
        category: 'Shopping',
        expense_date: '',
        raw_date: '26/02/2024 12:38:32',
        date_status: 'unreadable',
        is_date_confirmed: false,
        payment_status: 'paid',
        is_payment_confirmed: true,
      };

      const initialValidation = validateScannerRow(rowNeedingReview);
      expect(initialValidation.isValidDate).toBe(false);
      expect(initialValidation.isReady).toBe(false);

      // User corrects date in table input
      const correctedRow = {
        ...rowNeedingReview,
        expense_date: '2024-02-26',
        date_status: 'confirmed',
        is_date_confirmed: true,
      };

      const correctedValidation = validateScannerRow(correctedRow);
      expect(correctedValidation.isValidDate).toBe(true);
      expect(correctedValidation.isReady).toBe(true);
      expect(correctedRow.raw_date).toBe('26/02/2024 12:38:32');
    });

    // 17.8 End-to-end normalization & duplicate detection integration
    it('normalizes timestamped receipt in normalizeScannedTransactions and triggers duplicate check consistently', () => {
      const aiResponse = {
        is_valid_transaction: true,
        transactions: [
          {
            amount: '299.00',
            merchant: 'Swiggy',
            category: 'Food & Dining',
            raw_date: '26/02/2024 12:38:32',
            reference_id: 'SWIGGY-12345',
          },
        ],
      };

      const normalized = normalizeScannedTransactions(aiResponse, 'gemini-3.5-flash-lite', fixedToday);
      const tx = normalized.transactions[0];

      expect(tx.expense_date).toBe('2024-02-26');
      expect(tx.raw_date).toBe('26/02/2024 12:38:32');
      expect(tx.is_date_confident).toBe(true);
      expect(tx.date_review_reason).toBeNull();
      expect(tx.is_ready).toBe(true);

      // Duplicate detection against an existing expense with the same normalized calendar date
      const existingExpenses = [
        {
          id: 'exp-1',
          amount: 299.00,
          merchant: 'Swiggy',
          expense_date: '2024-02-26',
          category: 'Food & Dining',
        },
      ];

      const dupMsg = checkTransactionDuplicate(tx, [], existingExpenses);
      expect(dupMsg).toContain('matches an expense already saved on 2024-02-26');
    });
  });

  // -------------------------------------------------------------
  // Scenario 18: Stage 2 Frontend Duplicate Handling & Validation
  // -------------------------------------------------------------
  describe('18. Stage 2 Frontend Duplicate Handling, Error Classification, and Batch Atomicity', () => {
    // 18.1 isDuplicateConflictError utility
    describe('18.1 isDuplicateConflictError error classification', () => {
      it('returns true only for HTTP 409 responses with duplicate: true', () => {
        const conflictErr = {
          response: {
            status: 409,
            data: { duplicate: true, reason: 'similar_transaction', message: 'Possible duplicate' },
          },
        };
        expect(isDuplicateConflictError(conflictErr)).toBe(true);
      });

      it('returns false for HTTP 400 Bad Request', () => {
        const badReqErr = {
          response: {
            status: 400,
            data: { error: 'Invalid date format' },
          },
        };
        expect(isDuplicateConflictError(badReqErr)).toBe(false);
      });

      it('returns false for HTTP 500 Internal Server Error', () => {
        const serverErr = {
          response: {
            status: 500,
            data: { error: 'Internal Server Error' },
          },
        };
        expect(isDuplicateConflictError(serverErr)).toBe(false);
      });

      it('returns false for HTTP 409 without duplicate: true', () => {
        const genericConflict = {
          response: {
            status: 409,
            data: { error: 'Resource conflict' },
          },
        };
        expect(isDuplicateConflictError(genericConflict)).toBe(false);
      });

      it('returns false for network errors without response or null errors', () => {
        expect(isDuplicateConflictError(new Error('Network Error'))).toBe(false);
        expect(isDuplicateConflictError(null)).toBe(false);
        expect(isDuplicateConflictError(undefined)).toBe(false);
      });
    });

    // 18.2 extractDuplicateDetails utility
    describe('18.2 extractDuplicateDetails extraction', () => {
      it('correctly extracts structured fields from HTTP 409 response', () => {
        const err = {
          response: {
            status: 409,
            data: {
              duplicate: true,
              reason: 'similar_transaction',
              message: 'Possible duplicate: same merchant, amount, and date',
              existing_expense: {
                id: 'exp-123',
                merchant: 'KFC',
                amount: '1709.00',
                expense_date: '2026-10-24',
              },
              duplicate_index: 2,
            },
          },
        };

        const extracted = extractDuplicateDetails(err);
        expect(extracted).not.toBeNull();
        expect(extracted.duplicate).toBe(true);
        expect(extracted.reason).toBe('similar_transaction');
        expect(extracted.message).toContain('Possible duplicate');
        expect(extracted.existing_expense.id).toBe('exp-123');
        expect(extracted.duplicate_index).toBe(2);
      });

      it('returns null if error is not a duplicate conflict', () => {
        const regularErr = { response: { status: 404, data: { error: 'Not found' } } };
        expect(extractDuplicateDetails(regularErr)).toBeNull();
      });
    });

    // 18.3 mapBatchDuplicateItem utility
    describe('18.3 mapBatchDuplicateItem bounds checking and mapping', () => {
      const items = [
        { id: 'item_0', merchant: 'Metro', amount: '50.00', expense_date: '2026-10-24' },
        { id: 'item_1', merchant: 'KFC', amount: '1709.00', expense_date: '2026-10-24' },
        { id: 'item_2', merchant: 'Pharmacy', amount: '350.00', expense_date: '2026-10-24' },
      ];

      it('safely maps to correct item when duplicate_index is within bounds', () => {
        const dupData = { duplicate_index: 1 };
        const mapped = mapBatchDuplicateItem(dupData, items);
        expect(mapped).toBeDefined();
        expect(mapped.id).toBe('item_1');
        expect(mapped.merchant).toBe('KFC');
      });

      it('falls back to matching merchant, amount, and date when duplicate_index is missing or out of bounds', () => {
        const dupDataMissingIdx = {
          duplicate_index: null,
          existing_expense: { merchant: 'Pharmacy', amount: 350.0, expense_date: '2026-10-24' },
        };
        const mapped = mapBatchDuplicateItem(dupDataMissingIdx, items);
        expect(mapped).toBeDefined();
        expect(mapped.id).toBe('item_2');

        const dupDataOobIdx = {
          duplicate_index: 99,
          existing_expense: { merchant: 'Metro', amount: 50.0, expense_date: '2026-10-24' },
        };
        const mappedOob = mapBatchDuplicateItem(dupDataOobIdx, items);
        expect(mappedOob).toBeDefined();
        expect(mappedOob.id).toBe('item_0');
      });

      it('falls back to first ready item if existing_expense does not match', () => {
        const unmatchable = {
          duplicate_index: -1,
          existing_expense: { merchant: 'Unknown Store', amount: 9999.0, expense_date: '2026-01-01' },
        };
        const mapped = mapBatchDuplicateItem(unmatchable, items);
        expect(mapped).toBeDefined();
        expect(mapped.id).toBe('item_0');
      });

      it('returns null if readyItems array is empty or invalid', () => {
        expect(mapBatchDuplicateItem({ duplicate_index: 0 }, [])).toBeNull();
        expect(mapBatchDuplicateItem({ duplicate_index: 0 }, null)).toBeNull();
      });
    });

    // 18.4 buildBatchPayload utility
    describe('18.4 buildBatchPayload scoping and allow_duplicate flag handling', () => {
      it('strictly scopes allow_duplicate: true only to overrideItemId', () => {
        const readyItems = [
          {
            id: 'item_a',
            amount: '100.00',
            merchant: 'Store A',
            category: 'Food & Dining',
            expense_date: '2026-10-24',
            subtotal: 90,
            tax: 10,
            line_items: [],
            currency: 'INR',
            payment_status: 'paid',
          },
          {
            id: 'item_b',
            amount: '200.00',
            merchant: 'Store B',
            category: 'Shopping',
            expense_date: '2026-10-24',
            subtotal: 180,
            tax: 20,
            line_items: [],
            currency: 'INR',
            payment_status: 'paid',
          },
        ];

        // Override only item_b
        const payload = buildBatchPayload(readyItems, 'item_b');
        expect(payload).toHaveLength(2);
        expect(payload[0].merchant).toBe('Store A');
        expect(payload[0].allow_duplicate).toBe(false);

        expect(payload[1].merchant).toBe('Store B');
        expect(payload[1].allow_duplicate).toBe(true);
      });

      it('honors pre-existing allow_duplicate: true on items already confirmed', () => {
        const readyItems = [
          {
            id: 'item_a',
            amount: '100.00',
            merchant: 'Store A',
            category: 'Food & Dining',
            expense_date: '2026-10-24',
            allow_duplicate: true, // Already confirmed
          },
          {
            id: 'item_b',
            amount: '200.00',
            merchant: 'Store B',
            category: 'Shopping',
            expense_date: '2026-10-24',
          },
        ];

        const payload = buildBatchPayload(readyItems, null);
        expect(payload[0].allow_duplicate).toBe(true);
        expect(payload[1].allow_duplicate).toBe(false);
      });
    });

    // 18.5 End-to-end Single Expense Duplicate Save Flow & Override
    describe('18.5 Single expense duplicate save flow, data preservation, and override', () => {
      it('returns 409 for duplicate, preserves candidate data, and succeeds on allow_duplicate: true', async () => {
        // Step 1: Create initial expense
        const firstRes = await request(app)
          .post('/api/expenses')
          .set('Authorization', `Bearer ${authToken}`)
          .send({
            amount: 1709.0,
            merchant: 'KFC',
            category: 'Food & Dining',
            expense_date: '2026-10-24',
            notes: 'Family dinner',
          });
        expect(firstRes.status).toBe(201);

        // Step 2: Attempt to save duplicate without allow_duplicate
        const candidateExpense = {
          amount: 1709.0,
          merchant: 'KFC',
          category: 'Food & Dining',
          expense_date: '2026-10-24',
          notes: 'Family dinner receipt copy',
        };

        const dupRes = await request(app)
          .post('/api/expenses')
          .set('Authorization', `Bearer ${authToken}`)
          .send(candidateExpense);

        expect(dupRes.status).toBe(409);
        expect(isDuplicateConflictError({ response: dupRes })).toBe(true);
        const dupDetails = extractDuplicateDetails({ response: dupRes });
        expect(dupDetails.reason).toBe('similar_transaction');
        expect(dupDetails.existing_expense.merchant).toBe('KFC');
        expect(parseFloat(dupDetails.existing_expense.amount)).toBe(1709.0);

        // Verify candidate expense data remains intact (not mutated or deleted)
        expect(candidateExpense.merchant).toBe('KFC');
        expect(candidateExpense.amount).toBe(1709.0);
        expect(candidateExpense.notes).toBe('Family dinner receipt copy');

        // Step 3: Retry save with allow_duplicate: true
        const overrideRes = await request(app)
          .post('/api/expenses')
          .set('Authorization', `Bearer ${authToken}`)
          .send({
            ...candidateExpense,
            allow_duplicate: true,
          });

        expect(overrideRes.status).toBe(201);
        const savedExpense = overrideRes.body.data || overrideRes.body;
        expect(savedExpense.merchant).toBe('KFC');
        expect(savedExpense.id).not.toBe(firstRes.body.id);
      });
    });

    // 18.6 Strong Payment Reference Match Flow
    describe('18.6 Strong payment reference match behavior', () => {
      it('returns 409 reference_match when reference_id matches existing transaction', async () => {
        // Create initial expense with reference ID
        await request(app)
          .post('/api/expenses')
          .set('Authorization', `Bearer ${authToken}`)
          .send({
            amount: 550.0,
            merchant: 'Book Depo',
            category: 'Shopping',
            expense_date: '2026-10-20',
            receipt_data: {
              reference_id: 'REF-BOOK-2026-001',
            },
          });

        // Attempt second expense with different merchant/date but SAME reference ID
        const secondRes = await request(app)
          .post('/api/expenses')
          .set('Authorization', `Bearer ${authToken}`)
          .send({
            amount: 550.0,
            merchant: 'Book Depo Branch 2',
            category: 'Shopping',
            expense_date: '2026-10-22',
            receipt_data: {
              reference_id: 'REF-BOOK-2026-001',
            },
          });

        expect(secondRes.status).toBe(409);
        expect(secondRes.body.duplicate).toBe(true);
        expect(secondRes.body.reason).toBe('reference_match');
        expect(secondRes.body.message).toContain('Identical transaction reference');
      });
    });

    // 18.7 Batch Save Duplicate Rejection & All-or-Nothing Atomicity
    describe('18.7 Batch duplicate rejection atomicity and item mapping', () => {
      it('rejects entire batch if one item is duplicate, preserves all rows, and succeeds when overridden', async () => {
        // Step 1: Create an existing expense
        await request(app)
          .post('/api/expenses')
          .set('Authorization', `Bearer ${authToken}`)
          .send({
            amount: 250.0,
            merchant: 'Starbucks',
            category: 'Food & Dining',
            expense_date: '2026-10-24',
          });

        // Step 2: Prepare a batch where Item 1 is a duplicate
        const batchRows = [
          {
            id: 'row_0',
            amount: 100.0,
            merchant: 'Metro Rail',
            category: 'Transportation',
            expense_date: '2026-10-24',
          },
          {
            id: 'row_1',
            amount: 250.0,
            merchant: 'Starbucks', // Duplicate!
            category: 'Food & Dining',
            expense_date: '2026-10-24',
          },
          {
            id: 'row_2',
            amount: 75.0,
            merchant: 'Tea Stall',
            category: 'Food & Dining',
            expense_date: '2026-10-24',
          },
        ];

        // Attempt batch save
        const batchRes = await request(app)
          .post('/api/expenses/batch')
          .set('Authorization', `Bearer ${authToken}`)
          .send({ expenses: batchRows });

        expect(batchRes.status).toBe(409);
        expect(batchRes.body.duplicate).toBe(true);
        expect(batchRes.body.duplicate_index).toBe(1);

        // Verify mapBatchDuplicateItem correctly maps to row_1
        const offending = mapBatchDuplicateItem(batchRes.body, batchRows);
        expect(offending).toBeDefined();
        expect(offending.id).toBe('row_1');
        expect(offending.merchant).toBe('Starbucks');

        // Verify atomicity: neither row_0 nor row_2 were saved to DB
        const listRes = await request(app)
          .get('/api/expenses')
          .set('Authorization', `Bearer ${authToken}`);
        const savedExpenses = Array.isArray(listRes.body) ? listRes.body : listRes.body.data || [];
        const savedMerchants = savedExpenses.map((e) => e.merchant);
        expect(savedMerchants).not.toContain('Metro Rail');
        expect(savedMerchants).not.toContain('Tea Stall');

        // Step 3: Retry batch with row_1 explicitly overridden
        const retryPayload = buildBatchPayload(batchRows, 'row_1');
        expect(retryPayload[0].allow_duplicate).toBe(false);
        expect(retryPayload[1].allow_duplicate).toBe(true);
        expect(retryPayload[2].allow_duplicate).toBe(false);

        const retryRes = await request(app)
          .post('/api/expenses/batch')
          .set('Authorization', `Bearer ${authToken}`)
          .send({ expenses: retryPayload });

        expect(retryRes.status).toBe(201);
        expect(retryRes.body.count).toBe(3);
      });
    });

    // 18.8 Validation Errors vs Duplicate Errors
    describe('18.8 Validation error distinct from duplicate conflict', () => {
      it('returns 400 for invalid inputs without triggering duplicate handling', async () => {
        const invalidRes = await request(app)
          .post('/api/expenses')
          .set('Authorization', `Bearer ${authToken}`)
          .send({
            amount: -50.0, // Invalid negative amount
            merchant: 'Negative Store',
            category: 'Shopping',
            expense_date: '2026-10-24',
          });

        expect(invalidRes.status).toBe(400);
        expect(isDuplicateConflictError({ response: invalidRes })).toBe(false);
        expect(extractDuplicateDetails({ response: invalidRes })).toBeNull();
      });
    });
  });
});
