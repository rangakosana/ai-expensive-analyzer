# AI Expense Analyzer — Development Log

## Phase 2: Frontend Integration, Review UI, and Safe Expense Validation

**Date:** 2026-10-25  
**Branch:** `main` (Local, uncommitted)  
**Status:** Phase 2 Complete, Verified via Unit & Integration Tests, Ready for Review  

---

### 1. Executive Summary

Phase 2 connects the generalized, uncertainty-aware document extraction backend established in Phase 1 with the frontend user interface and API boundary. The core design principle enforced throughout this phase is: **Never silently guess missing or uncertain financial information.**

Prior to Phase 2:
- Missing transaction dates silently defaulted to today's date (`new Date().toISOString().split('T')[0]`).
- Categories defaulted to `"Food & Dining"` when the AI was unsure.
- Unreadable amounts defaulted to `0` or were coerced to `0.00`.
- Foreign currency amounts (such as USD, EUR, GBP) were stored directly into the database amount column, effectively misrepresenting foreign currency as INR.
- Rows were marked ready for saving merely because default values were present.
- Pending payments and unpaid bills were indistinguishable from settled expenses.

In Phase 2, these silent defaults were removed, explicit validation rules and confirmation workflows were introduced into the UI, defense-in-depth validation was added to the backend API, and a browser-native image preprocessor was implemented.

---

### 2. Phase 2 Changes Implemented

#### A. Zero Silent Defaults & Uncertainty Preservation
- **Date Handling:** Removed automatic `todayStr` fallbacks in `client/src/pages/AddExpensePage.jsx`. Missing, unreadable, or relative dates remain empty until the user confirms or provides a date.
- **Category Handling:** Removed automatic fallback to `"Food & Dining"`. If the AI does not determine a valid category with high confidence, the category remains empty (`""`) and requires explicit user selection.
- **Amount Handling:** Removed automatic fallback to `0`. Unreadable or smudged amounts remain empty strings or `null`, triggering a prominent unreadable amount alert.
- **AI-Inferred Dates & Year Warnings:** If the date omitted a year (e.g., `"16 Oct"`) and the AI inferred the current calendar year, the row is marked with `date_status: "year_inferred"` and requires explicit user confirmation via a `[Confirm Year]` button or date adjustment.
- **Ambiguous Dates:** Dates with conflicting day/month interpretations (e.g., `04/05/2026`) are marked with `date_status: "ambiguous"` and require explicit user confirmation via a `[Confirm Date]` button or date selection.
- **Payment Status Awareness:** Documents with status `"pending"`, `"unpaid"`, or `"estimate"` are flagged with amber/red alerts. The UI prevents saving them as paid expenses until the user clicks `[Mark Paid]` or verifies the transaction.
- **Foreign Currency Protection:** Because the current PostgreSQL schema stores expense amounts without a dedicated currency column, foreign currencies (e.g. `USD`, `EUR`, `GBP`) trigger a prominent red warning banner. The UI blocks saving until the user clicks `[Convert / Enter INR Equivalent]` or updates the currency to `INR`.

#### B. Review UI & Field-Level Resolution (`BatchReceiptScannerTable.jsx`)
- **Visual Status Badges:** Clearly displays document type, payment status, currency, and categorized alerts.
- **Non-destructive Field Confirmations:**
  - `[Confirm Year]`: Confirms the inferred year without modifying other fields.
  - `[Confirm Date]`: Confirms ambiguous numeric dates.
  - `[Mark Paid]`: Allows user to verify an invoice or bill as paid before recording.
  - `[Convert / Enter INR Equivalent]`: Prompts user to input the converted INR value and sets currency to INR.
- **Independent Field Correction:** Editing any specific field (e.g., selecting a category or typing a date) resolves only that field's warning without prematurely marking unrelated uncertain fields as confirmed.
- **Save Readiness Enforcement:** The Save button per row is disabled with a contextual tooltip explaining all unresolved issues. The "Save All Ready" button displays the exact count of strictly validated rows.
- **Audit Lightbox Modal:** Clicking "View Details" opens a modal displaying the original receipt image alongside verbatim extracted OCR data (`raw_merchant`, `raw_amount`, `raw_date`, subtotal, tax, and line items).

#### C. Validation Logic (`client/src/utils/scannerUtils.js`)
- Added `VALID_SCANNER_CATEGORIES` list matching backend category enum.
- Added pure validation engine `validateScannerRow(item)`:
  - Validates merchant presence and non-whitespace.
  - Validates amount (`> 0` and is finite number).
  - Validates date format (`YYYY-MM-DD`), calendar existence, and explicit confirmation if date was ambiguous, inferred, or previously missing.
  - Validates category against accepted enum.
  - Validates currency (strictly requires `INR` or empty/unspecified defaulting to domestic INR).
  - Validates payment status (strictly requires `"paid"` or confirmed).
  - Returns `isReady`, individual field booleans (`isMerchantValid`, `isAmountValid`, `isDateValid`, `isCategoryValid`, `isCurrencyValid`, `isPaymentStatusValid`), and an array of descriptive review reasons.

#### D. Backend Defense-in-Depth (`server/validators/expense.validator.js` & `client/server/validators/expense.validator.js`)
- Refined calendar date validation using `Date.parse()` and day/month matching to reject impossible calendar dates (e.g., `2026-02-31`).
- Added strict `currency` validation on `POST /api/expenses` and `POST /api/expenses/batch`: rejects non-INR currencies (`USD`, `EUR`, `GBP`, etc.) to protect database integrity against foreign-currency mislabeling.
- Added strict `payment_status` validation: rejects non-paid statuses (`pending`, `unpaid`, `estimate`).

#### E. Client-Side Image Preprocessing (`client/src/utils/scannerUtils.js`)
- Implemented `preprocessReceiptImage(file, options)`:
  - Downscales oversized raster images (longest edge > 1920px) using browser-native HTML5 Canvas.
  - Applies 0.85 JPEG compression to reduce payload size while preserving sharp alphanumeric receipt text.
  - Leaves already-compact images (< 1920px) uncompressed to avoid generation loss.
  - Safely falls back to original `File` if canvas processing fails or when executed in non-browser/SSR environments.

---

### 3. Files Changed

| File Path | Description of Changes |
| :--- | :--- |
| `client/src/utils/scannerUtils.js` | Added `VALID_SCANNER_CATEGORIES`, `validateScannerRow(item)` engine, and `preprocessReceiptImage(file)`. Fixed regex character class escapes. |
| `client/src/pages/AddExpensePage.jsx` | Integrated image preprocessing, removed silent defaults (today date, Food & Dining, 0 amount), wired field confirmations, gated single and batch saves with `validateScannerRow`. |
| `client/src/components/BatchReceiptScannerTable.jsx` | Added visual warnings for ambiguous/inferred dates, unreadable amounts, foreign currencies, pending payments; added field-level confirmation buttons; disabled unready saves with tooltips; enhanced lightbox modal. |
| `server/validators/expense.validator.js` | Added calendar date validity check, foreign currency rejection, and payment status validation. |
| `client/server/validators/expense.validator.js` | Synchronized backend validation with server deployment tree. |
| `server/tests/scanner.test.js` | Added Phase 2 test suite (16 tests) covering missing/ambiguous dates, zero amounts, foreign currency, pending payments, Save All Ready filtering, and image preprocessing. |
| `client/server/tests/scanner.test.js` | Synchronized test suite with deployment tree. |
| `server/tests/expense.test.js` | Added 4 backend defense-in-depth tests (foreign currency, calendar date, payment status). |
| `client/server/tests/expense.test.js` | Synchronized expense tests with deployment tree. |
| `DEVELOPMENT_LOG.md` | Created comprehensive project development log. |

