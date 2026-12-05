import { query, getClient } from '../config/db.js';
import {
  expenseSchema,
  updateExpenseSchema,
  expenseQuerySchema,
  expenseSplitsSchema,
} from '../validators/expense.validator.js';
import { extractExpenseFromReceiptImage } from '../services/ai.service.js';
import { detectDuplicate } from '../services/duplicate.service.js';

export const getExpenses = async (req, res, next) => {
  try {
    const userId = req.user.id;
    const validatedQuery = expenseQuerySchema.parse(req.query);
    const { month, date, startDate, endDate, category, search } = validatedQuery;

    let sql = `
      SELECT id, user_id, amount::float, merchant, category,
             TO_CHAR(expense_date, 'YYYY-MM-DD') AS expense_date,
             notes, is_split,
             CASE WHEN receipt_image IS NOT NULL AND LENGTH(receipt_image) > 0 THEN 'attached' ELSE NULL END AS receipt_image,
             receipt_data, created_at, updated_at
      FROM expenses
      WHERE user_id = $1
    `;
    const params = [userId];
    let paramIndex = 2;

    if (date) {
      sql += ` AND TO_CHAR(expense_date, 'YYYY-MM-DD') = $${paramIndex}`;
      params.push(date);
      paramIndex++;
    } else if (startDate && endDate) {
      sql += ` AND expense_date >= $${paramIndex} AND expense_date <= $${paramIndex + 1}`;
      params.push(startDate, endDate);
      paramIndex += 2;
    } else if (startDate) {
      sql += ` AND expense_date >= $${paramIndex}`;
      params.push(startDate);
      paramIndex++;
    } else if (endDate) {
      sql += ` AND expense_date <= $${paramIndex}`;
      params.push(endDate);
      paramIndex++;
    } else if (month) {
      sql += ` AND TO_CHAR(expense_date, 'YYYY-MM') = $${paramIndex}`;
      params.push(month);
      paramIndex++;
    }

    if (category) {
      sql += ` AND (
        (is_split = false AND category = $${paramIndex}) OR
        (is_split = true AND id IN (SELECT expense_id FROM expense_splits WHERE category = $${paramIndex}))
      )`;
      params.push(category);
      paramIndex++;
    }

    if (search) {
      sql += ` AND (merchant ILIKE $${paramIndex} OR notes ILIKE $${paramIndex})`;
      params.push(`%${search}%`);
      paramIndex++;
    }

    sql += ' ORDER BY expense_date DESC, created_at DESC';

    const result = await query(sql, params);
    const expenses = result.rows;

    // Attach splits for any split expenses
    const splitExpenseIds = expenses.filter((e) => e.is_split).map((e) => e.id);
    if (splitExpenseIds.length > 0) {
      const splitsResult = await query(
        `SELECT id, expense_id, category, amount::float, description, created_at
         FROM expense_splits
         WHERE expense_id = ANY($1::uuid[])
         ORDER BY created_at ASC`,
        [splitExpenseIds]
      );
      const splitsMap = {};
      splitsResult.rows.forEach((s) => {
        if (!splitsMap[s.expense_id]) splitsMap[s.expense_id] = [];
        splitsMap[s.expense_id].push(s);
      });
      expenses.forEach((e) => {
        if (e.is_split) {
          e.splits = splitsMap[e.id] || [];
        }
      });
    }

    res.status(200).json(expenses);
  } catch (error) {
    next(error);
  }
};

