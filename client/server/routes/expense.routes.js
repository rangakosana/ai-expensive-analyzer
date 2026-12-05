import { Router } from 'express';
import {
  getExpenses,
  getExpenseById,
  createExpense,
  createBatchExpenses,
  updateExpense,
  deleteExpense,
  getSummary,
  scanReceipt,
  splitExpense,
  revertExpenseSplit,
} from '../controllers/expense.controller.js';
import { authenticateToken } from '../middleware/auth.middleware.js';

const router = Router();

// All expense routes require authentication
router.use(authenticateToken);

router.get('/', getExpenses);
router.get('/summary', getSummary);
router.post('/scan-receipt', scanReceipt);
router.post('/batch', createBatchExpenses);
router.get('/:id', getExpenseById);
router.post('/:id/splits', splitExpense);
router.delete('/:id/splits', revertExpenseSplit);
router.post('/', createExpense);
router.put('/:id', updateExpense);
router.delete('/:id', deleteExpense);

export default router;
