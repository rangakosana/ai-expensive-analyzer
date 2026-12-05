import React, { useState } from 'react';
import {
  AlertTriangle,
  ShieldAlert,
  X,
  Check,
  ArrowRight,
  Store,
  Calendar,
  Tag,
  FileText,
  Loader2,
  Info,
} from 'lucide-react';

/**
 * DuplicateWarningModal
 *
 * Displays a structured, accessible duplicate expense warning modal when
 * backend returns HTTP 409 Conflict with structured duplicate data.
 *
 * Differentiates:
 * 1. 'similar_transaction': Uncertain match on merchant, amount & date -> Allows explicit confirmation (allow_duplicate: true).
 * 2. 'reference_match': Strong match on transaction reference (UTR/UPI Ref/Invoice) -> Strong caution, deliberate acknowledgment.
 *
 * Preserves user's entered data, supports per-item batch overrides, and prevents accidental double submissions.
 */
export const DuplicateWarningModal = ({
  isOpen,
  onClose,
  duplicateData,
  onConfirmOverride,
  isRetrying = false,
}) => {
  const [acknowledgedReferenceRisk, setAcknowledgedReferenceRisk] = useState(false);

  if (!isOpen || !duplicateData) return null;

  const {
    reason = 'similar_transaction',
    message = '',
    existing_expense: existingExpense = null,
    candidate = null,
    isBatch = false,
    isEdit = false,
    batchCount = 1,
  } = duplicateData;

  const isStrongMatch = reason === 'reference_match';

  const formatCurrency = (val) => {
    const num = parseFloat(val);
    if (isNaN(num)) return '₹0.00';
    return `₹${num.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  };

  const handleOverrideClick = () => {
    if (isStrongMatch && !acknowledgedReferenceRisk) return;
    if (onConfirmOverride) {
      onConfirmOverride(candidate);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="duplicate-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/80 backdrop-blur-xs animate-in fade-in duration-200"
    >
      <div className="bg-white rounded-2xl sm:rounded-3xl max-w-2xl w-full max-h-[92vh] overflow-hidden shadow-2xl flex flex-col border border-slate-200">
        {/* Modal Header */}
        <div
          className={`p-4 sm:p-5 border-b flex items-start justify-between ${
            isStrongMatch
              ? 'bg-rose-50/70 border-rose-200'
              : 'bg-amber-50/70 border-amber-200'
          }`}
        >
          <div className="flex items-start space-x-3">
            <div
              className={`w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0 shadow-xs ${
                isStrongMatch
                  ? 'bg-rose-100 text-rose-700 border border-rose-300'
                  : 'bg-amber-100 text-amber-700 border border-amber-300'
              }`}
            >
              {isStrongMatch ? (
                <ShieldAlert className="w-5 h-5" />
              ) : (
                <AlertTriangle className="w-5 h-5" />
              )}
            </div>

            <div>
              <div className="flex items-center space-x-2">
                <h3
                  id="duplicate-modal-title"
                  className={`text-base sm:text-lg font-bold ${
                    isStrongMatch ? 'text-rose-950' : 'text-amber-950'
                  }`}
                >
                  {isStrongMatch
                    ? 'Duplicate Payment Reference Detected'
                    : 'Possible Duplicate Expense Detected'}
                </h3>
                {isBatch && (
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-200/80 text-slate-700 border border-slate-300">
                    Batch Item
                  </span>
                )}
              </div>
              <p
                className={`text-xs mt-0.5 ${
                  isStrongMatch ? 'text-rose-800' : 'text-amber-800'
                }`}
              >
                {isBatch
                  ? `Batch save paused: 1 of ${batchCount} item(s) matched an existing record. No items have been saved yet.`
                  : isEdit
                  ? 'This updated expense appears identical to another transaction already recorded in your account.'
                  : 'This expense appears identical to a transaction already recorded in your account.'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={isRetrying}
            className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer disabled:opacity-50"
            aria-label="Close modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-4 sm:p-6 overflow-y-auto space-y-4 text-xs">
          {/* Explanation Banner */}
          <div
            className={`p-3 rounded-xl border flex items-start space-x-2.5 ${
              isStrongMatch
                ? 'bg-rose-50 text-rose-900 border-rose-200'
                : 'bg-amber-50 text-amber-900 border-amber-200'
            }`}
          >
            <Info
              className={`w-4 h-4 mt-0.5 flex-shrink-0 ${
                isStrongMatch ? 'text-rose-600' : 'text-amber-600'
              }`}
            />
            <div className="space-y-1 text-[11px] leading-relaxed">
              <p className="font-semibold">{message || 'Duplicate criteria matched an existing entry.'}</p>
              {isStrongMatch ? (
                <p className="text-rose-800">
                  Transaction references (such as UPI Ref IDs, bank UTR numbers, or receipt/invoice numbers) are unique financial identifiers. This is strong evidence that this exact transaction has already been added.
                </p>
              ) : (
                <p className="text-amber-800">
                  The merchant, amount, and date match an existing entry. If this was a legitimate repeated purchase (e.g. multiple coffees or separate orders on the same day), you can confirm it below.
                </p>
              )}
            </div>
          </div>

          {/* Comparison Cards: Candidate vs Existing */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {/* Candidate (New Expense) */}
            <div className="p-3.5 rounded-xl border border-indigo-200 bg-indigo-50/30 space-y-2">
              <div className="flex items-center justify-between pb-1.5 border-b border-indigo-100">
                <span className="text-[10px] font-bold uppercase tracking-wider text-indigo-700">
                  {isEdit ? 'Updated Expense (Being Saved)' : 'New Expense (Being Saved)'}
                </span>
                <span className="text-[10px] font-medium text-slate-400">
                  {isEdit ? 'Proposed Changes' : 'Current Entry'}
                </span>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center text-slate-900 font-bold text-sm">
                  <Store className="w-3.5 h-3.5 mr-1.5 text-indigo-600 flex-shrink-0" />
                  <span className="truncate">{candidate?.merchant || 'Unknown Merchant'}</span>
                </div>

                <div className="text-base font-extrabold text-indigo-900">
                  {formatCurrency(candidate?.amount)}
                </div>

                <div className="flex items-center text-slate-600 text-[11px]">
                  <Calendar className="w-3 h-3 mr-1.5 text-slate-400 flex-shrink-0" />
                  <span>{candidate?.expense_date || 'Date not set'}</span>
                </div>

                {candidate?.category && (
                  <div className="flex items-center text-slate-600 text-[11px]">
                    <Tag className="w-3 h-3 mr-1.5 text-slate-400 flex-shrink-0" />
                    <span>{candidate.category}</span>
                  </div>
                )}

                {candidate?.reference_id && (
                  <div className="pt-1 text-[10px] font-mono text-slate-700 bg-white/70 px-2 py-1 rounded border border-indigo-100 truncate">
                    Ref: <span className="font-bold">{candidate.reference_id}</span>
                  </div>
                )}
              </div>
            </div>

            {/* Existing Expense in Database */}
            <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50 space-y-2">
              <div className="flex items-center justify-between pb-1.5 border-b border-slate-200">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-600">
                  {isEdit ? 'Conflicting Recorded Expense' : 'Existing Recorded Expense'}
                </span>
                <span className="text-[10px] font-medium text-emerald-700 bg-emerald-50 px-1.5 py-0.2 rounded border border-emerald-200">
                  Already in DB
                </span>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center text-slate-900 font-bold text-sm">
                  <Store className="w-3.5 h-3.5 mr-1.5 text-slate-500 flex-shrink-0" />
                  <span className="truncate">{existingExpense?.merchant || 'Recorded Store'}</span>
                </div>

                <div className="text-base font-extrabold text-slate-900">
                  {formatCurrency(existingExpense?.amount)}
                </div>

                <div className="flex items-center text-slate-600 text-[11px]">
                  <Calendar className="w-3 h-3 mr-1.5 text-slate-400 flex-shrink-0" />
                  <span>{existingExpense?.expense_date || 'Unknown date'}</span>
                </div>

                {existingExpense?.category && (
                  <div className="flex items-center text-slate-600 text-[11px]">
                    <Tag className="w-3 h-3 mr-1.5 text-slate-400 flex-shrink-0" />
                    <span>{existingExpense.category}</span>
                  </div>
                )}

                {existingExpense?.id && (
                  <div className="pt-1 text-[10px] font-mono text-slate-500 truncate">
                    ID: {existingExpense.id.slice(0, 8)}...
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Strong match deliberate risk acknowledgment checkbox */}
          {isStrongMatch && (
            <div className="p-3 bg-rose-50/60 border border-rose-200 rounded-xl space-y-2">
              <label className="flex items-start space-x-2.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={acknowledgedReferenceRisk}
                  onChange={(e) => setAcknowledgedReferenceRisk(e.target.checked)}
                  disabled={isRetrying}
                  className="mt-0.5 rounded border-slate-300 text-rose-600 focus:ring-rose-500 cursor-pointer"
                />
                <span className="text-[11px] text-rose-950 font-medium leading-tight">
                  I understand this receipt has an identical payment reference to an already saved expense, but I wish to proceed anyway.
                </span>
              </label>
              <p className="text-[10px] text-slate-500 pl-6">
                Tip: If this receipt is not a duplicate, verify whether the reference ID was entered or OCR-extracted by mistake. You can edit the reference ID in the table row.
              </p>
            </div>
          )}
        </div>

        {/* Modal Footer Actions */}
        <div className="p-4 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2.5">
          <button
            type="button"
            onClick={onClose}
            disabled={isRetrying}
            className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-200 shadow-2xs transition-all cursor-pointer disabled:opacity-50"
          >
            Cancel & Review Row
          </button>

          <div className="flex items-center space-x-2">
            {isStrongMatch ? (
              <button
                type="button"
                onClick={handleOverrideClick}
                disabled={!acknowledgedReferenceRisk || isRetrying}
                className="inline-flex items-center px-4 py-2 rounded-xl text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 disabled:bg-slate-300 disabled:cursor-not-allowed shadow-xs transition-all cursor-pointer"
              >
                {isRetrying ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />
                    Saving...
                  </>
                ) : (
                  <>
                    <Check className="w-3.5 h-3.5 mr-1.5" />
                    {isBatch
                      ? 'Override Reference & Retry Batch'
                      : isEdit
                      ? 'Force Update Despite Reference Match'
                      : 'Force Save Despite Reference Match'}
                  </>
                )}
              </button>
            ) : (
              <button
                type="button"
                onClick={handleOverrideClick}
                disabled={isRetrying}
                className="inline-flex items-center px-4 py-2 rounded-xl text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 disabled:cursor-not-allowed shadow-xs transition-all cursor-pointer"
              >
                {isRetrying ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />
                    Saving...
                  </>
                ) : (
                  <>
                    <Check className="w-3.5 h-3.5 mr-1.5" />
                    {isBatch
                      ? 'Confirm Purchase & Retry Batch'
                      : isEdit
                      ? 'Confirm & Update Expense'
                      : 'Confirm Separate Purchase & Save'}
                  </>
                )}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
