import { z } from 'zod';

export const EXPENSE_CATEGORIES = [
  'Housing',
  'Transportation',
  'Food & Dining',
  'Utilities',
  'Entertainment',
  'Healthcare',
  'Shopping',
  'Personal Care',
  'Miscellaneous',
];

export const expenseSchema = z.object({
  amount: z.coerce
    .number({ invalid_type_error: 'Amount must be a valid number' })
    .positive('Amount must be greater than zero')
    .max(10000000, 'Amount is unrealistically large'),
  merchant: z
    .string({ required_error: 'Merchant name is required' })
    .trim()
    .min(1, 'Merchant name cannot be empty')
    .max(100, 'Merchant name cannot exceed 100 characters'),
  category: z.enum(EXPENSE_CATEGORIES, {
    errorMap: () => ({
      message: `Category must be one of: ${EXPENSE_CATEGORIES.join(', ')}`,
    }),
  }),
  expense_date: z
    .string({ required_error: 'Expense date is required' })
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be formatted as YYYY-MM-DD')
    .refine(
      (val) => {
        const parts = val.split('-').map(Number);
        const y = parts[0];
        const m = parts[1];
        const d = parts[2];
        const date = new Date(val);
        return (
          date instanceof Date &&
          !isNaN(date.getTime()) &&
          date.getUTCFullYear() === y &&
          date.getUTCMonth() + 1 === m &&
          date.getUTCDate() === d
        );
      },
      { message: 'Expense date must be a valid calendar date' }
    ),
  notes: z
    .string()
    .trim()
    .max(255, 'Notes cannot exceed 255 characters')
    .optional()
    .nullable()
    .transform((val) => val || null),
  currency: z
    .string()
    .trim()
    .toUpperCase()
    .optional()
    .refine((val) => !val || val === 'INR', {
      message: 'Foreign currencies cannot be directly recorded as INR expenses without currency conversion support.',
    }),
  payment_status: z
    .string()
    .trim()
    .toLowerCase()
    .optional()
    .refine((val) => !val || val === 'paid', {
      message: 'Pending payments, unpaid invoices, or estimates cannot be recorded as completed expenses.',
    }),
  receipt_image: z.string().optional().nullable(),
  receipt_data: z.any().optional().nullable(),
  allow_duplicate: z.boolean().optional().default(false),
});

export const splitItemSchema = z.object({
  category: z.enum(EXPENSE_CATEGORIES, {
    errorMap: () => ({ message: `Category must be one of: ${EXPENSE_CATEGORIES.join(', ')}` }),
  }),
  amount: z.coerce
    .number({ invalid_type_error: 'Split amount must be a number' })
    .positive('Split amount must be greater than zero')
    .max(10000000, 'Split amount is unrealistically large'),
  description: z.string().trim().max(255).optional().nullable(),
});

export const expenseSplitsSchema = z.object({
  splits: z
    .array(splitItemSchema)
    .min(1, 'Category splitting requires at least 1 allocation'),
});

export const updateExpenseSchema = expenseSchema.partial().refine(
  (data) => Object.keys(data).length > 0,
  { message: 'At least one field must be provided to update' }
);

export const expenseQuerySchema = z.object({
  month: z
    .string()
    .regex(/^\d{4}-\d{2}$/, 'Month query must be formatted as YYYY-MM')
    .optional(),
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date query must be formatted as YYYY-MM-DD')
    .optional(),
  startDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Start date must be formatted as YYYY-MM-DD')
    .optional(),
  endDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'End date must be formatted as YYYY-MM-DD')
    .optional(),
  category: z.enum(EXPENSE_CATEGORIES).optional(),
  search: z.string().trim().max(100).optional(),
});