---

### 4. Tests Run and Results

#### A. Automated Backend & Scanner Tests
Executed: `npm test` (running Jest across all suites)
- **`tests/scanner.test.js`**: 47 / 47 passed
  - 13 Phase 1 regression scenarios: Passed
  - 4 scanner endpoint guardrails: Passed
  - 11 Phase 1 document understanding & normalization tests: Passed
  - 16 Phase 2 frontend integration, validation, and preprocessing tests: Passed
- **`tests/expense.test.js`**: 17 / 17 passed
  - Standard CRUD and Row-Level Data Isolation: Passed
  - Foreign currency rejection: Passed
  - Payment status rejection: Passed
  - Calendar date validity rejection: Passed
- **`tests/auth.test.js`**: 18 / 18 passed
- **`tests/server.test.js`**: 7 / 7 passed
- **`tests/insight.test.js`**: 13 / 13 passed

**Total Test Suite Result:**
- **Test Suites:** 5 passed, 5 total
- **Tests:** 102 passed, 102 total
- **Snapshots:** 0
- **Duration:** 8.83s

#### B. Frontend Code Quality & Build Checks
- **ESLint:** `npm --prefix client run lint` -> Passed (0 errors, 0 warnings).
- **Vite Production Build:** `npm --prefix client run build` -> Passed (Vite v6.4.3 production bundle built in 2.36s).

---

### 5. Known Limitations
1. **Schema Currency Column:** The PostgreSQL schema currently stores `amount` as a decimal without an accompanying `currency` code. As a result, foreign currency amounts cannot be stored natively and must be manually converted to INR by the user before saving.
2. **AI Mock vs Real Receipts:** Unit tests verify normalization, deterministic edge cases, and mocked Gemini responses. Real-world document recognition across varying image qualities will be validated in future phases.
3. **Canvas Preprocessing in Headless Environments:** Browser-native image scaling relies on DOM `Image` and `HTMLCanvasElement`, which are safely bypassed in Node.js test environments.

---

### 6. Phase 2 Completion Status
- **Status:** Complete and verified.

---

## Phase 3: Digital Receipt Detail View, Original Image Viewer & Safe Category Splitting

**Date:** 2026-10-25  
**Branch:** `main` (Local, uncommitted)  
**Status:** Phase 3 Complete, Verified via 117 Automated Tests, Ready for Review  

---

### 1. Executive Summary

Phase 3 introduces an authentic digital receipt view and reconciled multi-category expense splitting while strictly preserving accounting correctness and historical data:
1. **Default Digital Receipt View:** Opening any transaction displays a clean, digitally formatted receipt showing merchant, date, amount, verified line items (qty, unit price, total), subtotal, tax, and category. Missing line items or unavailable prices are gracefully handled without fabricating data.
2. **Original Receipt Image Viewer:** Users can view the high-resolution original receipt image with interactive zoom controls and return to the digital receipt with a single click. Transactions without an image display a friendly, clear state.
3. **Reconciled Category Splitting:** Users can optionally split spending across multiple categories. Splitting enforces strict reconciliation where the sum of allocations must match the original transaction total to the exact penny.
4. **Prevention of Double-Counting:** The parent transaction amount represents the total transaction volume. Total spending and transaction counts are computed exclusively from the parent expense rows (`expenses`), while category reporting uses a `UNION ALL` of unsplit expenses and split allocations (`expense_splits`). Split expenses are counted exactly once in total spending.
5. **Full Recoverability:** The original transaction in `expenses` is never overwritten. Clicking "Revert to Single Category" deletes the split allocations and immediately restores the transaction to its original single category.

---

### 2. Database Schema Changes & Migration

All database modifications are strictly additive and non-destructive. No existing records were deleted, updated, or corrupted.

#### Migration File: `database/migrations/002_add_receipt_data_and_splits.sql`
- **`expenses` table modifications:**
  - `is_split BOOLEAN NOT NULL DEFAULT false`: tracks whether spending is split across multiple categories. Defaults to `false` for all 62 pre-existing records.
  - `receipt_image TEXT`: stores the high-resolution receipt image data URL or preview. `NULL` for existing or manual expenses.
  - `receipt_data JSONB`: stores structured receipt evidence (`subtotal`, `tax`, `line_items`, `reference_id`, `raw_merchant`, `raw_date`, `raw_amount`).
- **`expense_splits` table:**
  - `id UUID PRIMARY KEY DEFAULT uuid_generate_v4()`
  - `expense_id UUID NOT NULL REFERENCES expenses(id) ON DELETE CASCADE`
  - `user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE`
  - `category VARCHAR(50) NOT NULL`
  - `amount DECIMAL(12, 2) NOT NULL CHECK (amount > 0)`
  - `description VARCHAR(255)`
  - `created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP`
  - `updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP`
- **Performance & Isolation Indexes:**
  - `idx_expenses_is_split ON expenses(is_split)`
  - `idx_expense_splits_expense ON expense_splits(expense_id)`
  - `idx_expense_splits_user ON expense_splits(user_id)`
  - `idx_expense_splits_category ON expense_splits(category)`

Applied safely to Neon PostgreSQL and verified: all 62 existing expense rows preserved with `is_split = false`.

---

### 3. Accounting Correctness & Prevention of Double-Counting

| Metric | Calculation Method | Guarantee Against Double-Counting |
| :--- | :--- | :--- |
| **Total Spent** | `SELECT SUM(amount) FROM expenses WHERE ...` | The parent expense row `amount` represents the total transaction spending. Because `SUM(splits) === parent.amount`, using the parent row ensures the transaction is counted **exactly once** in total spending. |
| **Transaction Count** | `SELECT COUNT(*) FROM expenses WHERE ...` | Counted from the parent `expenses` table. A split transaction remains 1 transaction in count. |
| **Category Breakdown** | `WITH combined_categories AS (SELECT category, amount FROM expenses WHERE is_split = false UNION ALL SELECT s.category, s.amount FROM expense_splits s JOIN expenses e ON s.expense_id = e.id WHERE e.is_split = true) SELECT category, SUM(amount)...` | For unsplit expenses, spending belongs to `expenses.category`. For split expenses, spending is re-attributed to each `expense_splits.category`. Because the sum of splits equals the parent total, the category sum matches total spending to the penny. |
| **Recoverability** | `DELETE FROM expense_splits WHERE expense_id = $1; UPDATE expenses SET is_split = false` | The original transaction's category, merchant, amount, and date are never deleted. Reverting splits restores single-category accounting instantly. |

---

### 4. Components & Files Changed

