-- Phase 3 Migration: Add Digital Receipt Support and Category Splits
-- All changes are strictly additive and non-destructive.

-- 1. Additive columns to expenses table
ALTER TABLE expenses ADD COLUMN IF NOT EXISTS is_split BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE expenses ADD COLUMN IF NOT EXISTS receipt_image TEXT;
ALTER TABLE expenses ADD COLUMN IF NOT EXISTS receipt_data JSONB;

-- 2. Dedicated expense_splits table
CREATE TABLE IF NOT EXISTS expense_splits (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    expense_id UUID NOT NULL REFERENCES expenses(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    category VARCHAR(50) NOT NULL,
    amount DECIMAL(12, 2) NOT NULL CHECK (amount > 0),
    description VARCHAR(255),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

-- 3. Query optimization and data isolation indexes
CREATE INDEX IF NOT EXISTS idx_expenses_is_split ON expenses(is_split);
CREATE INDEX IF NOT EXISTS idx_expense_splits_expense ON expense_splits(expense_id);
CREATE INDEX IF NOT EXISTS idx_expense_splits_user ON expense_splits(user_id);
CREATE INDEX IF NOT EXISTS idx_expense_splits_category ON expense_splits(category);
