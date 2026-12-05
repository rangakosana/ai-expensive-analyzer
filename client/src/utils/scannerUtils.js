const MONTH_MAP = {
  // English
  jan: '01', january: '01',
  feb: '02', february: '02',
  mar: '03', march: '03',
  apr: '04', april: '04',
  may: '05',
  jun: '06', june: '06',
  jul: '07', july: '07',
  aug: '08', august: '08',
  sep: '09', sept: '09', september: '09',
  oct: '10', october: '10',
  nov: '11', november: '11',
  dec: '12', december: '12',
  // Spanish
  ene: '01', enero: '01',
  febrero: '02',
  marzo: '03',
  abr: '04', abril: '04',
  mayo: '05',
  junio: '06',
  julio: '07',
  agosto: '08',
  septiembre: '09',
  octubre: '10',
  noviembre: '11',
  dic: '12', diciembre: '12',
  // French
  janv: '01', janvier: '01',
  fevr: '02', fevrier: '02', 'févr': '02', 'février': '02',
  mars: '03',
  avril: '04',
  juillet: '07',
  aout: '08', 'août': '08',
  decembre: '12', 'déc': '12', 'décembre': '12',
  // German
  januar: '01',
  februar: '02',
  maerz: '03', 'mär': '03', 'märz': '03',
  okt: '10', oktober: '10',
  dez: '12', dezember: '12',
};

/**
 * Validates that year, month, and day represent an actual valid calendar date.
 * Handles leap years (e.g. Feb 29 in 2024 vs 2023) and variable month lengths (28-31 days).
 */
export const isValidCalendarDate = (year, month, day) => {
  const y = parseInt(year, 10);
  const m = parseInt(month, 10);
  const d = parseInt(day, 10);
  if (isNaN(y) || isNaN(m) || isNaN(d)) return false;
  if (y < 1900 || y > 2100) return false;
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() + 1 === m &&
    dt.getUTCDate() === d
  );
};

/**
 * Robust date parser supporting ISO, DD Mon YYYY, Mon DD YYYY, DD/MM/YYYY, MM/DD/YYYY, etc.
 * Supports date-and-time combinations (e.g. "26/02/2024 12:38:32") by isolating the date part
 * without allowing the time component to trigger false format warnings.
 * Preserves the original raw value verbatim for transparency and debugging.
 * Never silently defaults missing or ambiguous dates to today's date.
 * Explicitly flags ambiguous dates, relative timestamps, and inferred years.
 */