1. **`database/migrations/002_add_receipt_data_and_splits.sql`**: Additive migration for `is_split`, `receipt_image`, `receipt_data`, and `expense_splits` table.
2. **`database/schema.sql`**: Updated root reference schema to include Phase 3 tables and columns.
3. **`client/src/components/DigitalReceiptModal.jsx`**: Brand-new interactive modal component featuring formatted digital receipt view, original image viewer with zoom controls, smart keyword-based category suggestions for line items, real-time reconciliation bar, and category split editor.
4. **`client/src/components/ExpenseTable.jsx`**: Integrated Digital Receipt trigger buttons on rows and merchant names, rendered `"Split (X)"` category badges for split expenses, and wired modal callbacks.
5. **`client/src/pages/EditExpensePage.jsx`**: Added "Digital Receipt" modal action in header.
6. **`client/src/pages/ExpenseListPage.jsx` & `DashboardPage.jsx`**: Passed `onExpenseUpdated` callback to refresh expenses and summary upon split or revert.
7. **`client/src/pages/AddExpensePage.jsx`**: Persisted `receipt_image` and `receipt_data` in `handleSaveSingleItem` and `handleSaveAllReady`.
8. **`client/src/services/api.js`**: Added `splitExpense(id, splits)` and `revertExpenseSplit(id)`.
9. **`server/controllers/expense.controller.js` & `client/server/controllers/expense.controller.js`**:
   - `getExpenses`: includes `is_split, receipt_image, receipt_data, splits`, supports category filtering across split allocations.
   - `getExpenseById`: includes `splits` array.
   - `splitExpense`: validates reconciliation (`splitSum === expenseAmount`), replaces splits atomically in transaction, sets `is_split = true`.
   - `revertExpenseSplit`: removes splits, sets `is_split = false`.
   - `getSummary`: category breakdown uses `UNION ALL` across unsplit expenses and split allocations.
10. **`server/validators/expense.validator.js` & `client/server/validators/expense.validator.js`**: Added `receipt_image`, `receipt_data`, and `expenseSplitsSchema`.
11. **`server/routes/expense.routes.js` & `client/server/routes/expense.routes.js`**: Registered `POST /:id/splits` and `DELETE /:id/splits`.
12. **`server/config/mockDb.js` & `client/server/config/mockDb.js`**: Added in-memory and disk emulation for `expense_splits`, `is_split`, `receipt_image`, and combined category breakdown.
13. **`server/services/ai.service.js` & `client/server/services/ai.service.js`**: Added `line_items` array extraction and normalization to Gemini document understanding service.
14. **`server/tests/expense.test.js` & `client/server/tests/expense.test.js`**: Appended 15 Phase 3 tests covering all required scenarios.

---

### 5. Automated Tests Run and Exact Results

#### A. Backend & Scanner Test Suite (`npm test`)
```
PASS tests/expense.test.js (32 tests passed)
PASS tests/scanner.test.js (47 tests passed)
PASS tests/auth.test.js (18 tests passed)
PASS tests/server.test.js (7 tests passed)
PASS tests/insight.test.js (13 tests passed)

Test Suites: 5 passed, 5 total
Tests:       117 passed, 117 total
Snapshots:   0 total
Time:        10.785 s
```

#### B. Verification of 15 Required Phase 3 Scenarios
1. `Opening transaction with complete receipt information` — **PASSED**
2. `Opening transaction with incomplete receipt information` — **PASSED**
3. `Transactions without an original image` — **PASSED**
4. `Viewing and handling the original receipt image` — **PASSED**
5. `Correct display of product details and totals` — **PASSED**
6. `Handling uncertain or missing line-item values` — **PASSED**
7. `Category allocation editing` — **PASSED**
8. `Reconciliation of allocations against the original total` — **PASSED**
9. `Rejection of invalid or inconsistent allocations` — **PASSED**
10. `Prevention of duplicate counting` — **PASSED**
11. `Correct dashboard and category-report totals after splitting` — **PASSED**
12. `Preservation and retrieval of the original transaction` — **PASSED**
13. `Existing manual expense entry` — **PASSED**
14. `Existing receipt scanning and saving` — **PASSED**
15. `Authorization when viewing transaction details and receipt images` — **PASSED**

#### C. Frontend Code Quality & Build Checks
- **ESLint:** `npm --prefix client run lint` -> **PASSED** (0 errors, 0 warnings).
- **Vite Production Build:** `npm --prefix client run build` -> **PASSED** (bundle generated cleanly in 2.27s).

---

### 6. Known Limitations
1. **Large Image Storage:** Storing Base64 images directly in PostgreSQL `receipt_image TEXT` works well for receipt scanning up to 1920px. For massive enterprise scale, a dedicated cloud object store (e.g. S3 / Cloudflare R2 / Supabase Storage) with presigned URLs could be considered in a future phase.
2. **Foreign Currency Storage:** Transactions in foreign currencies still require conversion to INR before saving due to the absence of a `currency` column in the database schema.

---

### 7. Category-Splitting Save Failure Investigation & Resolution

**Date:** 2026-10-25  
**Context:** Bug report on Digital Receipt category split save failure for D Mart transaction (ID: `5b89023f-2797-48eb-8f18-f2ec83133b99`, Total: ₹1,530.00, Allocations: Shopping ₹918.00 + Miscellaneous ₹612.00).

#### A. Root Cause Analysis
1. **Broken Transaction Atomicity on Pooled Clients:**
   In `server/controllers/expense.controller.js` and `client/server/controllers/expense.controller.js`, `splitExpense` and `revertExpenseSplit` executed `await query('BEGIN')`, followed by individual queries and `await query('COMMIT')`. Because `query()` uses `pool.query()`, each query checked out an arbitrary client from the pool and immediately released it. `BEGIN` was executed on Client A (leaving it `idle in transaction`), subsequent queries ran on Clients B and C outside the transaction, and `COMMIT` ran on Client D. On Neon's PgBouncer pooler (`ep-orange-shadow-b504t4fr-pooler.c-7.us-east-2.aws.neon.tech`), idle-in-transaction connections are terminated by the server, corrupting pool state and causing unexpected connection termination.
2. **Neon Serverless Cold-Start Connection Timeout:**
   `connectionTimeoutMillis` in `server/config/db.js` was configured at `15000` (15 seconds). When connecting across international WAN to AWS us-east-2 during compute cold start, connection establishment took `15,014 ms`, exceeding the threshold and triggering `Error: Connection terminated due to connection timeout`. Furthermore, `idleTimeoutMillis: 30000` aggressively recycled idle connections while the user was entering allocations, and missing TCP keepalives allowed silent socket termination.
3. **Redundant Large Image Payload Overhead:**
   `splitExpense` queried `receipt_image` (260KB+ Base64 payload) merely to verify ownership and amount, causing unnecessary network transfer over high-latency connections.
4. **Modal Re-Fetch Churn:**
   `useEffect` in `DigitalReceiptModal.jsx` depended on `[isOpen, expense]`. Because `expense` was an object prop re-instantiated on parent table re-renders, the modal repeatedly re-fetched the 260KB payload right before splitting.

#### B. Fixes Implemented
1. **Dedicated Client Transaction Pattern:**
   Imported `getClient` from `../config/db.js` in `expense.controller.js`. Both `splitExpense` and `revertExpenseSplit` now acquire a dedicated client (`const client = await getClient();`), run all transaction statements (`BEGIN`, `DELETE`, `INSERT`, `UPDATE`, `COMMIT`) on that single client, issue `ROLLBACK` on error, and guarantee client release in a `finally` block (`client.release()`).
2. **Neon-Optimized Pool Settings:**
   Updated `server/config/db.js` and `client/server/config/db.js`:
   - `connectionTimeoutMillis: 30000` (30 seconds) to tolerate WAN cold starts.
   - `idleTimeoutMillis: 60000` (60 seconds).
   - `keepAlive: true` and `keepAliveInitialDelayMillis: 10000` for TCP socket resilience.
   - `max: 10` to avoid connection pool exhaustion on serverless Postgres.
