import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DB_FILE_PATH = path.join(__dirname, '../../database/local-db.json');

export class MockDatabase {
  constructor() {
    this.reset();
  }

  reset() {
    this.users = [];
    this.expenses = [];
    this.expense_splits = [];
    this.ai_insights = [];
    this.budgets = [];
    this.refresh_tokens = [];
  }

  init() {
    if (process.env.NODE_ENV === 'test') {
      this.seedDefaultData();
      return;
    }

    try {
      if (fs.existsSync(DB_FILE_PATH)) {
        const raw = fs.readFileSync(DB_FILE_PATH, 'utf-8');
        const data = JSON.parse(raw);
        this.users = Array.isArray(data.users) ? data.users : [];
        this.expenses = Array.isArray(data.expenses) ? data.expenses : [];
        this.expense_splits = Array.isArray(data.expense_splits) ? data.expense_splits : [];
        this.ai_insights = Array.isArray(data.ai_insights) ? data.ai_insights : [];
        this.budgets = Array.isArray(data.budgets) ? data.budgets : [];
        this.refresh_tokens = Array.isArray(data.refresh_tokens) ? data.refresh_tokens : [];

        if (this.users.length === 0) {
          this.seedDefaultData();
          this.saveToDisk();
        }
        return;
      }
    } catch (err) {
      console.warn('⚠️ Could not load local-db.json, seeding defaults:', err.message);
    }

    this.seedDefaultData();
    this.saveToDisk();
  }

  saveToDisk() {
    if (process.env.NODE_ENV === 'test') return;
    try {
      const dir = path.dirname(DB_FILE_PATH);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      const data = {
        users: this.users,
        expenses: this.expenses,
        expense_splits: this.expense_splits,
        ai_insights: this.ai_insights,
        budgets: this.budgets,
        refresh_tokens: this.refresh_tokens,
      };
      fs.writeFileSync(DB_FILE_PATH, JSON.stringify(data, null, 2), 'utf-8');
    } catch (err) {
      console.error('Failed to save local database to disk:', err.message);
    }
  }

  seedDefaultData() {
    this.reset();
    const demoUserId = '00000000-0000-0000-0000-000000000001';
    const passwordHash = bcrypt.hashSync('Password123!', 10);
    this.users.push({
      id: demoUserId,
      name: 'Demo User',
      email: 'demo@example.com',
      password_hash: passwordHash,
      role: 'user',
      created_at: new Date().toISOString(),
    });
    // Fresh zero-state: no fake expenses or pre-seeded budgets
    this.expenses = [];
    this.expense_splits = [];
    this.budgets = [];
    this.ai_insights = [];
  }

  async query(text, params = []) {
    // Normalize whitespace for reliable SQL pattern matching
    const sql = text.replace(/\s+/g, ' ').trim();

    // Transactions support
    if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') {
      return { rows: [], rowCount: 0 };
    }

    // 1. Check user exists by email
    if (sql.includes('SELECT id FROM users WHERE email = $1')) {
      const user = this.users.find((u) => u.email.toLowerCase() === params[0].toLowerCase());
      return { rows: user ? [{ id: user.id }] : [], rowCount: user ? 1 : 0 };
    }

    // 2. Insert user
    if (sql.startsWith('INSERT INTO users')) {
      const id = crypto.randomUUID();
      const [name, email, password_hash, role] = params;
      const user = {
        id,
        name,
        email,
        password_hash,
        role: role || 'user',
        created_at: new Date().toISOString(),
      };
      this.users.push(user);
      this.saveToDisk();
      return {
        rows: [{ id: user.id, name: user.name, email: user.email, role: user.role, created_at: user.created_at }],
        rowCount: 1,
      };
    }

    // 3. Select user by email for login
    if (sql.startsWith('SELECT') && sql.includes('FROM users WHERE email = $1')) {
      const user = this.users.find((u) => u.email.toLowerCase() === params[0].toLowerCase());
      return { rows: user ? [{ ...user, role: user.role || 'user' }] : [], rowCount: user ? 1 : 0 };
    }