export const parseScannedDate = (rawDate, currentYear = 2026) => {
  if (!rawDate || typeof rawDate !== 'string') {
    return {
      date: '',
      raw_date: '',
      is_date_confident: false,
      date_status: 'unreadable',
      date_review_reason: 'Date unclear or not visible — please confirm',
    };
  }

  const trimmed = rawDate.trim();
  if (!trimmed) {
    return {
      date: '',
      raw_date: '',
      is_date_confident: false,
      date_status: 'unreadable',
      date_review_reason: 'Date unclear or not visible — please confirm',
    };
  }

  // 1. Check for relative time indicators (e.g. "1 min ago", "2 hours ago", "Yesterday", "just now")
  const isRelative = /\b(min|mins|minute|minutes|hour|hours|sec|second|seconds|ago|yesterday|today|just now)\b/i.test(trimmed);
  if (isRelative) {
    return {
      date: '',
      raw_date: trimmed,
      is_date_confident: false,
      date_status: 'relative',
      date_review_reason: `Relative timestamp ("${trimmed}") — please confirm exact transaction date`,
    };
  }

  // 2. Isolate date component by safely stripping any trailing or leading clock time.
  // Preserves original raw_date for transparency and auditability.
  // Handles:
  // - Trailing ISO time: T12:38:32 or T12:38:32.123Z or T12:38:32+05:30
  // - Trailing time with space/comma/at/@: " 12:38:32", " 12:38:32 PM", ", 12:38 PM", " at 12:38", " 14:30:00 IST"
  // - Leading time: "12:38:32 26/02/2024", "12:38 PM, 26/02/2024"
  let datePart = trimmed
    .replace(/T\d{1,2}:\d{2}(?::\d{2})?(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?$/i, '')
    .replace(/(?:[,\s]+(?:at|@)?[,\s]*|\s+)\d{1,2}:\d{2}(?::\d{2})?(?:\.\d+)?(?:\s*[aApP][mM])?(?:\s*(?:[A-Za-z]{2,4}|[+-]\d{2}:?\d{2}))?$/i, '')
    .replace(/^\d{1,2}:\d{2}(?::\d{2})?(?:\.\d+)?(?:\s*[aApP][mM])?(?:[,\s]+(?:at|@)?[,\s]*|\s+)/i, '')
    .trim();

  if (!datePart) datePart = trimmed;

  // 3. Strict ISO: YYYY-MM-DD
  const isoMatch = datePart.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (isoMatch) {
    const y = parseInt(isoMatch[1], 10);
    const m = parseInt(isoMatch[2], 10);
    const d = parseInt(isoMatch[3], 10);
    if (isValidCalendarDate(y, m, d)) {
      return {
        date: datePart,
        raw_date: trimmed,
        is_date_confident: true,
        date_status: 'extracted',
        date_review_reason: null,
      };
    } else {
      return {
        date: '',
        raw_date: trimmed,
        is_date_confident: false,
        date_status: 'unreadable',
        date_review_reason: `Invalid calendar date ("${trimmed}") — please confirm`,
      };
    }
  }

  // 4. ISO with slashes or dots: YYYY/MM/DD or YYYY.MM.DD
  const isoSlashMatch = datePart.match(/^(\d{4})[/.](\d{1,2})[/.](\d{1,2})$/);
  if (isoSlashMatch) {
    const y = parseInt(isoSlashMatch[1], 10);
    const m = parseInt(isoSlashMatch[2], 10);
    const d = parseInt(isoSlashMatch[3], 10);
    if (isValidCalendarDate(y, m, d)) {
      const dayStr = String(d).padStart(2, '0');
      const monthStr = String(m).padStart(2, '0');
      return {
        date: `${y}-${monthStr}-${dayStr}`,
        raw_date: trimmed,
        is_date_confident: true,
        date_status: 'extracted',
        date_review_reason: null,
      };
    } else {
      return {
        date: '',
        raw_date: trimmed,
        is_date_confident: false,
        date_status: 'unreadable',
        date_review_reason: `Invalid calendar date ("${trimmed}") — please confirm`,
      };
    }
  }

  // 5. Day Month Year with word month (e.g. "16 Oct 2026", "16 October 2026", "16-Oct-2026", "16/Oct/2026", "16-October-2026", "16-Oct-26")
  const dmyMatch = datePart.match(/^(\d{1,2})[\s/-]+([a-zA-Z\u00C0-\u017F]+)[\s/-]+(\d{2,4})$/);
  if (dmyMatch) {
    const day = dmyMatch[1].padStart(2, '0');
    const monthKey = dmyMatch[2].toLowerCase();
    let year = dmyMatch[3];
    if (year.length === 2) year = `20${year}`;
    const m = MONTH_MAP[monthKey];
    if (m) {
      if (isValidCalendarDate(year, m, day)) {
        return {
          date: `${year}-${m}-${day}`,
          raw_date: trimmed,
          is_date_confident: true,
          date_status: 'extracted',
          date_review_reason: null,
        };
      } else {
        return {
          date: '',
          raw_date: trimmed,
          is_date_confident: false,
          date_status: 'unreadable',
          date_review_reason: `Invalid calendar date ("${trimmed}") — please confirm`,
        };
      }
    }
  }

  // 6. Month Day Year with word month (e.g. "Oct 16, 2026", "October 16 2026", "Oct-16-2026")
  const mdyMatch = datePart.match(/^([a-zA-Z\u00C0-\u017F]+)[\s/-]+(\d{1,2}),?[\s/-]+(\d{2,4})$/);
  if (mdyMatch) {
    const monthKey = mdyMatch[1].toLowerCase();
    const day = mdyMatch[2].padStart(2, '0');
    let year = mdyMatch[3];
    if (year.length === 2) year = `20${year}`;
    const m = MONTH_MAP[monthKey];
    if (m) {
      if (isValidCalendarDate(year, m, day)) {
        return {
          date: `${year}-${m}-${day}`,
          raw_date: trimmed,
          is_date_confident: true,
          date_status: 'extracted',
          date_review_reason: null,
        };
      } else {
        return {
          date: '',
          raw_date: trimmed,
          is_date_confident: false,
          date_status: 'unreadable',
          date_review_reason: `Invalid calendar date ("${trimmed}") — please confirm`,
        };
      }
    }
  }

  // 7. Day Month without year (e.g. "16 Oct", "16 October", "16-Oct", "16/Oct")
  const dmNoYearMatch = datePart.match(/^(\d{1,2})[\s/-]+([a-zA-Z\u00C0-\u017F]+)$/);
  if (dmNoYearMatch) {
    const day = dmNoYearMatch[1].padStart(2, '0');
    const monthKey = dmNoYearMatch[2].toLowerCase();
    const m = MONTH_MAP[monthKey];
    if (m && isValidCalendarDate(currentYear, m, day)) {
      return {
        date: `${currentYear}-${m}-${day}`,
        raw_date: trimmed,
        is_date_confident: false,
        date_status: 'inferred_year',
        date_review_reason: `Year not visible on document — inferred ${currentYear}, please confirm`,
      };
    }
  }

  // 8. Month Day without year (e.g. "Oct 16", "October 16")
  const mdNoYearMatch = datePart.match(/^([a-zA-Z\u00C0-\u017F]+)[\s/-]+(\d{1,2})$/);
  if (mdNoYearMatch) {
    const monthKey = mdNoYearMatch[1].toLowerCase();
    const day = mdNoYearMatch[2].padStart(2, '0');
    const m = MONTH_MAP[monthKey];
    if (m && isValidCalendarDate(currentYear, m, day)) {
      return {
        date: `${currentYear}-${m}-${day}`,
        raw_date: trimmed,
        is_date_confident: false,
        date_status: 'inferred_year',
        date_review_reason: `Year not visible on document — inferred ${currentYear}, please confirm`,
      };
    }
  }

  // 9. Numeric DD/MM/YYYY, MM/DD/YYYY, DD-MM-YYYY, DD.MM.YYYY
  const numMatch = datePart.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/);
  if (numMatch) {
    let d = parseInt(numMatch[1], 10);
    let m = parseInt(numMatch[2], 10);
    let y = numMatch[3];
    if (y.length === 2) y = `20${y}`;

    // Case 9A: Same day and month number (e.g. 05/05/2026 or 12/12/2024)
    // Day and Month are identical -> Unambiguous in both DD/MM and MM/DD!
    if (d === m && d >= 1 && d <= 12) {
      if (isValidCalendarDate(y, m, d)) {
        const dayStr = String(d).padStart(2, '0');
        const monthStr = String(m).padStart(2, '0');
        return {
          date: `${y}-${monthStr}-${dayStr}`,
          raw_date: trimmed,
          is_date_confident: true,
          date_status: 'extracted',
          date_review_reason: null,
        };
      }
    }

    // Case 9B: d > 12 && m <= 12 -> Unambiguously DD/MM/YYYY (e.g. 26/02/2024)
    if (d > 12 && m <= 12 && d <= 31) {
      if (isValidCalendarDate(y, m, d)) {
        const dayStr = String(d).padStart(2, '0');
        const monthStr = String(m).padStart(2, '0');
        return {
          date: `${y}-${monthStr}-${dayStr}`,
          raw_date: trimmed,
          is_date_confident: true,
          date_status: 'extracted',
          date_review_reason: null,
        };
      } else {
        return {
          date: '',
          raw_date: trimmed,
          is_date_confident: false,
          date_status: 'unreadable',
          date_review_reason: `Invalid calendar date ("${trimmed}") — please confirm`,
        };
      }
    }

    // Case 9C: m > 12 && d <= 12 -> Unambiguously MM/DD/YYYY (e.g. 02/26/2024)
    if (m > 12 && d <= 12 && m <= 31) {
      if (isValidCalendarDate(y, d, m)) {
        const dayStr = String(m).padStart(2, '0');
        const monthStr = String(d).padStart(2, '0');
        return {
          date: `${y}-${monthStr}-${dayStr}`,
          raw_date: trimmed,
          is_date_confident: true,
          date_status: 'extracted',
          date_review_reason: null,
        };
      } else {
        return {
          date: '',
          raw_date: trimmed,
          is_date_confident: false,
          date_status: 'unreadable',
          date_review_reason: `Invalid calendar date ("${trimmed}") — please confirm`,
        };
      }
    }

    // Case 9D: Both numbers <= 12 and distinct -> Ambiguous (e.g. 03/04/2026 or 04/05/2026)
    if (d <= 12 && m <= 12 && d >= 1 && m >= 1 && d !== m) {
      const dayStr = String(d).padStart(2, '0');
      const monthStr = String(m).padStart(2, '0');
      return {
        date: `${y}-${monthStr}-${dayStr}`,
        raw_date: trimmed,
        is_date_confident: false,
        date_status: 'ambiguous',
        date_review_reason: `Date "${trimmed}" is ambiguous (${d}/${m} vs ${m}/${d}) — please confirm`,
      };
    }

    // Case 9E: Invalid calendar numbers
    return {
      date: '',
      raw_date: trimmed,
      is_date_confident: false,
      date_status: 'unreadable',
      date_review_reason: `Invalid calendar date ("${trimmed}") — please confirm`,
    };
  }

  // 10. Numeric without year (e.g. "16/10", "16-10", "04/05")
  const numNoYearMatch = datePart.match(/^(\d{1,2})[/.-](\d{1,2})$/);
  if (numNoYearMatch) {
    const d = parseInt(numNoYearMatch[1], 10);
    const m = parseInt(numNoYearMatch[2], 10);
    if (d > 12 && m <= 12 && isValidCalendarDate(currentYear, m, d)) {
      return {
        date: `${currentYear}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
        raw_date: trimmed,
        is_date_confident: false,
        date_status: 'inferred_year',
        date_review_reason: `Year not visible on document — inferred ${currentYear}, please confirm`,
      };
    }
    if (d <= 12 && m <= 12 && d >= 1 && m >= 1) {
      return {
        date: `${currentYear}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
        raw_date: trimmed,
        is_date_confident: false,
        date_status: 'ambiguous',
        date_review_reason: `Date "${trimmed}" is ambiguous and missing year — please confirm`,
      };
    }
  }

  // Unrecognized string format
  return {
    date: '',
    raw_date: trimmed,
    is_date_confident: false,
    date_status: 'unreadable',
    date_review_reason: `Date format ("${trimmed}") unclear — please confirm`,
  };
};