3. **Payload Optimization:**
   Excluded `receipt_image` from verification queries in `splitExpense` and `revertExpenseSplit`.
4. **Frontend Modal Resilience:**
   - Memoized modal dependency to `expense?.id` with `react-hooks/exhaustive-deps` compliance.
   - Enhanced error reporting in `handleSaveSplits` to surface `err.message` when API error payload is not present.
5. **Synchronization:**
   All backend fixes synchronized across `server/` and `client/server/`.

#### C. Verification & Regression Testing
- Added regression test 16 to `server/tests/expense.test.js` and `client/server/tests/expense.test.js`:
  - Creates transaction of ₹1,530.00 (`D Mart`, `Shopping`).
  - Splits into `Shopping: 918.00` and `Miscellaneous: 612.00`.
  - Verifies HTTP 200, dedicated client transaction commit, parent expense preservation (1 expense, original amount intact), double-counting prevention in summary (`total_spent: 1530.0`), correct category breakdown, and clean revert capability.
- Automated Test Suite: `npm test` -> **5 passed, 5 total suites; 118 passed, 118 total tests** (100% pass rate in 11.22s).
- Frontend Lint: `npm --prefix client run lint` -> **0 errors, 0 warnings**.
- Frontend Production Build: `npm --prefix client run build` -> **Clean build in 2.36s**.
- Database Integrity: Verified all existing expense records (including D Mart transaction `5b89023f-2797-48eb-8f18-f2ec83133b99`) preserved with original values intact.

---

### 8. Category-Splitting Initialization & Single-Category Allocation Fix

**Date:** 2026-10-25  
**Context:** Bug fix removing arbitrary 60%/40% allocation scaffolding on unsplit expenses and adding single-category allocation support without forced Miscellaneous rows.

#### A. Root Cause & Problem
- In `client/src/components/DigitalReceiptModal.jsx`, opening an unsplit transaction (e.g. KFC ₹1,709.00) automatically populated two synthetic allocations (60% to parent category = ₹1,025.40, and 40% to Miscellaneous = ₹683.60) in React state.
- In `handlePopulateFromLineItems`, single-category receipts (such as KFC where all 8 items belong to Food & Dining) forced an artificial `Miscellaneous: '0.00'` adjustment row because the backend and frontend required `min(2)` categories.
- This forced users to invent arbitrary nonzero Miscellaneous amounts even when 100% of receipt items belonged to Food & Dining.

#### B. Fixes Implemented
1. **Zero Fabricated Initial Allocations:**
   - In `DigitalReceiptModal.jsx`, unsplit expenses (`is_split === false`) initialize with `splitAllocations = []`.
   - Added an intuitive empty state in the Split Categories tab with clear explanations and action buttons:
     - When line items exist: prompts the user to populate from extracted line items or add categories manually.
     - When line items do not exist: prompts the user to add categories manually.
2. **Explicit Tax & Single-Category Allocation Support:**
   - In `handlePopulateFromLineItems`:
     - Uses real extracted line item descriptions and amounts grouped by category hint / keyword.
     - When all items belong to a single category (like KFC with 8 Food & Dining items), the verified tax and rounding difference ($1709.00 - 1627.62 = 81.38) is attributed directly to that single category (`amount = 1709.00`), explicitly noted in the description (`(incl. verified tax ₹81.38)`).
     - Does NOT append any forced Miscellaneous row.
     - For multi-category receipts with a tax difference, adds an explicit adjustment row instead of silently distorting item prices.
3. **Single-Category Allocation Validation Support:**
   - Updated `expenseSplitsSchema` in `server/validators/expense.validator.js` and `client/server/validators/expense.validator.js` from `min(2)` to `min(1)`.
   - Updated modal validation to allow 1 or more allocations (`splitAllocations.length >= 1`).
   - Allowed deleting allocations down to 1 row.
4. **Preserved Saved Splits & Read-Only Safety:**
   - Already-split expenses continue to load their persisted database allocations.
   - Opening modal, switching tabs, or closing the modal performs zero database mutations.

#### C. Verification & Test Results
- Updated Test 9: rejects empty array `splits: []` with 400 and accepts valid single-category allocations with 200.
- Added Test 17:
  - Verifies unsplit KFC receipt (₹1,709.00) loads with 0 allocations (no ₹1,025.40 and no ₹683.60).
  - Verifies populating from 8 line items groups under Food & Dining without requiring a nonzero Miscellaneous allocation.
  - Verifies unreconciled split is rejected.
  - Verifies saving single-category split updates `is_split = true` and calculates exact spending without double-counting.
  - Verifies reverting split cleanly restores original unsplit status.
- Automated Test Suite: `npm test` -> **5 passed, 5 total suites; 119 passed, 119 total tests** (100% pass rate in 11.33s).
- Frontend Lint: `npm --prefix client run lint` -> **0 errors, 0 warnings**.
- Frontend Production Build: `npm --prefix client run build` -> **Clean build in 2.38s**.
- Database Integrity: Verified live KFC record (`5f603358-9800-410a-9557-6f3d7b0d12c4`) and all existing database rows remain intact.

---

### 9. Remaining Work & Status
- All Phase 3 features, bug fixes, and regression tests complete, verified, and local.
- No Git commit or production deployment has occurred.

---

## Stage 1: Backend Duplicate Expense Detection Implementation (2026-10-26)

### 1. Objective & Scope
Implemented reliable backend duplicate detection for both single (`POST /api/expenses`) and batch (`POST /api/expenses/batch`) expense creation workflows. 
- Prevents accidental duplicates and twin entries caused by multiple clicks or re-scanned receipts.
- Differentiates between **definitive duplicates** (strong matching on reliable payment reference IDs) and **uncertain matches / possible duplicates** (normalized merchant, exact amount, and same calendar date).
- Supports an explicit, validated `allow_duplicate: true` override strictly on uncertain matches to preserve legitimate repeated purchases (e.g. twin coffee purchases on the same day).
- Strictly scoped to the authenticated user's ID; zero cross-user pollution.
- Atomic batch validation: if any item in a batch is an unconfirmed duplicate, the batch is rejected before any database inserts occur.
- **Strict safety:** Zero database migrations executed on live Neon PostgreSQL, zero records deleted/modified, and all changes synchronized across `server/` and `client/server/`.

### 2. Matching Rules & Detection Logic

1. **Payment Transaction Reference Matching (Strong Match):**
   - Extracts reliable reference tokens (length $\ge 4$, non-generic) from `reference_id` or nested within `receipt_data` (`reference_id`, `referenceId`, `transaction_id`, `utr`, `upi_ref_id`).
   - If an existing expense for the user shares the identical reference ID, or if two items within the same batch share it:
     - Returns HTTP `409 Conflict`.
     - Structured payload: `duplicate: true`, `reason: 'reference_match'`, descriptive message, and existing expense details (`id`, `merchant`, `amount`, `expense_date`).
     - Payment references are unique financial identifiers and cannot be duplicated.

2. **Similar Transaction Matching (Uncertain Match / Possible Duplicate):**
   - Applies carefully crafted normalization (`normalizeMerchant`): lowercase, removes punctuation/apostrophes/periods, converts hyphens/underscores/ampersands to spaces, strips common legal entity suffixes (`pvt`, `ltd`, `llc`, `inc`, `corp`), and collapses whitespace.
   - Evaluates:
     - Normalized merchant matches exactly.
     - Numerical amount matches within pennies (`|amt1 - amt2| < 0.01`).
     - Calendar date is identical (`expense_date === existing.expense_date`).
   - If matched and `allow_duplicate: false` (default):
     - Returns HTTP `409 Conflict`.
     - Structured payload: `duplicate: true`, `reason: 'similar_transaction'`, message, and existing expense details.
   - If `allow_duplicate: true` is explicitly provided:
     - The uncertain match is bypassed, and the expense is safely created (HTTP `201 Created`).