export const getExpenseById = async (req, res, next) => {
  try {
    const userId = req.user.id;
    const expenseId = req.params.id;

    const result = await query(
      `SELECT id, user_id, amount::float, merchant, category,
              TO_CHAR(expense_date, 'YYYY-MM-DD') AS expense_date,
              notes, is_split, receipt_image, receipt_data, created_at, updated_at
       FROM expenses
       WHERE id = $1 AND user_id = $2`,
      [expenseId, userId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Expense record not found.' });
    }

    const expense = result.rows[0];

    // Fetch splits if available
    const splitsResult = await query(
      `SELECT id, expense_id, category, amount::float, description, created_at
       FROM expense_splits
       WHERE expense_id = $1
       ORDER BY created_at ASC`,
      [expenseId]
    );
    expense.splits = splitsResult.rows;

    res.status(200).json(expense);
  } catch (error) {
    next(error);
  }
};

export const createExpense = async (req, res, next) => {
  try {
    const userId = req.user.id;
    const validatedData = expenseSchema.parse(req.body);
    const { amount, merchant, category, expense_date, notes, receipt_image, receipt_data } = validatedData;

    // Check for duplicates scoped strictly to the authenticated user
    const existingResult = await query(
      `SELECT id, user_id, amount::float, merchant, category,
              TO_CHAR(expense_date, 'YYYY-MM-DD') AS expense_date,
              receipt_data
       FROM expenses
       WHERE user_id = $1`,
      [userId]
    );

    const dup = detectDuplicate(validatedData, existingResult.rows, []);
    if (dup && dup.isDuplicate) {
      return res.status(409).json({
        error: dup.reason === 'reference_match'
          ? 'Duplicate expense detected: identical transaction reference found.'
          : 'Possible duplicate expense detected.',
        duplicate: true,
        reason: dup.reason,
        message: dup.message,
        existing_expense: dup.existing_expense,
      });
    }

    const result = await query(
      `INSERT INTO expenses (user_id, amount, merchant, category, expense_date, notes, is_split, receipt_image, receipt_data)
       VALUES ($1, $2, $3, $4, $5, $6, false, $7, $8)
       RETURNING id, user_id, amount::float, merchant, category,
                 TO_CHAR(expense_date, 'YYYY-MM-DD') AS expense_date,
                 notes, is_split, receipt_image, receipt_data, created_at, updated_at`,
      [userId, amount, merchant, category, expense_date, notes, receipt_image || null, receipt_data ? JSON.stringify(receipt_data) : null]
    );

    res.status(201).json(result.rows[0]);
  } catch (error) {
    next(error);
  }
};

export const createBatchExpenses = async (req, res, next) => {
  try {
    const userId = req.user.id;
    const { expenses } = req.body;

    if (!Array.isArray(expenses) || expenses.length === 0) {
      return res.status(400).json({ error: 'Please provide an array of expenses to save.' });
    }

    // Step 1: Validate all items with expenseSchema first
    const validatedItems = [];
    for (const exp of expenses) {
      validatedItems.push(expenseSchema.parse(exp));
    }

    // Step 2: Fetch existing user expenses for duplicate checking
    const existingResult = await query(
      `SELECT id, user_id, amount::float, merchant, category,
              TO_CHAR(expense_date, 'YYYY-MM-DD') AS expense_date,
              receipt_data
       FROM expenses
       WHERE user_id = $1`,
      [userId]
    );
    const existingDbExpenses = existingResult.rows;

    // Step 3: Check all candidates against existing records and within batch
    const priorBatchCandidates = [];
    for (let i = 0; i < validatedItems.length; i++) {
      const item = validatedItems[i];
      const dup = detectDuplicate(item, existingDbExpenses, priorBatchCandidates);
      if (dup && dup.isDuplicate) {
        return res.status(409).json({
          error: dup.reason === 'reference_match'
            ? 'Duplicate expense detected in batch: identical transaction reference found.'
            : 'Possible duplicate expense detected in batch.',
          duplicate: true,
          reason: dup.reason,
          message: dup.message,
          duplicate_index: i,
          existing_expense: dup.existing_expense,
        });
      }
      priorBatchCandidates.push(item);
    }

    // Step 4: If all items passed validation and duplicate checks, insert them
    const insertedRows = [];
    for (const item of validatedItems) {
      const { amount, merchant, category, expense_date, notes, receipt_image, receipt_data } = item;

      const result = await query(
        `INSERT INTO expenses (user_id, amount, merchant, category, expense_date, notes, is_split, receipt_image, receipt_data)
         VALUES ($1, $2, $3, $4, $5, $6, false, $7, $8)
         RETURNING id, user_id, amount::float, merchant, category,
                   TO_CHAR(expense_date, 'YYYY-MM-DD') AS expense_date,
                   notes, is_split, receipt_image, receipt_data, created_at, updated_at`,
        [userId, amount, merchant, category, expense_date, notes, receipt_image || null, receipt_data ? JSON.stringify(receipt_data) : null]
      );
      insertedRows.push(result.rows[0]);
    }

    res.status(201).json({
      success: true,
      count: insertedRows.length,
      data: insertedRows,
    });
  } catch (error) {
    next(error);
  }
};

export const updateExpense = async (req, res, next) => {
  try {
    const userId = req.user.id;
    const expenseId = req.params.id;
    const validatedData = updateExpenseSchema.parse(req.body);

    // Step 1: Verify existence and ownership of the target expense
    const currentResult = await query(
      `SELECT id, user_id, amount::float, merchant, category,
              TO_CHAR(expense_date, 'YYYY-MM-DD') AS expense_date,
              notes, is_split, receipt_image, receipt_data
       FROM expenses
       WHERE id = $1 AND user_id = $2`,
      [expenseId, userId]
    );

    if (currentResult.rows.length === 0) {
      return res.status(404).json({ error: 'Expense record not found or unauthorized.' });
    }

    const currentExpense = currentResult.rows[0];

    // Step 2: Protect Split Expense Integrity (Stage 5A)
    // If an expense is split across categories, reject attempts to change its total amount
    // or parent category directly to prevent reconciliation and reporting inconsistencies.
    if (currentExpense.is_split) {
      if (
        validatedData.amount !== undefined &&
        Math.abs(validatedData.amount - Number(currentExpense.amount)) >= 0.01
      ) {
        return res.status(400).json({
          error:
            'Cannot modify the total amount of a split transaction directly. Please adjust category allocations in Digital Receipt or revert the split first.',
        });
      }

      if (
        validatedData.category !== undefined &&
        validatedData.category !== currentExpense.category
      ) {
        return res.status(400).json({
          error:
            'Cannot modify the category of a split transaction directly because its spending is allocated across multiple categories. Please manage category allocations in Digital Receipt or revert the split first.',
        });
      }
    }

    // Step 3: Build candidate object by merging current values with proposed updates
    const candidate = {
      ...currentExpense,
      ...validatedData,
      allow_duplicate: validatedData.allow_duplicate === true,
    };

    // Step 3: Fetch other expenses for this authenticated user, strictly excluding the expense being updated
    const otherExpensesResult = await query(
      `SELECT id, user_id, amount::float, merchant, category,
              TO_CHAR(expense_date, 'YYYY-MM-DD') AS expense_date,
              receipt_data
       FROM expenses
       WHERE user_id = $1 AND id != $2`,
      [userId, expenseId]
    );

    // Defense-in-depth: guarantee self-exclusion in JavaScript layer
    const otherExpenses = otherExpensesResult.rows.filter((e) => e.id !== expenseId);

    // Step 4: Run duplicate detection against other expenses of this user
    const dup = detectDuplicate(candidate, otherExpenses, []);
    if (dup && dup.isDuplicate) {
      return res.status(409).json({
        error: dup.reason === 'reference_match'
          ? 'Duplicate expense detected: identical transaction reference found.'
          : 'Possible duplicate expense detected.',
        duplicate: true,
        reason: dup.reason,
        message: dup.message,
        existing_expense: dup.existing_expense,
      });
    }

    // Step 5: Build dynamic UPDATE query
    const fields = [];
    const params = [expenseId, userId];
    let paramIndex = 3;

    if (validatedData.amount !== undefined) {
      fields.push(`amount = $${paramIndex}`);
      params.push(validatedData.amount);
      paramIndex++;
    }

    if (validatedData.merchant !== undefined) {
      fields.push(`merchant = $${paramIndex}`);
      params.push(validatedData.merchant);
      paramIndex++;
    }

    if (validatedData.category !== undefined) {
      fields.push(`category = $${paramIndex}`);
      params.push(validatedData.category);
      paramIndex++;
    }

    if (validatedData.expense_date !== undefined) {
      fields.push(`expense_date = $${paramIndex}`);
      params.push(validatedData.expense_date);
      paramIndex++;
    }

    if (validatedData.notes !== undefined) {
      fields.push(`notes = $${paramIndex}`);
      params.push(validatedData.notes);
      paramIndex++;
    }

    if (validatedData.receipt_image !== undefined) {
      fields.push(`receipt_image = $${paramIndex}`);
      params.push(validatedData.receipt_image || null);
      paramIndex++;
    }

    if (validatedData.receipt_data !== undefined) {
      fields.push(`receipt_data = $${paramIndex}`);
      params.push(validatedData.receipt_data ? JSON.stringify(validatedData.receipt_data) : null);
      paramIndex++;
    }

    fields.push('updated_at = CURRENT_TIMESTAMP');

    const sql = `
      UPDATE expenses
      SET ${fields.join(', ')}
      WHERE id = $1 AND user_id = $2
      RETURNING id, user_id, amount::float, merchant, category,
                TO_CHAR(expense_date, 'YYYY-MM-DD') AS expense_date,
                notes, is_split, receipt_image, receipt_data, created_at, updated_at
    `;

    const result = await query(sql, params);
    const updatedRecord = result.rows[0];

    // If the updated record is split, attach existing splits for complete response integrity
    if (updatedRecord && updatedRecord.is_split) {
      const splitsResult = await query(
        `SELECT id, expense_id, category, amount::float, description, created_at
         FROM expense_splits
         WHERE expense_id = $1 AND user_id = $2
         ORDER BY created_at ASC`,
        [expenseId, userId]
      );
      updatedRecord.splits = splitsResult.rows;
    }

    res.status(200).json(updatedRecord);
  } catch (error) {
    next(error);
  }
};

export const deleteExpense = async (req, res, next) => {
  try {
    const userId = req.user.id;
    const expenseId = req.params.id;

    const result = await query(
      `DELETE FROM expenses
       WHERE id = $1 AND user_id = $2`,
      [expenseId, userId]
    );

    if (result.rowCount === 0) {
      return res.status(404).json({ error: 'Expense record not found or unauthorized.' });
    }

    res.status(204).send();
  } catch (error) {
    next(error);
  }
};

export const getSummary = async (req, res, next) => {
  try {
    const userId = req.user.id;
    const month = req.query.month || new Date().toISOString().slice(0, 7);

    // Total spent & transaction count (flexible everyday spending, excluding fixed housing obligations)
    // Note: Split transactions are parent expenses whose splits sum to the expense total.
    // Therefore, total spent & transaction count use the parent expense rows to count each transaction exactly once.
    const totalResult = await query(
      `SELECT COALESCE(SUM(amount), 0)::float AS total_spent,
              COUNT(*)::int AS transaction_count
       FROM expenses
       WHERE user_id = $1 AND TO_CHAR(expense_date, 'YYYY-MM') = $2 AND category != 'Housing'`,
      [userId, month]
    );

    // Spend by category (combines unsplit expenses and split allocations)
    const categoryResult = await query(
      `WITH combined_categories AS (
         SELECT category, amount
         FROM expenses
         WHERE user_id = $1 AND TO_CHAR(expense_date, 'YYYY-MM') = $2 
           AND category != 'Housing' AND is_split = false
         UNION ALL
         SELECT s.category, s.amount
         FROM expense_splits s
         JOIN expenses e ON s.expense_id = e.id
         WHERE e.user_id = $1 AND TO_CHAR(e.expense_date, 'YYYY-MM') = $2 
           AND s.category != 'Housing' AND e.is_split = true
       )
       SELECT category,
              SUM(amount)::float AS total_spent,
              COUNT(*)::int AS count
       FROM combined_categories
       GROUP BY category
       ORDER BY total_spent DESC`,
      [userId, month]
    );

    // Recent 5 expenses (strictly flexible everyday expenses)
    const recentResult = await query(
      `SELECT id, amount::float, merchant, category,
              TO_CHAR(expense_date, 'YYYY-MM-DD') AS expense_date, notes, is_split
       FROM expenses
       WHERE user_id = $1 AND category != 'Housing'
       ORDER BY expense_date DESC, created_at DESC
       LIMIT 5`,
      [userId]
    );

    const totalSpent = totalResult.rows[0].total_spent;
    const categoryBreakdown = categoryResult.rows.map((row) => ({
      category: row.category,
      total_spent: row.total_spent,
      percentage: totalSpent > 0 ? Number(((row.total_spent / totalSpent) * 100).toFixed(1)) : 0,
      count: row.count,
    }));

    res.status(200).json({
      month,
      total_spent: totalSpent,
      transaction_count: totalResult.rows[0].transaction_count,
      top_category: categoryBreakdown.length > 0 ? categoryBreakdown[0].category : null,
      category_breakdown: categoryBreakdown,
      recent_expenses: recentResult.rows,
    });
  } catch (error) {
    next(error);
  }
};

export const splitExpense = async (req, res, next) => {
  try {
    const userId = req.user.id;
    const expenseId = req.params.id;
    const validatedBody = expenseSplitsSchema.parse(req.body);
    const { splits } = validatedBody;

    // 1. Fetch parent expense (exclude large receipt_image to minimize DB payload and latency)
    const expResult = await query(
      `SELECT id, user_id, amount::float, merchant, category,
              TO_CHAR(expense_date, 'YYYY-MM-DD') AS expense_date,
              notes, is_split, receipt_data
       FROM expenses
       WHERE id = $1 AND user_id = $2`,
      [expenseId, userId]
    );

    if (expResult.rows.length === 0) {
      return res.status(404).json({ error: 'Expense record not found or unauthorized.' });
    }

    const parentExpense = expResult.rows[0];
    const expenseAmount = Number(parentExpense.amount);
    const splitSum = splits.reduce((acc, s) => acc + Number(s.amount), 0);

    // Reconcile amounts: strict pennies comparison
    const diff = Math.abs(Math.round(splitSum * 100) - Math.round(expenseAmount * 100)) / 100;
    if (diff > 0.01) {
      return res.status(400).json({
        error: `Allocations total (₹${splitSum.toFixed(2)}) must exactly reconcile with the transaction total (₹${expenseAmount.toFixed(2)}). Discrepancy: ₹${diff.toFixed(2)}`,
      });
    }

    // 2. Perform atomic split replacement using a dedicated connection client from pool
    let client;
    try {
      client = await getClient();
      await client.query('BEGIN');
      await client.query('DELETE FROM expense_splits WHERE expense_id = $1 AND user_id = $2', [expenseId, userId]);

      const insertedSplits = [];
      for (const s of splits) {
        const insRes = await client.query(
          `INSERT INTO expense_splits (expense_id, user_id, category, amount, description)
           VALUES ($1, $2, $3, $4, $5)
           RETURNING id, expense_id, user_id, category, amount::float, description, created_at`,
          [expenseId, userId, s.category, Number(s.amount), s.description || null]
        );
        insertedSplits.push(insRes.rows[0]);
      }

      await client.query(
        `UPDATE expenses
         SET is_split = true, updated_at = CURRENT_TIMESTAMP
         WHERE id = $1 AND user_id = $2`,
        [expenseId, userId]
      );

      await client.query('COMMIT');

      res.status(200).json({
        ...parentExpense,
        is_split: true,
        splits: insertedSplits,
      });
    } catch (txErr) {
      if (client) {
        await client.query('ROLLBACK').catch(() => {});
      }
      throw txErr;
    } finally {
      if (client) {
        client.release();
      }
    }
  } catch (error) {
    next(error);
  }
};

export const revertExpenseSplit = async (req, res, next) => {
  try {
    const userId = req.user.id;
    const expenseId = req.params.id;

    const expResult = await query(
      `SELECT id, user_id, amount::float, merchant, category,
              TO_CHAR(expense_date, 'YYYY-MM-DD') AS expense_date,
              notes, is_split, receipt_data
       FROM expenses
       WHERE id = $1 AND user_id = $2`,
      [expenseId, userId]
    );

    if (expResult.rows.length === 0) {
      return res.status(404).json({ error: 'Expense record not found or unauthorized.' });
    }

    let client;
    try {
      client = await getClient();
      await client.query('BEGIN');
      await client.query('DELETE FROM expense_splits WHERE expense_id = $1 AND user_id = $2', [expenseId, userId]);
      await client.query(
        `UPDATE expenses
         SET is_split = false, updated_at = CURRENT_TIMESTAMP
         WHERE id = $1 AND user_id = $2`,
        [expenseId, userId]
      );
      await client.query('COMMIT');

      res.status(200).json({
        ...expResult.rows[0],
        is_split: false,
        splits: [],
      });
    } catch (txErr) {
      if (client) {
        await client.query('ROLLBACK').catch(() => {});
      }
      throw txErr;
    } finally {
      if (client) {
        client.release();
      }
    }
  } catch (error) {
    next(error);
  }
};

export const scanReceipt = async (req, res, next) => {
  try {
    const { image, mimeType } = req.body;

    if (!image) {
      return res.status(400).json({ error: 'Receipt image data is required.' });
    }

    const extracted = await extractExpenseFromReceiptImage({
      imageBase64: image,
      mimeType: mimeType || 'image/jpeg',
    });

    res.status(200).json({
      success: true,
      data: extracted,
    });
  } catch (error) {
    console.error('Scan receipt error:', error);
    res.status(500).json({
      error: error.message || 'Failed to scan receipt image.',
    });
  }
};

export default {
  getExpenses,
  getExpenseById,
  createExpense,
  createBatchExpenses,
  updateExpense,
  deleteExpense,
  getSummary,
  splitExpense,
  revertExpenseSplit,
  scanReceipt,
};