    // 4. Select user by id for getMe
    if (sql.startsWith('SELECT') && sql.includes('FROM users WHERE id = $1')) {
      const user = this.users.find((u) => u.id === params[0]);
      return {
        rows: user
          ? [{ id: user.id, name: user.name, email: user.email, role: user.role || 'user', created_at: user.created_at }]
          : [],
        rowCount: user ? 1 : 0,
      };
    }

    // --- REFRESH TOKENS QUERIES ---
    if (sql.startsWith('INSERT INTO refresh_tokens')) {
      const [id, user_id, token_hash, expires_at] = params;
      const record = {
        id: id || crypto.randomUUID(),
        user_id,
        token_hash,
        expires_at,
        created_at: new Date().toISOString(),
        revoked_at: null,
        replaced_by_token_hash: null,
      };
      this.refresh_tokens.push(record);
      this.saveToDisk();
      return { rows: [record], rowCount: 1 };
    }

    if (sql.startsWith('SELECT') && sql.includes('FROM refresh_tokens WHERE token_hash = $1')) {
      const record = this.refresh_tokens.find((t) => t.token_hash === params[0]);
      return { rows: record ? [{ ...record }] : [], rowCount: record ? 1 : 0 };
    }

    if (sql.includes('UPDATE refresh_tokens SET revoked_at = CURRENT_TIMESTAMP WHERE user_id = $1 AND revoked_at IS NULL')) {
      let count = 0;
      for (const t of this.refresh_tokens) {
        if (t.user_id === params[0] && !t.revoked_at) {
          t.revoked_at = new Date().toISOString();
          count++;
        }
      }
      if (count > 0) {
        this.saveToDisk();
      }
      return { rows: [], rowCount: count };
    }