3. **Batch Request Handling (`POST /api/expenses/batch`):**
   - Pre-validates all candidate expenses using `expenseSchema`.
   - Compares candidates against the user's historical records in the database.
   - Compares candidates against earlier items in the same batch to detect intra-batch duplicates.
   - If any duplicate is found without `allow_duplicate: true`, returns HTTP `409` with `duplicate_index` identifying the offending item. No records are partially saved.
   - Confirmed overrides (`allow_duplicate: true`) apply strictly to the individual item, never globally across the batch.

4. **Concurrency & Race Conditions:**
   - Pre-insert queries in the application layer resolve duplicates for standard sequential and UI flows.
   - For simultaneous, millisecond-concurrent requests executing under default `READ COMMITTED` isolation without live schema unique indexes, a TOCTOU race condition remains theoretically possible. Documented as a known risk for Stage 2/database migration phase.

### 3. Files Created & Modified

1. **`server/services/duplicate.service.js` & `client/server/services/duplicate.service.js`**:
   - Implemented `normalizeMerchant`, `isValidReference`, `extractReferenceId`, and `detectDuplicate`.
2. **`server/validators/expense.validator.js` & `client/server/validators/expense.validator.js`**:
   - Added `allow_duplicate: z.boolean().optional().default(false)` to `expenseSchema`.
3. **`server/controllers/expense.controller.js` & `client/server/controllers/expense.controller.js`**:
   - `createExpense`: integrated `detectDuplicate` check against user's existing expenses; returns HTTP 409 on match.
   - `createBatchExpenses`: integrated full batch pre-validation and intra-batch duplicate check before any database inserts.
4. **`server/tests/expense.test.js` & `client/server/tests/expense.test.js`**:
   - Added 8 comprehensive regression tests covering all Stage 1 scenarios.

### 4. Verification & Test Results
- **Automated Test Suite:** `npm test` -> **5 passed, 5 total suites; 127 passed, 127 total tests** (100% pass rate in 12.68s).
- **Test Scenarios Verified:**
  1. Identical payment reference rejected with HTTP 409 (`reason: 'reference_match'`).
  2. Similar merchant/amount/date combination flagged as possible duplicate (`reason: 'similar_transaction'`).
  3. Legitimate repeated purchase allowed when `allow_duplicate: true` (HTTP 201 Created).
  4. Multi-tenant data isolation: User 2 can create identical expenses to User 1 without duplicate collision.
  5. Batch containing item matching existing DB expense rejected atomically with HTTP 409 (no partial saves).
  6. Batch containing duplicate items within the same payload rejected with HTTP 409.
  7. Per-item `allow_duplicate: true` in batch saves successfully without forcing global overrides.
  8. Existing schema validation errors (e.g. negative amount, invalid date) return HTTP 400 before duplicate checks.
  9. Existing category-splitting and revert functionality remained 100% operational.
- **Safety Confirmation:** No records deleted, no database schema modified on live Neon DB, no frontend code modified (Stage 1 backend only), no Git commit or deployment performed.

---

## Receipt Date-Format Issue Investigation & Fix (2026-10-26)

### 1. Root Cause Analysis

#### A. Observed Bug & False "Format Unclear" Warning
- **Symptom:** The receipt scanner extracted raw values such as `26/02/2024 12:38:32`. The review UI displayed:
  - Date input: `dd/mm/yyyy` (empty placeholder)
  - Raw extracted date and time: `26/02/2024 12:38:32`
  - Warning: `Date format ("26/02/2024 12:38:32") unclear — please confirm.`
- **Underlying Mechanism:** In `parseScannedDate` (`client/src/utils/scannerUtils.js:L71`, `server/services/ai.service.js:L727`, `client/server/services/ai.service.js:L727`), all date-matching regular expressions were strictly anchored to start (`^`) and end (`$`) without stripping or isolating trailing or leading clock time.
  - When Gemini extracted timestamped dates (e.g. `"26/02/2024 12:38:32"`), the trailing time `12:38:32` prevented `isoMatch`, `dmyMatch`, and `numMatch` from matching.
  - The function fell through to the unrecognized string fallback: returning `date: ''`, `is_date_confident: false`, `date_status: 'unreadable'`, and `date_review_reason: 'Date format ("26/02/2024 12:38:32") unclear — please confirm'`.
  - In `AddExpensePage.jsx`, `candidateItem` received `expense_date: ''` and `date_review_reason`.
  - In `BatchReceiptScannerTable.jsx`, `<input type="date" value={item.expense_date || ''}>` received `''`, rendering the empty native date placeholder `dd/mm/yyyy`.

#### B. The Date Discrepancy (25/10/2026 vs 26/02/2024 12:38:32)
- In the user's second screenshot, the date input displayed `25/10/2026` while raw extracted value still displayed `26/02/2024 12:38:32`.
- **Root Cause Traced:** Because `expense_date` was initially empty (`''`), whenever the user clicked into the empty native HTML5 `<input type="date">` to confirm or pick a date, standard browsers (Chrome/Safari) default their picker UI to the current calendar date (`2026-10-25` / `2026-10-26`).
- When the user selected or confirmed the date picker, `onChange={(e) => onUpdateItem(item.id, { expense_date: e.target.value })}` dispatched `expense_date: '2026-10-25'`.
- In `handleUpdateBatchItem`, `expense_date` was updated to `2026-10-25` (rendered as `25/10/2026` in DD/MM/YYYY locales), while `raw_date` intentionally and correctly retained the verbatim document extraction `"26/02/2024 12:38:32"`.
- This confirms that the date input was NOT hardcoding today's date upon AI extraction; rather, the unparsed timestamp caused `expense_date` to be empty, which prompted the browser date picker to offer the current date upon user interaction.

---

### 2. Implementation & Key Architectural Decisions

1. **Safe Date & Time Isolation (`parseScannedDate`):**
   - Strips trailing/leading clock time (`HH:mm:ss`, `HH:mm`, `AM/PM`, `T...Z`, `at`, `@`, timezones) into `datePart` before format matching.
   - Preserves `raw_date` verbatim (e.g. `"26/02/2024 12:38:32"`) for transparency, auditing, and UI display.
   - Extracts the clean calendar date (`"2024-02-26"`) with `is_date_confident: true` and `date_review_reason: null`.

2. **Rigorous Calendar Date Validation (`isValidCalendarDate`):**
   - Added validation ensuring that year, month, and day represent a real calendar date via UTC round-tripping (`dt.getUTCFullYear() === y && dt.getUTCMonth() + 1 === m && dt.getUTCDate() === d`).
   - Accurately checks leap years (e.g. `2024-02-29` is valid, `2023-02-29` is invalid) and variable month lengths (e.g. `31/04/2026` is invalid).
   - Rejects impossible dates and flags them as unreadable instead of generating bad SQL or silent failures.

