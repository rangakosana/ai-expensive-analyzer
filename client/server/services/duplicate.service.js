/**
 * Duplicate Detection Service
 * 
 * Provides robust identification of potential and definitive duplicate expenses:
 * 1. Strong Matching: Reliable, non-empty payment transaction references (UTR, UPI Ref, Invoice #).
 * 2. Uncertain Matching: Normalized merchant, identical amount, and identical date.
 * 3. Safe override: Supports explicit allow_duplicate for uncertain matches (legitimate repeated purchases).
 */

/**
 * Normalizes merchant names to catch harmless formatting differences:
 * - lowercase
 * - remove apostrophes, backticks, periods
 * - replace hyphens, underscores, ampersands with space
 * - strip common legal suffixes (pvt, ltd, llc, inc, corp, corporation, limited, private)
 * - collapse multiple whitespaces
 */
export const normalizeMerchant = (raw) => {
  if (!raw || typeof raw !== 'string') return '';
  return raw
    .toLowerCase()
    .replace(/['’`.]/g, '')
    .replace(/[-_&]/g, ' ')
    .replace(/\b(pvt|ltd|llc|inc|corp|corporation|limited|private)\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
};

/**
 * Validates whether a candidate reference string is reliable:
 * Must be non-empty, length >= 4, and not generic placeholder tokens (e.g. 'N/A', 'null').
 */
export const isValidReference = (ref) => {
  if (!ref || typeof ref !== 'string') return false;
  const trimmed = ref.trim();
  if (trimmed.length < 4) return false;
  const lower = trimmed.toLowerCase();
  const genericPlaceholders = [
    'null',
    'undefined',
    'none',
    'n/a',
    'na',
    'nil',
    'unknown',
    '0000',
    'false',
    'true',
    'test',
  ];
  return !genericPlaceholders.includes(lower);
};

/**
 * Safely extracts a reliable payment transaction reference from an expense object.
 * Checks both top-level reference_id and nested receipt_data properties.
 */
export const extractReferenceId = (expense) => {
  if (!expense || typeof expense !== 'object') return null;

  // 1. Check top-level reference_id
  if (isValidReference(expense.reference_id)) {
    return expense.reference_id.trim();
  }

  // 2. Check inside receipt_data
  let rd = expense.receipt_data;
  if (typeof rd === 'string') {
    try {
      rd = JSON.parse(rd);
    } catch {
      rd = null;
    }
  }

  if (rd && typeof rd === 'object') {
    const candidate =
      rd.reference_id ||
      rd.referenceId ||
      rd.transaction_id ||
      rd.utr ||
      rd.upi_ref_id;
    if (isValidReference(candidate)) {
      return candidate.trim();
    }
  }

  return null;
};

/**
 * Detects whether a candidate expense is a duplicate against existing user expenses or within a batch.
 *
 * @param {Object} candidate - The expense being created.
 * @param {Array} existingExpenses - Already saved expenses for the authenticated user.
 * @param {Array} [existingBatchCandidates=[]] - Prior expenses in the current batch request.
 * @returns {Object|null} - Null if safe to save; structured duplicate details if flagged.
 */
export const detectDuplicate = (
  candidate,
  existingExpenses = [],
  existingBatchCandidates = []
) => {
  if (!candidate || typeof candidate !== 'object') return null;

  const candidateAmount = parseFloat(candidate.amount);
  if (isNaN(candidateAmount) || candidateAmount <= 0) return null;

  const candidateRef = extractReferenceId(candidate);
  const candidateNormMerchant = normalizeMerchant(candidate.merchant);
  const candidateDate = candidate.expense_date;

  // -------------------------------------------------------------
  // 1. Strong Matching: Payment Transaction Reference
  // -------------------------------------------------------------
  if (candidateRef) {
    const cleanCandRef = candidateRef.toLowerCase();

    // A. Check against existing database expenses for this user
    const dbRefMatch = existingExpenses.find((exp) => {
      const expRef = extractReferenceId(exp);
      return expRef && expRef.toLowerCase() === cleanCandRef;
    });

    if (dbRefMatch) {
      return {
        isDuplicate: true,
        reason: 'reference_match',
        message: `Identical transaction reference (${candidateRef}) already exists on an expense recorded on ${dbRefMatch.expense_date}.`,
        existing_expense: {
          id: dbRefMatch.id,
          merchant: dbRefMatch.merchant,
          amount: Number(dbRefMatch.amount),
          expense_date: dbRefMatch.expense_date,
        },
      };
    }

    // B. Check within the current batch candidates
    const batchRefMatch = existingBatchCandidates.find((other) => {
      if (other === candidate) return false;
      const otherRef = extractReferenceId(other);
      return otherRef && otherRef.toLowerCase() === cleanCandRef;
    });

    if (batchRefMatch) {
      return {
        isDuplicate: true,
        reason: 'reference_match',
        message: `Identical transaction reference (${candidateRef}) found multiple times within this batch.`,
        existing_expense: {
          id: batchRefMatch.id || null,
          merchant: batchRefMatch.merchant,
          amount: Number(batchRefMatch.amount),
          expense_date: batchRefMatch.expense_date,
        },
      };
    }
  }

  // -------------------------------------------------------------
  // 2. Uncertain Matching: Similar Merchant, Amount & Date
  // If the candidate explicitly specifies allow_duplicate: true,
  // legitimate repeated purchases (e.g. twin coffee purchases) are allowed.
  // -------------------------------------------------------------
  if (candidate.allow_duplicate === true) {
    return null;
  }

  if (candidateNormMerchant && candidateDate) {
    // A. Check against existing database expenses for this user
    for (const exp of existingExpenses) {
      const expAmt = parseFloat(exp.amount);
      if (isNaN(expAmt) || expAmt <= 0) continue;

      const isSameAmount = Math.abs(expAmt - candidateAmount) < 0.01;
      const isSameMerchant = normalizeMerchant(exp.merchant) === candidateNormMerchant;
      const isSameDate = exp.expense_date === candidateDate;

      if (isSameAmount && isSameMerchant && isSameDate) {
        return {
          isDuplicate: true,
          reason: 'similar_transaction',
          message: `Possible duplicate: An expense of ₹${candidateAmount.toFixed(2)} at '${exp.merchant}' on ${candidateDate} already exists.`,
          existing_expense: {
            id: exp.id,
            merchant: exp.merchant,
            amount: Number(exp.amount),
            expense_date: exp.expense_date,
          },
        };
      }
    }

    // B. Check against earlier candidates within the current batch
    for (const other of existingBatchCandidates) {
      if (other === candidate) continue;
      const otherAmt = parseFloat(other.amount);
      if (isNaN(otherAmt) || otherAmt <= 0) continue;

      const isSameAmount = Math.abs(otherAmt - candidateAmount) < 0.01;
      const isSameMerchant = normalizeMerchant(other.merchant) === candidateNormMerchant;
      const isSameDate = other.expense_date === candidateDate;

      if (isSameAmount && isSameMerchant && isSameDate) {
        return {
          isDuplicate: true,
          reason: 'similar_transaction',
          message: `Possible duplicate: Identical ₹${candidateAmount.toFixed(2)} at '${other.merchant}' on ${candidateDate} appears multiple times in this batch.`,
          existing_expense: {
            id: other.id || null,
            merchant: other.merchant,
            amount: Number(other.amount),
            expense_date: other.expense_date,
          },
        };
      }
    }
  }

  return null;
};