    if (sql.includes('UPDATE refresh_tokens SET revoked_at = CURRENT_TIMESTAMP, replaced_by_token_hash = $1 WHERE id = $2')) {
      const record = this.refresh_tokens.find((t) => t.id === params[1]);
      if (record) {
        record.revoked_at = new Date().toISOString();
        record.replaced_by_token_hash = params[0];
        this.saveToDisk();
        return { rows: [record], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    }

    if (sql.includes('UPDATE refresh_tokens SET revoked_at = CURRENT_TIMESTAMP WHERE token_hash = $1')) {
      const record = this.refresh_tokens.find((t) => t.token_hash === params[0]);
      if (record) {
        record.revoked_at = new Date().toISOString();
        this.saveToDisk();
        return { rows: [record], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    }

    if (sql.includes('UPDATE refresh_tokens SET revoked_at = CURRENT_TIMESTAMP WHERE id = $1')) {
      const record = this.refresh_tokens.find((t) => t.id === params[0]);
      if (record) {
        record.revoked_at = new Date().toISOString();
        this.saveToDisk();
        return { rows: [record], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    }

    // 5. Insert expense
    if (sql.startsWith('INSERT INTO expenses')) {
      const id = crypto.randomUUID();
      const [user_id, amount, merchant, category, expense_date, notes, receipt_image, receipt_data] = params;
      const expense = {
        id,
        user_id,
        amount: Number(amount),
        merchant,
        category,
        expense_date,
        notes: notes || null,
        is_split: false,
        receipt_image: receipt_image || null,
        receipt_data: receipt_data ? (typeof receipt_data === 'string' ? JSON.parse(receipt_data) : receipt_data) : null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
      this.expenses.push(expense);
      this.saveToDisk();
      return { rows: [expense], rowCount: 1 };
    }

    // 6. Delete expense (check before SELECT to prevent substring match)
    if (sql.startsWith('DELETE FROM expenses')) {
      const [id, user_id] = params;
      const initialLength = this.expenses.length;
      this.expenses = this.expenses.filter((e) => !(e.id === id && e.user_id === user_id));
      this.expense_splits = this.expense_splits.filter((s) => s.expense_id !== id);
      const deletedCount = initialLength - this.expenses.length;
      if (deletedCount > 0) {
        this.saveToDisk();
      }
      return { rows: [], rowCount: deletedCount };
    }

    // --- EXPENSE SPLITS QUERIES ---
    if (sql.startsWith('DELETE FROM expense_splits WHERE expense_id = $1')) {
      const expenseId = params[0];
      const userId = params[1];
      const initialCount = this.expense_splits.length;
      this.expense_splits = this.expense_splits.filter((s) => {
        if (s.expense_id !== expenseId) return true;
        if (userId && s.user_id && s.user_id !== userId) return true;
        return false;
      });
      this.saveToDisk();
      return { rows: [], rowCount: initialCount - this.expense_splits.length };
    }

    if (sql.startsWith('INSERT INTO expense_splits')) {
      const id = crypto.randomUUID();
      const [expense_id, user_id, category, amount, description] = params;
      const split = {
        id,
        expense_id,
        user_id,
        category,
        amount: Number(amount),
        description: description || null,
        created_at: new Date().toISOString(),
      };
      this.expense_splits.push(split);
      this.saveToDisk();
      return { rows: [split], rowCount: 1 };
    }

    if (sql.startsWith('SELECT') && sql.includes('FROM expense_splits WHERE expense_id = $1')) {
      const expenseId = params[0];
      const splits = this.expense_splits.filter((s) => s.expense_id === expenseId);
      return { rows: splits.map((s) => ({ ...s })), rowCount: splits.length };
    }

    if (sql.startsWith('SELECT') && sql.includes('FROM expense_splits WHERE expense_id = ANY')) {
      const expenseIds = Array.isArray(params[0]) ? params[0] : [];
      const splits = this.expense_splits.filter((s) => expenseIds.includes(s.expense_id));
      return { rows: splits.map((s) => ({ ...s })), rowCount: splits.length };
    }

    if (sql.startsWith('UPDATE expenses') && sql.includes('SET is_split =')) {
      const expenseId = params[0];
      const expense = this.expenses.find((e) => e.id === expenseId);
      if (expense) {
        expense.is_split = sql.includes('SET is_split = true');
        expense.updated_at = new Date().toISOString();
        this.saveToDisk();
        return { rows: [expense], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    }

    // 7. Select single expense by id and user_id
    if (sql.startsWith('SELECT') && sql.includes('FROM expenses WHERE id = $1 AND user_id = $2')) {
      const [id, user_id] = params;
      const expense = this.expenses.find((e) => e.id === id && e.user_id === user_id);
      return { rows: expense ? [{ ...expense }] : [], rowCount: expense ? 1 : 0 };
    }

    // 8. Summary query - Total spent
    if (sql.includes('COALESCE(SUM(amount), 0)::float AS total_spent')) {
      const [userId, month] = params;
      const excludeHousing = sql.includes("category != 'Housing'");
      const filtered = this.expenses.filter((e) => e.user_id === userId && e.expense_date.startsWith(month) && (!excludeHousing || e.category !== 'Housing'));
      const total = filtered.reduce((acc, curr) => acc + curr.amount, 0);
      return { rows: [{ total_spent: total, transaction_count: filtered.length }], rowCount: 1 };
    }

    // 9. Summary query - Category breakdown (combines unsplit expenses and split allocations)
    if (sql.includes('GROUP BY category') || sql.includes('combined_categories')) {
      const [userId, month] = params;
      const excludeHousing = sql.includes("category != 'Housing'");
      const map = {};

      // 1. Unsplit expenses
      this.expenses
        .filter((e) => e.user_id === userId && e.expense_date.startsWith(month) && (!e.is_split) && (!excludeHousing || e.category !== 'Housing'))
        .forEach((e) => {
          if (!map[e.category]) map[e.category] = { total_spent: 0, count: 0 };
          map[e.category].total_spent += e.amount;
          map[e.category].count += 1;
        });

      // 2. Split expense allocations
      this.expense_splits
        .filter((s) => {
          const parent = this.expenses.find((e) => e.id === s.expense_id);
          return parent && parent.user_id === userId && parent.expense_date.startsWith(month) && parent.is_split && (!excludeHousing || s.category !== 'Housing');
        })
        .forEach((s) => {
          if (!map[s.category]) map[s.category] = { total_spent: 0, count: 0 };
          map[s.category].total_spent += s.amount;
          map[s.category].count += 1;
        });

      const rows = Object.entries(map).map(([category, val]) => ({
        category,
        total_spent: val.total_spent,
        count: val.count,
      }));
      rows.sort((a, b) => b.total_spent - a.total_spent);
      return { rows, rowCount: rows.length };
    }

    // 10. Recent 5 expenses
    if (sql.includes('LIMIT 5')) {
      const userId = params[0];
      const results = this.expenses.filter((e) => e.user_id === userId);
      results.sort((a, b) => new Date(b.expense_date) - new Date(a.expense_date));
      return { rows: results.slice(0, 5), rowCount: Math.min(results.length, 5) };
    }

    // 11. Select expenses for a user (with optional filters)
    if (sql.startsWith('SELECT') && sql.includes('FROM expenses WHERE user_id = $1')) {
      const userId = params[0];
      let results = this.expenses.filter((e) => e.user_id === userId);

      if (sql.includes('AND id != $2') || sql.includes('id != $2')) {
        const excludeId = params[1];
        results = results.filter((e) => e.id !== excludeId);
      }

      if (sql.includes("AND TO_CHAR(expense_date, 'YYYY-MM-DD') =")) {
        const dateParam = params.find((p, idx) => idx > 0 && typeof p === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(p));
        if (dateParam) {
          results = results.filter((e) => e.expense_date === dateParam);
        }
      } else if (sql.includes('AND expense_date >=')) {
        const dates = params.filter((p, idx) => idx > 0 && typeof p === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(p));
        if (dates.length >= 2) {
          results = results.filter((e) => e.expense_date >= dates[0] && e.expense_date <= dates[1]);
        } else if (dates.length === 1) {
          if (sql.includes('AND expense_date <=')) {
            results = results.filter((e) => e.expense_date <= dates[0]);
          } else {
            results = results.filter((e) => e.expense_date >= dates[0]);
          }
        }
      } else if (sql.includes("AND TO_CHAR(expense_date, 'YYYY-MM') =")) {
        const monthParam = params.find((p, idx) => idx > 0 && typeof p === 'string' && /^\d{4}-\d{2}$/.test(p));
        if (monthParam) {
          results = results.filter((e) => e.expense_date.startsWith(monthParam));
        }
      }

      if (sql.includes('AND category =') || sql.includes('expense_splits WHERE category =')) {
        const catParam = params.find((p, idx) => idx > 0 && ['Housing', 'Food & Dining', 'Transportation', 'Utilities', 'Entertainment', 'Healthcare', 'Shopping', 'Personal Care', 'Miscellaneous'].includes(p));
        if (catParam) {
          results = results.filter((e) => {
            if (!e.is_split && e.category === catParam) return true;
            if (e.is_split && this.expense_splits.some((s) => s.expense_id === e.id && s.category === catParam)) return true;
            return false;
          });
        }
      }

      if (sql.includes('AND (merchant ILIKE')) {
        const searchParam = params.find((p) => typeof p === 'string' && p.startsWith('%') && p.endsWith('%'));
        if (searchParam) {
          const raw = searchParam.slice(1, -1).toLowerCase();
          results = results.filter((e) => e.merchant.toLowerCase().includes(raw) || (e.notes && e.notes.toLowerCase().includes(raw)));
        }
      }

      // Sort by date desc
      results.sort((a, b) => new Date(b.expense_date) - new Date(a.expense_date));
      return { rows: results, rowCount: results.length };
    }

    // 12. Update expense
    if (sql.startsWith('UPDATE expenses')) {
      const [id, user_id] = params;
      const expense = this.expenses.find((e) => e.id === id && e.user_id === user_id);
      if (!expense) {
        return { rows: [], rowCount: 0 };
      }

      // Parse SQL SET clauses (e.g. amount = $3, merchant = $4)
      const setMatch = sql.match(/SET\s+([\s\S]+?)\s+WHERE/i);
      if (setMatch) {
        const assignments = setMatch[1].split(',').map((s) => s.trim());
        for (const assignment of assignments) {
          const match = assignment.match(/^([a-z_]+)\s*=\s*\$(\d+)$/i);
          if (match) {
            const col = match[1];
            const pIdx = parseInt(match[2], 10) - 1;
            const val = params[pIdx];
            if (col === 'amount') expense.amount = Number(val);
            else if (col === 'merchant') expense.merchant = val;
            else if (col === 'category') expense.category = val;
            else if (col === 'expense_date') expense.expense_date = val;
            else if (col === 'notes') expense.notes = val || null;
            else if (col === 'receipt_image') expense.receipt_image = val || null;
            else if (col === 'receipt_data') expense.receipt_data = val ? (typeof val === 'string' ? JSON.parse(val) : val) : null;
          }
        }
      } else {
        for (let i = 2; i < params.length; i++) {
          const val = params[i];
          if (typeof val === 'number') expense.amount = val;
          else if (typeof val === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(val)) expense.expense_date = val;
          else if (typeof val === 'string' && ['Housing', 'Food & Dining', 'Transportation', 'Utilities', 'Entertainment', 'Healthcare', 'Shopping', 'Personal Care', 'Miscellaneous'].includes(val)) expense.category = val;
          else if (typeof val === 'string' && val.length > 0) expense.merchant = val;
        }
      }

      expense.updated_at = new Date().toISOString();
      this.saveToDisk();
      return { rows: [{ ...expense }], rowCount: 1 };
    }

    // 13. AI insights select
    if (sql.startsWith('SELECT') && sql.includes('FROM ai_insights WHERE user_id = $1')) {
      const userId = params[0];
      const monthParam = params[1];
      let results = this.ai_insights.filter((i) => i.user_id === userId);
      if (monthParam) {
        results = results.filter((i) => i.report_month === monthParam);
      }
      return { rows: results, rowCount: results.length };
    }

    // 14. AI insights upsert
    if (sql.startsWith('INSERT INTO ai_insights')) {
      const [user_id, report_month, insight_data] = params;
      const parsedData = typeof insight_data === 'string' ? JSON.parse(insight_data) : insight_data;
      const existingIdx = this.ai_insights.findIndex((i) => i.user_id === user_id && i.report_month === report_month);
      const record = {
        id: crypto.randomUUID(),
        user_id,
        report_month,
        insight_data: parsedData,
        created_at: new Date().toISOString(),
      };
      if (existingIdx > -1) {
        this.ai_insights[existingIdx] = record;
      } else {
        this.ai_insights.push(record);
      }
      this.saveToDisk();
      return { rows: [record], rowCount: 1 };
    }

    // 15. Budgets select
    if (sql.includes('FROM budgets WHERE user_id = $1')) {
      const budget = this.budgets.find((b) => b.user_id === params[0]);
      return { rows: budget ? [{ ...budget }] : [], rowCount: budget ? 1 : 0 };
    }

    // 16. Budgets upsert
    if (sql.startsWith('INSERT INTO budgets')) {
      const [user_id, monthly_income, savings_target_percentage, fixed_bills] = params;
      const parsedBills = typeof fixed_bills === 'string' ? JSON.parse(fixed_bills) : fixed_bills;
      const existingIdx = this.budgets.findIndex((b) => b.user_id === user_id);
      const record = {
        id: existingIdx > -1 ? this.budgets[existingIdx].id : crypto.randomUUID(),
        user_id,
        monthly_income: Number(monthly_income),
        savings_target_percentage: Number(savings_target_percentage),
        fixed_bills: parsedBills || [],
        created_at: existingIdx > -1 ? this.budgets[existingIdx].created_at : new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
      if (existingIdx > -1) {
        this.budgets[existingIdx] = record;
      } else {
        this.budgets.push(record);
      }
      this.saveToDisk();
      return { rows: [record], rowCount: 1 };
    }

    // Health check
    if (sql.includes('SELECT 1 AS healthy')) {
      return { rows: [{ healthy: 1 }], rowCount: 1 };
    }

    return { rows: [], rowCount: 0 };
  }
}

export const mockDb = new MockDatabase();

export const createMockPool = () => ({
  query: (text, params) => mockDb.query(text, params),
  connect: async () => ({
    query: (text, params) => mockDb.query(text, params),
    release: () => {},
  }),
});

export default mockDb;