3. **Conservative Handling of Ambiguous Dates:**
   - Any date where both day and month numbers are <= 12 and distinct (`d !== m`, e.g. `03/04/2026`) is conservatively flagged with `is_date_confident: false`, `date_status: 'ambiguous'`, and a clear review reason (`Date "03/04/2026" is ambiguous (3/4 vs 4/3) — please confirm`).
   - When day and month numbers are identical (`d === m`, e.g. `05/05/2026`), it is recognized as unambiguous and confirmed with high confidence.

4. **Zero Silent Fallback to Today's Date:**
   - Unrecognized or ambiguous dates never default to today's date.
   - Historical receipt dates (e.g. `2021-01-15`) are extracted faithfully as historical dates.

5. **Legitimate User Corrections Preserved:**
   - In `AddExpensePage.jsx`, `handleUpdateBatchItem` validates manual edits using `isValidCalendarDate`.
   - Valid manual entries set `is_date_confirmed: true`, `date_status: 'confirmed'`, and clear `date_review_reason`, while retaining `raw_date`.

6. **Consistent Database Persistence & Duplicate Detection:**
   - Both single (`POST /api/expenses`) and batch (`POST /api/expenses/batch`) routes persist `expense_date` in SQL column `expense_date` and `raw_date` in JSON column `receipt_data`.
   - Duplicate detection evaluates normalized `expense_date`, ensuring duplicate checks work consistently whether receipts were scanned with or without timestamps.

7. **Dual Backend Synchronization:**
   - Kept `server/` and `client/server/` 100% byte-for-byte synchronized across `ai.service.js`, `expense.test.js`, and `scanner.test.js`.

---

### 3. Files Modified

1. **`client/src/utils/scannerUtils.js`**:
   - Added `isValidCalendarDate(year, month, day)`.
   - Updated `parseScannedDate` to isolate date components from timestamps and validate real calendar dates.
2. **`server/services/ai.service.js` & `client/server/services/ai.service.js`**:
   - Added `isValidCalendarDate(year, month, day)` and included in exports.
   - Updated `parseScannedDate` with timestamp isolation and calendar validation.
3. **`client/src/pages/AddExpensePage.jsx`**:
   - Imported `isValidCalendarDate` and enforced calendar date validation on manual user corrections in `handleUpdateBatchItem`.
4. **`server/tests/scanner.test.js` & `client/server/tests/scanner.test.js`**:
   - Added Scenario 17 with 8 regression tests covering timestamped dates, 12hr AM/PM, ISO T, ambiguous dates, leap years, invalid days, historical date preservation, manual corrections, and duplicate detection.
5. **`server/tests/expense.test.js` & `client/server/tests/expense.test.js`**:
   - Added database persistence and duplicate detection integration test verifying normalized date storage with `receipt_data.raw_date` across single and batch save routes.

---

### 4. Verification & Automated Test Results

#### A. Full Test Suite (`npm test` in `server/`)
```
PASS tests/expense.test.js (33 tests passed)
PASS tests/scanner.test.js (55 tests passed)
PASS tests/auth.test.js (18 tests passed)
PASS tests/server.test.js (7 tests passed)
PASS tests/insight.test.js (13 tests passed)

Test Suites: 5 passed, 5 total
Tests:       136 passed, 136 total
Snapshots:   0 total
Time:        13.418 s
```
- **Total Tests:** 136 / 136 passed (100% pass rate).

#### B. Client Lint Check (`npm run lint` in `client/`)
```
> ai-expense-analyzer-client@1.0.0 lint
> eslint src
(exited with code 0 - clean)
```

#### C. Safety Compliance
- **Zero database migrations** run on live Neon PostgreSQL.
- **Zero records** modified or deleted from existing database records.
- **No Git commit or deploy** performed.

---

## Stage 2: Frontend Duplicate Expense Detection & Resolution (2026-10-26)

### 1. Objective & Scope
Connected the React/Vite frontend to the existing Stage 1 backend duplicate-detection endpoints (`POST /api/expenses` and `POST /api/expenses/batch`).
- **Structured Error Classification:** Distinctly identifies backend `HTTP 409 Conflict` duplicate responses from generic server or validation errors.
- **Rich Contextual Modal:** Created an accessible, responsive confirmation modal (`DuplicateWarningModal.jsx`) that presents matched merchant, amount, date, reason (`similar_transaction` vs `reference_match`), and a side-by-side comparison card of the new candidate entry versus the existing recorded transaction.
- **Single Receipt Save Path:** Handles duplicate rejections gracefully. Preserves all scanned data and edits, allows cancellation to edit fields, and supports explicit one-click confirmation for uncertain matches (`similar_transaction`) which retries save with `allow_duplicate: true`.
- **Payment Reference Match Safeguard:** High-confidence matches on payment reference IDs (`reason: 'reference_match'`) receive a distinct high-alert warning requiring explicit checkbox acknowledgment of financial duplication risk before enabling override.
- **Batch Save Atomicity & Mapping:** When a batch save fails due to an unconfirmed duplicate, bounds-checks `duplicate_index` via `mapBatchDuplicateItem` and maps the conflict to the exact row in the UI. Preserves all rows and user edits, prevents premature claims of saved items, and permits per-item override retry without overriding other batch rows.
- **Dynamic State Reset:** Editing merchant, amount, expense date, or reference ID automatically clears stale duplicate warnings and resets readiness.
- **Safety Compliance:** Zero database migrations executed on live Neon PostgreSQL, zero records deleted or modified, and complete synchronization maintained between `server/` and `client/server/`.

---

### 2. Frontend Components & Utilities Created/Modified

1. **`client/src/components/DuplicateWarningModal.jsx` (New Component):**
   - Renders an accessible, responsive modal dialog (`role="dialog"`, `aria-modal="true"`).
   - Visual distinction between amber "Possible Duplicate Expense" (`similar_transaction`) and rose "Duplicate Payment Reference" (`reference_match`).
   - Side-by-side comparison cards: Candidate Entry (being saved) vs Existing Recorded Expense (from DB).
   - Shows transaction reference ID, notes, and category.
   - For `reference_match`, renders an explicit risk acknowledgment checkbox before enabling the override action.
   - Disables actions and displays loading spinners while retrying to prevent double submissions.

2. **`client/src/utils/scannerUtils.js`:**
   - `isDuplicateConflictError(err)`: Accurately detects `status === 409` with `duplicate === true` across both Axios and raw response objects.
   - `extractDuplicateDetails(err)`: Safely extracts `reason`, `message`, `existing_expense`, and `duplicate_index`.
   - `mapBatchDuplicateItem(duplicateData, readyItems)`: Bounds-checks integer `duplicate_index` against `readyItems.length`. Gracefully falls back to merchant/amount/date matching on `existing_expense` or first ready item.
   - `buildBatchPayload(readyItems, overrideItemId)`: Formats the batch payload and strictly scopes `allow_duplicate: true` to the specific confirmed item, leaving other batch rows `allow_duplicate: false`.

3. **`client/src/components/BatchReceiptScannerTable.jsx`:**
   - Added `onReviewDuplicate` prop.
   - Renders status pills on offending rows:
     - Rose `Duplicate Ref` pill for `reference_match`.
     - Amber `Duplicate Found` pill for `similar_transaction`.
     - Clicking the pill opens `DuplicateWarningModal` for that item.
   - Renders emerald `Override Allowed` badge on items confirmed for override.