/**
 * Robust currency and amount parser.
 * Handles standard dot-decimals, European comma-decimals (e.g. 14,50 or 1.250,50),
 * space thousands separators, and preserves foreign currency symbols without mislabeling as INR.
 */
export const parseScannedAmount = (rawInput, hintCurrency = 'INR') => {
  if (rawInput === null || rawInput === undefined || rawInput === '') {
    return {
      amount: 0,
      raw_amount: '',
      currency: hintCurrency || 'INR',
      is_amount_confident: false,
      amount_review_reason: 'Amount not confidently detected',
      currency_review_reason: null,
    };
  }

  if (typeof rawInput === 'number' && !isNaN(rawInput)) {
    const rounded = Math.round(rawInput * 100) / 100;
    const isPositive = rounded > 0;
    const curr = hintCurrency || 'INR';
    const isForeign = curr !== 'INR';
    return {
      amount: isPositive ? rounded : 0,
      raw_amount: String(rawInput),
      currency: curr,
      is_amount_confident: isPositive,
      amount_review_reason: isPositive ? null : 'Amount not confidently detected',
      currency_review_reason: isForeign
        ? `Foreign currency (${curr}) detected — please verify amount in your account currency.`
        : null,
    };
  }

  const rawStr = String(rawInput).trim();
  if (!rawStr) {
    return {
      amount: 0,
      raw_amount: '',
      currency: hintCurrency || 'INR',
      is_amount_confident: false,
      amount_review_reason: 'Amount not confidently detected',
      currency_review_reason: null,
    };
  }

  // 1. Detect Currency symbol or ISO code
  let detectedCurrency = hintCurrency || 'INR';
  if (/[$]|(?:usd)/i.test(rawStr)) {
    detectedCurrency = 'USD';
  } else if (/[€]|(?:eur)/i.test(rawStr)) {
    detectedCurrency = 'EUR';
  } else if (/[£]|(?:gbp)/i.test(rawStr)) {
    detectedCurrency = 'GBP';
  } else if (/[¥]|(?:jpy)/i.test(rawStr)) {
    detectedCurrency = 'JPY';
  } else if (/(?:aed|dhs|dh\b)/i.test(rawStr)) {
    detectedCurrency = 'AED';
  } else if (/(?:aud|a\$)/i.test(rawStr)) {
    detectedCurrency = 'AUD';
  } else if (/(?:cad|c\$)/i.test(rawStr)) {
    detectedCurrency = 'CAD';
  } else if (/(?:chf)/i.test(rawStr)) {
    detectedCurrency = 'CHF';
  } else if (/(?:sgd|s\$)/i.test(rawStr)) {
    detectedCurrency = 'SGD';
  } else if (/[₹]|(?:rs\.?|inr)/i.test(rawStr)) {
    detectedCurrency = 'INR';
  }

  // 2. Clean numeric string
  let numStr = rawStr
    .replace(/[₹$€£¥]/g, '')
    .replace(/\b(?:rs\.?|inr|usd|eur|gbp|jpy|aed|dhs|dh|aud|cad|chf|sgd)\b/gi, '')
    .trim();

  // Strip spaces between digits
  numStr = numStr.replace(/(\d)\s+(\d)/g, '$1$2');

  let cleanAmount = 0;

  // Case A: Both '.' and ',' present
  if (numStr.includes('.') && numStr.includes(',')) {
    const lastDot = numStr.lastIndexOf('.');
    const lastComma = numStr.lastIndexOf(',');
    if (lastDot > lastComma) {
      // 1,250.50 -> comma is thousands, dot is decimal
      const normalized = numStr.replace(/,/g, '');
      const match = normalized.match(/(?:^-)?\d+(?:\.\d+)?/);
      if (match) cleanAmount = parseFloat(match[0]);
    } else {
      // 1.250,50 -> dot is thousands, comma is decimal
      const normalized = numStr.replace(/\./g, '').replace(/,/g, '.');
      const match = normalized.match(/(?:^-)?\d+(?:\.\d+)?/);
      if (match) cleanAmount = parseFloat(match[0]);
    }
  }
  // Case B: Only ',' present
  else if (numStr.includes(',')) {
    const parts = numStr.split(',');
    // If exactly 1 comma and 2 digits after it (e.g. "14,50" or "125,99") -> decimal comma
    if (parts.length === 2 && parts[1].length === 2) {
      const normalized = parts[0] + '.' + parts[1];
      const match = normalized.match(/(?:^-)?\d+(?:\.\d+)?/);
      if (match) cleanAmount = parseFloat(match[0]);
    } else {
      // Thousands separator (e.g. 1,000 or 1,250,000)
      const normalized = numStr.replace(/,/g, '');
      const match = normalized.match(/(?:^-)?\d+(?:\.\d+)?/);
      if (match) cleanAmount = parseFloat(match[0]);
    }
  }
  // Case C: Standard dot or integer
  else {
    const match = numStr.match(/(?:^-)?\d+(?:\.\d+)?/);
    if (match) {
      cleanAmount = parseFloat(match[0]);
    }
  }

  const rounded = !isNaN(cleanAmount) && cleanAmount > 0 ? Math.round(cleanAmount * 100) / 100 : 0;
  const isConfident = rounded > 0;
  const isForeign = detectedCurrency && detectedCurrency !== 'INR';

  return {
    amount: rounded,
    raw_amount: rawStr,
    currency: detectedCurrency,
    is_amount_confident: isConfident,
    amount_review_reason: isConfident ? null : 'Amount not confidently detected',
    currency_review_reason: isForeign
      ? `Foreign currency (${detectedCurrency}) detected — please verify amount in your account currency.`
      : null,
  };
};