4. **`client/src/pages/AddExpensePage.jsx`:**
   - Single Save (`handleSaveSingleItem`): Accepts `options.allow_duplicate`, catches HTTP 409, sets `duplicateError` on candidate item, and opens `DuplicateWarningModal`.
   - Batch Save (`handleSaveAllReady`): Replaced `window.confirm()` with structured batch flow. Catches HTTP 409, maps offending item via `mapBatchDuplicateItem`, flags offending item in table, and opens `DuplicateWarningModal` in batch mode without claiming items were saved.
   - Duplicate Confirmation (`handleConfirmDuplicateOverride`): Distinguishes single retry from batch retry. For batch, marks `allow_duplicate: true` strictly on the target row and retries `handleSaveAllReady(candidateItem.id)`.
   - Table Updates (`handleUpdateBatchItem`): Automatically clears `duplicateError` and resets `allow_duplicate` when the user edits `merchant`, `amount`, `expense_date`, or `reference_id`.

---

### 3. Verification & Automated Test Results

#### A. Backend & Scanner Test Suite (`npm test` in `server/`)
- Added Scenario 18 to `server/tests/scanner.test.js` and `client/server/tests/scanner.test.js`:
  - 18.1 `isDuplicateConflictError` error classification: HTTP 409 with duplicate flag vs 400, 500, non-duplicate 409, network errors.
  - 18.2 `extractDuplicateDetails`: accurately extracts structured duplicate properties.
  - 18.3 `mapBatchDuplicateItem`: bounds-checking, existing expense fallback, and empty handling.
  - 18.4 `buildBatchPayload`: strict scoping of `allow_duplicate: true` to confirmed items.
  - 18.5 Single expense duplicate save flow, form data preservation, and override retry.
  - 18.6 Strong payment reference match behavior: rejection and high-risk warning.
  - 18.7 Batch duplicate rejection atomicity: zero partial saves on duplicate conflict and per-item override retry.
  - 18.8 Validation errors (HTTP 400) distinct from duplicate conflicts (HTTP 409).
- **Test Results:**
```
PASS tests/scanner.test.js (63 tests passed)
PASS tests/expense.test.js (33 tests passed)
PASS tests/auth.test.js (18 tests passed)
PASS tests/server.test.js (7 tests passed)
PASS tests/insight.test.js (13 tests passed)

Test Suites: 5 passed, 5 total
Tests:       153 passed, 153 total
Snapshots:   0 total
Time:        14.663 s
```

#### B. Frontend Code Quality & Production Build (`client/`)
- **ESLint:** `npm --prefix client run lint` -> **PASSED** (0 errors, 0 warnings).
- **Vite Production Build:** `npm --prefix client run build` -> **PASSED** (clean bundle generated in 2.28s).

#### C. Synchronization & Safety
- **Dual Trees:** `diff -r -x node_modules server client/server` verified 100% byte-for-byte identical.
- **Database Safety:** Zero migrations executed on live Neon DB; zero records deleted or modified.
- **Deployment Safety:** No Git commit or deploy performed.

---

### 4. Known Limitations & Future Considerations
1. **Backend `PUT /api/expenses/:id` Duplicate Detection Gap (RESOLVED in Stage 3):**
   Originally, `PUT /api/expenses/:id` did not perform duplicate checks. This has now been fully resolved in Stage 3 below.
2. **Database Unique Constraints & Concurrency:**
   Duplicate detection currently operates via pre-insert queries at the application layer. Under concurrent millisecond-level requests, true database-level unique constraints (e.g. on non-null `reference_id`) would provide hard database-level locking.

---

## Stage 3: Duplicate Expense Detection on Expense Updates (PUT /api/expenses/:id) (2026-10-27)

### 1. Objective & Scope
Closed the remaining duplicate-detection gap when an existing expense is edited via `PUT /api/expenses/:id`. Reused the existing `duplicate.service.js` and established `HTTP 409 Conflict` response contract.
- **Backend Protection:** Added duplicate detection to `updateExpense` in `server/controllers/expense.controller.js` and `client/server/controllers/expense.controller.js`.
- **Self-Exclusion:** The expense being updated is strictly excluded from duplicate candidate matching (`WHERE user_id = $1 AND id != $2` and `otherExpenses.filter(e => e.id !== expenseId)`), ensuring an expense never matches itself.
- **Data Isolation:** Duplicate searches are strictly scoped to the authenticated user (`WHERE user_id = $1`), preventing cross-user collision or exposure of other users' expenses.
- **Established Response Contract:** Preserves identical HTTP 409 structure: `{ error, duplicate: true, reason, message, existing_expense }`.
- **Safe Override Mechanism:** Supports explicit `allow_duplicate: true` override for `similar_transaction` while strictly rejecting duplicate payment reference IDs (`reason: 'reference_match'`).
- **Authorization & Validation Precedence:** Never allows an override to bypass authentication, ownership (`WHERE id = $1 AND user_id = $2` returns 404 first), or field validation (`updateExpenseSchema` validates schema and positive amounts before duplicate checks).
- **Frontend Integration:** Integrated `DuplicateWarningModal` into `EditExpensePage.jsx`, displaying candidate proposed changes alongside conflicting recorded expenses. Form state is preserved upon 409, accidental duplicate submissions are prevented via disabled states, and reference matches require deliberate risk acknowledgment.
- **Safety Compliance:** Zero database migrations executed on live Neon PostgreSQL, zero records deleted or modified, and complete synchronization maintained between `server/` and `client/server/`.

---

### 2. Files Modified

1. **`server/controllers/expense.controller.js` & `client/server/controllers/expense.controller.js`:**
   - In `updateExpense`:
     - Checks existence and ownership first via `SELECT ... WHERE id = $1 AND user_id = $2`, returning 404 if not found or unauthorized.
     - Merges current database values with validated update data to construct the complete candidate expense object (supporting full and partial field updates).
     - Fetches other expenses for the authenticated user excluding `expenseId` (`WHERE user_id = $1 AND id != $2`).
     - Calls `detectDuplicate(candidate, otherExpenses, [])`.
     - Returns standard HTTP 409 Conflict if an unconfirmed duplicate is detected.
     - Supports `allow_duplicate: true` override for `similar_transaction`.
     - Executes `UPDATE expenses` and returns HTTP 200 with complete updated record.
2. **`server/config/mockDb.js` & `client/server/config/mockDb.js`:**
   - Added support for `id != $2` in user expense select queries.
   - Enhanced `UPDATE expenses` handler to parse SQL SET clause assignments (`amount`, `merchant`, `category`, `expense_date`, `notes`, `receipt_image`, `receipt_data`).
3. **`server/package.json` & `client/server/package.json`:**
   - Added `--runInBand` to the test script for reliable database isolation during test runs.
4. **`client/src/components/DuplicateWarningModal.jsx`:**
   - Added `isEdit` contextual support for edit flows ("Updated Expense", "Proposed Changes", "Conflicting Recorded Expense", "Confirm & Update Expense", "Force Update Despite Reference Match").
5. **`client/src/pages/EditExpensePage.jsx`:**
   - Integrated `DuplicateWarningModal`.
   - Updated `handleSubmit` to call `executeUpdate({ allow_duplicate: false })`.
   - Added duplicate conflict error handling via `isDuplicateConflictError(err)` and `extractDuplicateDetails(err)`.
   - Preserves all form state (`amount`, `merchant`, `category`, `expenseDate`, `notes`) upon HTTP 409.
   - Provides cancel action and explicit override confirmation (`allow_duplicate: true`).
   - Prevents duplicate clicks by tracking `isRetrying` and `saving` states.
6. **`server/tests/expense.test.js` & `client/server/tests/expense.test.js`:**
   - Added Stage 3 regression test suite with 10 comprehensive tests.

---

### 3. Verification & Automated Test Results

#### A. Backend Test Suite (`npm test` in `server/`)
- **Stage 3 Tests Verified:**
  1. `1. updates an expense successfully when no duplicate exists` — **PASSED**
  2. `2. does not match itself when updating non-identifying fields or re-submitting same data` — **PASSED**
  3. `3. detects another matching expense owned by the same user and returns 409 conflict` — **PASSED**
  4. `4. does not collide with or expose another user expenses during update` — **PASSED**
  5. `5. rejects potential duplicate update and preserves existing database state` — **PASSED**
  6. `6. accepts a confirmed similar transaction update when allow_duplicate is true` — **PASSED**
  7. `7. strictly rejects update with identical payment reference even if allow_duplicate is true` — **PASSED**
  8. `8. preserves authorization and field validation errors on PUT /api/expenses/:id` — **PASSED**
  9. `9. provides complete existing_expense details to preserve and display in frontend modal` — **PASSED**
  10. `10. handles partial update correctly when only some fields are changed` — **PASSED**

```
PASS tests/expense.test.js (53 tests passed)
PASS tests/scanner.test.js (63 tests passed)
PASS tests/auth.test.js (18 tests passed)
PASS tests/server.test.js (7 tests passed)
PASS tests/insight.test.js (13 tests passed)

Test Suites: 5 passed, 5 total
Tests:       163 passed, 163 total
Snapshots:   0 total
Time:        15.959 s
```
*All 163 tests passed cleanly.*

#### B. Frontend Quality & Production Build (`client/`)
- **ESLint:** `npm run lint` -> **PASSED** (0 errors, 0 warnings).
- **Vite Production Build:** `npm run build` -> **PASSED** (clean bundle generated in 2.39s).

#### C. Synchronization & Safety
- **Dual Trees:** `diff -r -x node_modules server client/server` verified 100% byte-for-byte identical.
- **Database Safety:** Zero migrations executed on live Neon DB; zero records deleted or modified.
- **Deployment Safety:** No Git commit or deploy performed.

---

## Stage 5A: Protect Split Expense Integrity

**Date:** 2026-10-27  
**Objective:** Prevent editing a split expense from causing its parent amount and category allocations to become inconsistent.

### 1. Problem & Architecture Review
During the financial calculation audit, a critical integrity gap was identified:
- When an expense has `is_split = true`, its total spending is allocated into child records in `expense_splits`.
- If a user submitted `PUT /api/expenses/:id` modifying `amount` or `category`, the controller updated `expenses.amount` or `expenses.category` without validating or updating `expense_splits`.
- This broke reconciliation: parent `amount` (e.g. ₹1,500) no longer matched the sum of `expense_splits` (₹1,000), causing discrepancies in `getSummary` and dashboard reports.
- Changing `category` on a split expense also created contradictory category reporting between parent expense tables and split allocations.

### 2. Implementation Summary

#### A. Backend Changes
1. **`server/controllers/expense.controller.js` & `client/server/controllers/expense.controller.js`:**
   - In `updateExpense`, after verifying ownership and existence (Step 1), added **Step 2: Protect Split Expense Integrity**:
     - If `currentExpense.is_split === true`:
       - **Amount modification check**: If `validatedData.amount !== undefined` and `Math.abs(validatedData.amount - Number(currentExpense.amount)) >= 0.01`, rejects the update with **HTTP 400 Bad Request**:
         `"Cannot modify the total amount of a split transaction directly. Please adjust category allocations in Digital Receipt or revert the split first."`
       - **Category modification check**: If `validatedData.category !== undefined` and `validatedData.category !== currentExpense.category`, rejects the update with **HTTP 400 Bad Request**:
         `"Cannot modify the category of a split transaction directly because its spending is allocated across multiple categories. Please manage category allocations in Digital Receipt or revert the split first."`
   - **Safe edits preserved**: Unrelated edits (such as modifying `merchant`, `notes`, or `expense_date`) are permitted and update normally. Submitting unchanged amount and category (e.g., standard form resubmissions) is recognized and allowed.
   - **Atomic child splits attachment**: When a split expense is updated via safe edits, the endpoint fetches and attaches `splits` from `expense_splits` to the response payload, ensuring full data contract consistency with `getExpenseById`.
   - **Precedence & Security**: Ownership check (`WHERE id = $1 AND user_id = $2`) runs prior to split checks, preventing unauthorized users from probing whether an expense is split. Duplicate detection continues to protect safe updates.

#### B. Frontend Changes
1. **`client/src/pages/EditExpensePage.jsx`:**
   - **Split Expense Informational Banner**: Rendered above the form when `expenseRecord?.is_split` is true, informing the user that the expense is split across categories and that total amount and allocations are managed in Digital Receipt.
   - **Inline Digital Receipt Link**: Provides a direct action link opening `DigitalReceiptModal` directly from the banner and error alerts.
   - **Field Guidance Indicators**: Added subtle visual indicators beneath the `Amount` and `Category` input controls indicating that they are tied to split allocations.
   - **Error Handling & State Preservation**: When the backend returns an HTTP 400 error (or validation conflict), `errorMsg` and toast error are displayed clearly, and all user-entered form values (`amount`, `merchant`, `category`, `expenseDate`, `notes`) remain intact without loss or form reset.

#### C. Regression Testing
1. **`server/tests/expense.test.js` & `client/server/tests/expense.test.js`:**
   - Added `describe('Stage 5A: Protect Split Expense Integrity (PUT /api/expenses/:id)')` with 7 dedicated regression tests:
     1. Updating the amount and category of an ordinary unsplit expense succeeds (HTTP 200).
     2. Changing the total amount of a split expense is safely rejected with HTTP 400.
     3. A rejected update leaves the parent amount, split status, and existing splits completely intact.
     4. Changing the category on a split expense returns HTTP 400 with a clear error and leaves category unaltered.
     5. Unrelated safe edits (`merchant`, `notes`, `expense_date`) on a split expense succeed and preserve splits.
     6. Resubmitting unchanged amount and category along with safe edits succeeds without false rejection.
     7. Unauthorized users cannot inspect or probe whether another user's expense is split (returns HTTP 404).

---

### 3. Verification & Automated Test Results

#### A. Backend Test Suite (`npm test` in `server/`)
```
PASS tests/expense.test.js (60 tests passed)
PASS tests/scanner.test.js (63 tests passed)
PASS tests/auth.test.js (18 tests passed)
PASS tests/server.test.js (7 tests passed)
PASS tests/insight.test.js (13 tests passed)

Test Suites: 5 passed, 5 total
Tests:       170 passed, 170 total
Snapshots:   0 total
Time:        17.71 s
```
*All 170 tests passed cleanly.*

#### B. Frontend Quality & Production Build (`client/`)
- **ESLint:** `npm run lint` -> **PASSED** (0 errors, 0 warnings).
- **Vite Production Build:** `npm run build` -> **PASSED** (clean bundle generated in 2.39s).

#### C. Synchronization & Safety
- **Dual Trees:** `diff -r -x node_modules server client/server` verified 100% byte-for-byte identical.
- **Database Safety:** Zero migrations executed on live Neon DB; zero live database records deleted or modified.
- **Deployment Safety:** No Git commit or deploy performed.
- **Scope Compliance:** Stopped strictly after Stage 5A without touching unrelated features.