/**
 * Checks for potential duplicate transactions within the current scan batch or existing expenses.
 * Uses cautious comparison based on reference IDs, merchant, amount, and date proximity (up to 14 days)
 * to handle overlapping statement history screenshots.
 * Returns a descriptive warning string if a duplicate is suspected, or null otherwise.
 * Does not block or discard legitimate transactions.
 */
export const checkTransactionDuplicate = (item, allItems = [], existingExpenses = []) => {
  if (!item || item.amount === undefined || item.amount === null) return null;
  const numAmount = parseFloat(item.amount);
  if (isNaN(numAmount) || numAmount <= 0) return null;

  const cleanMerchant = (item.merchant || '').trim().toLowerCase();
  const dateStr = item.expense_date;

  // 1. Check duplicate reference ID (e.g. UTR / UPI Ref ID) within batch
  if (item.reference_id && item.reference_id.trim()) {
    const cleanRef = item.reference_id.trim();
    const matchingRefBatch = allItems.find(
      (other) => other.id !== item.id && other.reference_id && other.reference_id.trim() === cleanRef
    );
    if (matchingRefBatch) {
      return `Identical transaction reference (${cleanRef}) found in current scan session.`;
    }
  }

  if (!cleanMerchant) return null;

  const parseDateMs = (d) => {
    if (!d || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return null;
    return new Date(d).getTime();
  };
  const itemDateMs = parseDateMs(dateStr);

  // 2. Check within current batch items: same amount & merchant
  for (const other of allItems) {
    if (other.id === item.id) continue;
    const otherMerchant = (other.merchant || '').trim().toLowerCase();
    const otherAmt = parseFloat(other.amount);
    if (isNaN(otherAmt) || otherAmt <= 0) continue;

    const isSameAmount = Math.abs(otherAmt - numAmount) < 0.01;
    const isSameMerchant = otherMerchant === cleanMerchant;

    if (isSameAmount && isSameMerchant) {
      if (other.expense_date && dateStr && other.expense_date === dateStr) {
        return 'Possible duplicate: same amount, merchant, and date detected in this scan session.';
      }
      const otherDateMs = parseDateMs(other.expense_date);
      if (itemDateMs && otherDateMs) {
        const diffDays = Math.abs(itemDateMs - otherDateMs) / (1000 * 60 * 60 * 24);
        if (diffDays <= 14) {
          return `Possible duplicate: identical ₹${numAmount} at ${item.merchant} detected in this session on ${other.expense_date}.`;
        }
      } else {
        return `Possible duplicate: matches another ₹${numAmount} at ${item.merchant} in this scan session.`;
      }
    }
  }

  // 3. Check against existing saved expenses in DB: same amount & merchant
  for (const exp of existingExpenses) {
    const expMerchant = (exp.merchant || '').trim().toLowerCase();
    const expAmt = parseFloat(exp.amount);
    if (isNaN(expAmt) || expAmt <= 0) continue;

    const isSameAmount = Math.abs(expAmt - numAmount) < 0.01;
    const isSameMerchant = expMerchant === cleanMerchant;

    if (isSameAmount && isSameMerchant) {
      if (exp.expense_date && dateStr && exp.expense_date === dateStr) {
        return `Possible duplicate: matches an expense already saved on ${exp.expense_date}.`;
      }
      const expDateMs = parseDateMs(exp.expense_date);
      if (itemDateMs && expDateMs) {
        const diffDays = Math.abs(itemDateMs - expDateMs) / (1000 * 60 * 60 * 24);
        if (diffDays <= 14) {
          return `Possible duplicate: matches ₹${numAmount} at ${exp.merchant} already saved on ${exp.expense_date} (compare screenshots).`;
        }
      } else if (!dateStr) {
        return `Possible duplicate: matches ₹${numAmount} at ${exp.merchant} already saved on ${exp.expense_date}.`;
      }
    }
  }

  return null;
};

export const VALID_SCANNER_CATEGORIES = [
  'Food & Dining',
  'Transportation',
  'Shopping',
  'Entertainment',
  'Healthcare',
  'Personal Care',
  'Utilities',
  'Housing',
  'Miscellaneous',
];

/**
 * Validates a scanner row item for readiness and data integrity before saving.
 * Strict rules:
 * - Merchant must be non-empty.
 * - Amount must be a valid positive number.
 * - Currency must be INR (foreign currencies cannot be mislabeled as INR or silently saved).
 * - Date must be a valid calendar date AND explicitly confirmed if originally ambiguous, yearless, or missing.
 * - Category must be a recognized category.
 * - Payment status must be 'paid' (pending, unpaid, estimates cannot be saved as completed expenses).
 */
export const validateScannerRow = (item) => {
  if (!item || typeof item !== 'object') {
    return {
      isReady: false,
      isValidAmount: false,
      isValidMerchant: false,
      isValidDate: false,
      isValidCategory: false,
      isValidPaymentStatus: false,
      isSafeCurrency: false,
      reasons: ['Invalid item data'],
    };
  }

  const reasons = [];

  // 1. Amount validation
  const numAmount = parseFloat(item.amount);
  const isValidAmount = !isNaN(numAmount) && numAmount > 0;
  if (!isValidAmount) {
    reasons.push(item.amount_review_reason || 'Amount must be greater than zero');
  }

  // 2. Merchant validation
  const cleanMerchant = typeof item.merchant === 'string' ? item.merchant.trim() : '';
  const isValidMerchant = cleanMerchant.length > 0;
  if (!isValidMerchant) {
    reasons.push(item.merchant_review_reason || 'Merchant name is required');
  }

  // 3. Date validation & confirmation
  const dateStr = item.expense_date;
  const isIsoFormat = Boolean(dateStr && /^\d{4}-\d{2}-\d{2}$/.test(dateStr));
  let isValidCalendarDate = false;
  if (isIsoFormat) {
    const parts = dateStr.split('-').map(Number);
    const d = new Date(dateStr);
    isValidCalendarDate =
      d instanceof Date &&
      !isNaN(d.getTime()) &&
      d.getUTCFullYear() === parts[0] &&
      d.getUTCMonth() + 1 === parts[1] &&
      d.getUTCDate() === parts[2];
  }

  // A date is valid if it is a real calendar date AND not awaiting user confirmation
  const isDateConfirmed = item.is_date_confirmed !== false;
  const isValidDate = isIsoFormat && isValidCalendarDate && isDateConfirmed;
  if (!isValidDate) {
    if (!isIsoFormat || !isValidCalendarDate) {
      reasons.push(item.date_review_reason || 'A valid transaction date (YYYY-MM-DD) is required');
    } else if (!isDateConfirmed) {
      reasons.push(item.date_review_reason || 'Date requires confirmation');
    }
  }

  // 4. Category validation
  const category = item.category;
  const isCategoryRecognized = Boolean(category && VALID_SCANNER_CATEGORIES.includes(category));
  const isCategoryConfirmed = item.is_category_confirmed !== false;
  const isValidCategory = isCategoryRecognized && isCategoryConfirmed;
  if (!isValidCategory) {
    reasons.push(item.category_review_reason || 'Please select and confirm expense category');
  }

  // 5. Currency safety (Current DB stores INR without dedicated currency column)
  const currency = item.currency || 'INR';
  const isSafeCurrency = currency === 'INR';
  if (!isSafeCurrency) {
    reasons.push(
      item.currency_review_reason ||
        `Foreign currency (${currency}) detected — foreign expenses cannot safely be recorded as INR without explicit currency conversion.`
    );
  }

  // 6. Payment status validation
  const paymentStatus = (item.payment_status || 'paid').toLowerCase();
  const isValidPaymentStatus = paymentStatus === 'paid';
  if (!isValidPaymentStatus) {
    reasons.push(
      item.payment_review_reason ||
        `Document status is ${paymentStatus} — unpaid invoices, pending payments, or estimates cannot be recorded as completed expenses.`
    );
  }

  const isReady =
    isValidAmount &&
    isValidMerchant &&
    isValidDate &&
    isValidCategory &&
    isSafeCurrency &&
    isValidPaymentStatus;

  return {
    isReady,
    isValidAmount,
    isValidMerchant,
    isValidDate,
    isValidCategory,
    isValidPaymentStatus,
    isSafeCurrency,
    reasons,
  };
};

/**
 * Preprocesses receipt and document images before sending them to the AI vision endpoint.
 * - Resizes images larger than 1920px longest edge proportionally.
 * - Applies gentle JPEG compression (quality 0.85) to oversized images.
 * - Preserves images that are already compact.
 * - Preserves the original file if preprocessing fails.
 * - Zero external dependencies (uses native HTML5 Canvas).
 */
export const preprocessReceiptImage = async (file, options = {}) => {
  const {
    maxLongestEdge = 1920,
    quality = 0.85,
    maxSizeThreshold = 1.5 * 1024 * 1024, // 1.5 MB
  } = options;

  if (!file) return file;
  if (!file.type || !file.type.startsWith('image/')) return file;

  // Environment check for non-browser/SSR environments
  if (
    typeof window === 'undefined' ||
    typeof document === 'undefined' ||
    typeof Image === 'undefined' ||
    typeof URL === 'undefined'
  ) {
    return file;
  }

  return new Promise((resolve) => {
    try {
      const url = URL.createObjectURL(file);
      const img = new Image();

      img.onload = () => {
        try {
          URL.revokeObjectURL(url);
          const { width, height } = img;
          const longestEdge = Math.max(width, height);

          // If within dimension bounds and file size limit, keep original image
          if (longestEdge <= maxLongestEdge && file.size <= maxSizeThreshold) {
            return resolve(file);
          }

          // Calculate scaled dimensions
          const scale = longestEdge > maxLongestEdge ? maxLongestEdge / longestEdge : 1;
          const targetWidth = Math.round(width * scale);
          const targetHeight = Math.round(height * scale);

          const canvas = document.createElement('canvas');
          canvas.width = targetWidth;
          canvas.height = targetHeight;
          const ctx = canvas.getContext('2d');
          if (!ctx) return resolve(file);

          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(img, 0, 0, targetWidth, targetHeight);

          canvas.toBlob(
            (blob) => {
              if (!blob) return resolve(file);
              const newName = file.name ? file.name.replace(/\.[^.]+$/, '.jpg') : 'receipt.jpg';
              const optimizedFile = new File([blob], newName, { type: 'image/jpeg' });
              resolve(optimizedFile);
            },
            'image/jpeg',
            quality
          );
        } catch (innerErr) {
          console.warn('Canvas processing error, preserving original file:', innerErr);
          resolve(file);
        }
      };

      img.onerror = () => {
        try {
          URL.revokeObjectURL(url);
        } catch (revokeErr) {
          console.debug('Failed to revoke image URL:', revokeErr);
        }
        resolve(file);
      };

      img.src = url;
    } catch (e) {
      console.warn('Image preprocessing exception, preserving original file:', e);
      resolve(file);
    }
  });
};

/**
 * Safely checks whether an Axios error or response object is a structured duplicate conflict (HTTP 409).
 */
export const isDuplicateConflictError = (err) => {
  if (!err || typeof err !== 'object') return false;
  const status = err.response?.status ?? err.status;
  const data = err.response?.data ?? err.response?.body ?? err.body;
  return status === 409 && Boolean(data && data.duplicate === true);
};

/**
 * Extracts structured duplicate error information from an error or response object.
 */
export const extractDuplicateDetails = (err) => {
  if (!isDuplicateConflictError(err)) return null;
  const data = err.response?.data ?? err.response?.body ?? err.body;
  return {
    duplicate: true,
    reason: data.reason || 'similar_transaction',
    message: data.message || 'Possible duplicate expense detected.',
    existing_expense: data.existing_expense || null,
    duplicate_index: typeof data.duplicate_index === 'number' ? data.duplicate_index : null,
  };
};

/**
 * Maps a batch duplicate response to the specific candidate item in the UI.
 * Safely bounds-checks duplicate_index and falls back to merchant/amount/date matching.
 */
export const mapBatchDuplicateItem = (duplicateData, readyItems = []) => {
  if (!duplicateData || !Array.isArray(readyItems) || readyItems.length === 0) {
    return null;
  }

  const { duplicate_index, existing_expense } = duplicateData;

  // 1. Direct index mapping if valid
  if (
    typeof duplicate_index === 'number' &&
    Number.isInteger(duplicate_index) &&
    duplicate_index >= 0 &&
    duplicate_index < readyItems.length
  ) {
    return readyItems[duplicate_index];
  }

  // 2. Fallback matching against existing_expense fields
  if (existing_expense && typeof existing_expense === 'object') {
    const targetMerchant = (existing_expense.merchant || '').trim().toLowerCase();
    const targetAmount = parseFloat(existing_expense.amount);
    const targetDate = existing_expense.expense_date;

    const matched = readyItems.find((it) => {
      const itMerchant = (it.merchant || '').trim().toLowerCase();
      const itAmount = parseFloat(it.amount);
      const itDate = it.expense_date;

      const merchantMatch = targetMerchant ? itMerchant === targetMerchant : true;
      const amountMatch = !isNaN(targetAmount) && !isNaN(itAmount) ? Math.abs(itAmount - targetAmount) < 0.01 : false;
      const dateMatch = targetDate ? itDate === targetDate : true;

      return merchantMatch && amountMatch && dateMatch;
    });

    if (matched) return matched;
  }

  // 3. Fallback to first ready item if none matched specifically
  return readyItems[0] || null;
};

/**
 * Constructs an atomic batch expense creation payload from ready items,
 * ensuring per-item allow_duplicate flags are strictly scoped to confirmed overrides.
 */
export const buildBatchPayload = (readyItems = [], overrideItemId = null) => {
  if (!Array.isArray(readyItems)) return [];

  return readyItems.map((it) => {
    const isOverridden = it.id === overrideItemId || it.allow_duplicate === true;

    return {
      amount: parseFloat(it.amount),
      merchant: (it.merchant || '').trim(),
      category: it.category || 'Miscellaneous',
      expense_date: it.expense_date,
      notes: it.notes?.trim() || undefined,
      currency: it.currency || 'INR',
      payment_status: it.payment_status || 'paid',
      allow_duplicate: isOverridden,
      receipt_image: it.receipt_image || it.preview || null,
      receipt_data: {
        subtotal: it.subtotal ?? null,
        tax: it.tax ?? null,
        line_items_summary: it.line_items_summary || '',
        line_items: it.line_items || [],
        reference_id: it.reference_id || '',
        raw_merchant: it.raw_merchant || it.merchant,
        raw_amount: it.raw_amount || it.amount,
        raw_date: it.raw_date || it.expense_date,
        currency: it.currency || 'INR',
        document_type: it.document_type || 'single_receipt',
        payment_status: it.payment_status || 'paid',
      },
    };
  });
};
