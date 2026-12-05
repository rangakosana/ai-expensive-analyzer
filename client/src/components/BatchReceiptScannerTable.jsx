import React, { useState, useMemo } from 'react';
import {
  Store,
  Tag,
  Calendar,
  FileText,
  Check,
  CheckCheck,
  Loader2,
  AlertCircle,
  Clock,
  Trash2,
  ZoomIn,
  X,
  CheckCircle2,
  UploadCloud,
  ShieldAlert,
  AlertTriangle,
  Info,
} from 'lucide-react';
import {
  checkTransactionDuplicate,
  validateScannerRow,
  VALID_SCANNER_CATEGORIES,
} from '../utils/scannerUtils.js';

const CATEGORIES = VALID_SCANNER_CATEGORIES;

const CATEGORY_COLORS = {
  'Food & Dining': 'bg-emerald-50 text-emerald-700 border-emerald-200',
  'Transportation': 'bg-sky-50 text-sky-700 border-sky-200',
  'Shopping': 'bg-purple-50 text-purple-700 border-purple-200',
  'Entertainment': 'bg-pink-50 text-pink-700 border-pink-200',
  'Healthcare': 'bg-rose-50 text-rose-700 border-rose-200',
  'Personal Care': 'bg-teal-50 text-teal-700 border-teal-200',
  'Utilities': 'bg-amber-50 text-amber-700 border-amber-200',
  'Housing': 'bg-indigo-50 text-indigo-700 border-indigo-200',
  'Miscellaneous': 'bg-slate-100 text-slate-700 border-slate-200',
};

export const BatchReceiptScannerTable = ({
  items = [],
  existingExpenses = [],
  onUpdateItem,
  onRemoveItem,
  onSaveItem,
  onSaveAll,
  onClearAll,
  onReviewDuplicate,
  isBatchSaving = false,
}) => {
  const [lightboxItem, setLightboxItem] = useState(null);
  const [activeFilter, setActiveFilter] = useState('all'); // 'all' | 'ready' | 'needs_review' | 'saved'

  // Summary counts using holistic validation
  const { readyCount, needsReviewCount, savedCount, totalDetectedAmount } = useMemo(() => {
    let ready = 0;
    let needsReview = 0;
    let saved = 0;
    let totalAmt = 0;

    items.forEach((it) => {
      const amt = parseFloat(it.amount);
      if (!isNaN(amt) && amt > 0 && (!it.currency || it.currency === 'INR')) {
        totalAmt += amt;
      }

      const rowValidation = validateScannerRow(it);
      if (it.saved) {
        saved++;
      } else if (rowValidation.isReady) {
        ready++;
      } else if (it.status !== 'queued' && it.status !== 'scanning') {
        needsReview++;
      }
    });

    return {
      readyCount: ready,
      needsReviewCount: needsReview,
      savedCount: saved,
      totalDetectedAmount: totalAmt,
    };
  }, [items]);

  // Filtered items
  const filteredItems = useMemo(() => {
    if (activeFilter === 'ready') {
      return items.filter((it) => !it.saved && validateScannerRow(it).isReady);
    }
    if (activeFilter === 'needs_review') {
      return items.filter(
        (it) =>
          !it.saved &&
          it.status !== 'queued' &&
          it.status !== 'scanning' &&
          !validateScannerRow(it).isReady
      );
    }
    if (activeFilter === 'saved') {
      return items.filter((it) => it.saved);
    }
    return items;
  }, [items, activeFilter]);

  return (
    <div className="space-y-4">
      {/* Table Card Container */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        {/* Table Header Toolbar */}
        <div className="p-3.5 sm:p-4 bg-slate-50/80 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          {/* Left: Filter Pills */}
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <span className="font-bold text-slate-800 mr-1 hidden sm:inline">
              Extracted Transactions:
            </span>

            <button
              type="button"
              onClick={() => setActiveFilter('all')}
              className={`px-2.5 py-1 rounded-lg font-semibold transition-all cursor-pointer ${
                activeFilter === 'all'
                  ? 'bg-indigo-600 text-white shadow-2xs'
                  : 'bg-white text-slate-600 hover:bg-slate-100 border border-slate-200'
              }`}
            >
              All ({items.length})
            </button>

            <button
              type="button"
              onClick={() => setActiveFilter('ready')}
              className={`px-2.5 py-1 rounded-lg font-semibold transition-all cursor-pointer ${
                activeFilter === 'ready'
                  ? 'bg-emerald-600 text-white shadow-2xs'
                  : 'bg-white text-emerald-700 hover:bg-emerald-50 border border-slate-200'
              }`}
            >
              Ready to Save ({readyCount})
            </button>

            {needsReviewCount > 0 && (
              <button
                type="button"
                onClick={() => setActiveFilter('needs_review')}
                className={`px-2.5 py-1 rounded-lg font-semibold transition-all cursor-pointer ${
                  activeFilter === 'needs_review'
                    ? 'bg-amber-600 text-white shadow-2xs'
                    : 'bg-white text-amber-700 hover:bg-amber-50 border border-slate-200'
                }`}
              >
                Needs Review ({needsReviewCount})
              </button>
            )}

            {savedCount > 0 && (
              <button
                type="button"
                onClick={() => setActiveFilter('saved')}
                className={`px-2.5 py-1 rounded-lg font-semibold transition-all cursor-pointer ${
                  activeFilter === 'saved'
                    ? 'bg-slate-800 text-white shadow-2xs'
                    : 'bg-white text-slate-600 hover:bg-slate-100 border border-slate-200'
                }`}
              >
                Saved ({savedCount})
              </button>
            )}
          </div>

          {/* Right: Actions */}
          <div className="flex items-center space-x-2 self-end sm:self-auto">
            {readyCount > 0 && (
              <button
                type="button"
                onClick={onSaveAll}
                disabled={isBatchSaving}
                className="inline-flex items-center px-3.5 py-1.5 rounded-xl text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 disabled:cursor-not-allowed shadow-xs transition-all cursor-pointer"
              >
                {isBatchSaving ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />
                    Saving Ready...
                  </>
                ) : (
                  <>
                    <CheckCheck className="w-4 h-4 mr-1.5" />
                    Save All Ready ({readyCount})
                  </>
                )}
              </button>
            )}

            {items.length > 0 && (
              <button
                type="button"
                onClick={onClearAll}
                className="px-2.5 py-1.5 rounded-xl text-xs font-medium text-slate-500 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
              >
                Clear All
              </button>
            )}
          </div>
        </div>

        {/* Scrollable Table View */}
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50/50 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                <th className="py-3 px-3.5 w-24 text-center">Receipt Image</th>
                <th className="py-3 px-3 min-w-[130px]">Status</th>
                <th className="py-3 px-3 min-w-[170px]">Merchant / Payee *</th>
                <th className="py-3 px-3 min-w-[130px]">Amount (₹) *</th>
                <th className="py-3 px-3 min-w-[150px]">Category</th>
                <th className="py-3 px-3 min-w-[130px]">Date *</th>
                <th className="py-3 px-3 min-w-[160px]">Notes & Ref ID</th>
                <th className="py-3 px-3 text-center min-w-[120px]">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {filteredItems.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-12 px-4 text-center">
                    <div className="max-w-md mx-auto flex flex-col items-center space-y-2.5 text-center">
                      <div className="w-12 h-12 rounded-2xl bg-indigo-50 border border-indigo-100 flex items-center justify-center text-indigo-600">
                        <UploadCloud className="w-6 h-6 text-indigo-500" />
                      </div>
                      <h4 className="text-sm font-bold text-slate-800">
                        {items.length === 0
                          ? 'No transactions scanned yet'
                          : 'No transactions match this filter'}
                      </h4>
                      <p className="text-xs text-slate-500 max-w-sm">
                        {items.length === 0
                          ? 'Upload individual receipts or screenshots containing multiple transactions above to extract details.'
                          : 'Switch to the "All" tab to view all extracted transactions.'}
                      </p>
                    </div>
                  </td>
                </tr>
              ) : (
                filteredItems.map((item, idx) => {
                  const isScanning = item.status === 'scanning';
                  const isQueued = item.status === 'queued';
                  const isSaved = item.saved;
                  const isSaving = item.saving;

                  const validation = validateScannerRow(item);
                  const isReady = validation.isReady;
                  const isNeedsReview = !isSaved && !isScanning && !isQueued && !isReady;

                  // Duplicate check
                  const duplicateWarning = checkTransactionDuplicate(item, items, existingExpenses);

                  return (
                    <tr
                      key={item.id}
                      className={`transition-colors duration-150 ${
                        item.flashSuccess ? 'animate-row-flash' : ''
                      } ${
                        isSaved
                          ? 'bg-emerald-50/20 hover:bg-emerald-50/40'
                          : isScanning
                          ? 'bg-amber-50/30'
                          : isNeedsReview
                          ? 'bg-amber-50/15 hover:bg-amber-50/30'
                          : 'hover:bg-slate-50/80'
                      }`}
                    >
                      {/* 1. Source Image Thumbnail & Association */}
                      <td className="py-3 px-3.5 text-center align-middle">
                        <div className="flex flex-col items-center justify-center space-y-1">
                          <div
                            onClick={() => item.preview && setLightboxItem(item)}
                            className={`relative group w-11 h-11 rounded-xl overflow-hidden border border-slate-200 shadow-2xs flex-shrink-0 bg-slate-100 flex items-center justify-center ${
                              item.preview ? 'cursor-pointer hover:border-indigo-400' : ''
                            }`}
                            title={item.preview ? 'Click to inspect original evidence' : 'Manual entry'}
                          >
                            {item.preview ? (
                              <>
                                <img
                                  src={item.preview}
                                  alt={`Receipt ${idx + 1}`}
                                  className={`w-full h-full object-cover transition-transform group-hover:scale-110 ${
                                    isScanning ? 'opacity-50 animate-pulse' : ''
                                  }`}
                                />
                                <div className="absolute inset-0 bg-slate-900/40 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity text-white">
                                  <ZoomIn className="w-3.5 h-3.5" />
                                </div>
                              </>
                            ) : (
                              <FileText className="w-5 h-5 text-indigo-400" />
                            )}
                          </div>

                          {/* Multi-transaction association pill */}
                          {item.totalFromImage > 1 ? (
                            <span className="text-[10px] font-bold text-indigo-700 bg-indigo-50 border border-indigo-200/60 px-1.5 py-0.2 rounded-md">
                              Tx {item.itemIndex}/{item.totalFromImage}
                            </span>
                          ) : (
                            <span className="text-[10px] font-semibold text-slate-400">
                              #{idx + 1}
                            </span>
                          )}
                        </div>
                      </td>

                      {/* 2. Extraction & Review Status */}
                      <td className="py-3 px-3 align-middle">
                        <div className="flex flex-col items-start space-y-1">
                          {isQueued && (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold bg-slate-100 text-slate-600 border border-slate-200">
                              <Clock className="w-3 h-3 mr-1" />
                              Queued
                            </span>
                          )}

                          {isScanning && (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200 animate-pulse">
                              <Loader2 className="w-3 h-3 mr-1 animate-spin text-amber-600" />
                              Scanning...
                            </span>
                          )}

                          {isSaved && (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-300">
                              <Check className="w-3 h-3 mr-1" />
                              Saved
                            </span>
                          )}

                          {isReady && !isSaved && (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                              <CheckCircle2 className="w-3 h-3 mr-1" />
                              Ready
                            </span>
                          )}

                          {isNeedsReview && !isScanning && !isQueued && (
                            <span
                              className="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200"
                              title={validation.reasons.join('; ')}
                            >
                              <AlertCircle className="w-3 h-3 mr-1 text-amber-600 flex-shrink-0" />
                              Needs Review
                            </span>
                          )}

                          {/* Document type pill */}
                          {item.document_type && item.document_type !== 'single_receipt' && (
                            <span className="inline-flex items-center px-1.5 py-0.2 rounded text-[9px] font-semibold bg-slate-100 text-slate-700 border border-slate-200">
                              {item.document_type === 'transport_ticket' ? 'Ticket' : item.document_type === 'invoice_bill' ? 'Invoice/Bill' : item.document_type === 'statement_history' ? 'Statement' : item.document_type}
                            </span>
                          )}

                          {/* Backend-detected duplicate pill */}
                          {item.duplicateError && !isSaved && (
                            <button
                              type="button"
                              onClick={() => onReviewDuplicate && onReviewDuplicate(item)}
                              className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-bold border transition-colors cursor-pointer ${
                                item.duplicateError.reason === 'reference_match'
                                  ? 'bg-rose-50 text-rose-800 border-rose-300 hover:bg-rose-100'
                                  : 'bg-amber-50 text-amber-800 border-amber-300 hover:bg-amber-100'
                              }`}
                              title={item.duplicateError.message || 'Click to review duplicate details'}
                            >
                              {item.duplicateError.reason === 'reference_match' ? (
                                <ShieldAlert className="w-2.5 h-2.5 mr-1 flex-shrink-0 text-rose-600" />
                              ) : (
                                <AlertTriangle className="w-2.5 h-2.5 mr-1 flex-shrink-0 text-amber-600" />
                              )}
                              <span className="truncate max-w-[110px]">
                                {item.duplicateError.reason === 'reference_match' ? 'Duplicate Ref' : 'Duplicate Found'}
                              </span>
                            </button>
                          )}

                          {/* Override allowed indicator */}
                          {item.allow_duplicate && !isSaved && !item.duplicateError && (
                            <span
                              className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200"
                              title="Confirmed as legitimate repeated purchase — will save with override"
                            >
                              <Check className="w-2.5 h-2.5 mr-1 text-emerald-600 flex-shrink-0" />
                              <span>Override Allowed</span>
                            </span>
                          )}

                          {/* Pre-save heuristic duplicate hint (if backend duplicate error is not yet present) */}
                          {!item.duplicateError && !item.allow_duplicate && duplicateWarning && !isSaved && (
                            <span
                              className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium bg-rose-50 text-rose-700 border border-rose-200/80 cursor-help"
                              title={duplicateWarning}
                            >
                              <ShieldAlert className="w-2.5 h-2.5 mr-1 flex-shrink-0" />
                              <span className="truncate max-w-[110px]">Possible duplicate</span>
                            </span>
                          )}
                        </div>
                      </td>

                      {/* 3. Merchant / Payee */}
                      <td className="py-3 px-3 align-middle">
                        {isQueued ? (
                          <div className="h-8 rounded-lg bg-slate-100 border border-slate-200 flex items-center px-2.5 text-slate-400 italic text-[11px]">
                            Waiting...
                          </div>
                        ) : isScanning ? (
                          <div className="h-8 rounded-lg bg-indigo-50/50 border border-indigo-100 flex items-center px-2.5 space-x-1.5 text-indigo-700 text-[11px] animate-pulse">
                            <Loader2 className="w-3 h-3 animate-spin flex-shrink-0" />
                            <span className="truncate">Reading payee...</span>
                          </div>
                        ) : (
                          <div className="space-y-1">
                            <div className="relative">
                              <Store className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                              <input
                                type="text"
                                value={item.merchant || ''}
                                disabled={isSaved}
                                onChange={(e) => onUpdateItem(item.id, { merchant: e.target.value })}
                                placeholder="Required (Store / Payee)"
                                className={`w-full pl-8 pr-2 py-1.5 text-xs font-semibold rounded-lg border transition-all focus:outline-hidden focus:ring-2 disabled:bg-slate-50 disabled:text-slate-500 ${
                                  !validation.isValidMerchant && !isSaved
                                    ? 'border-amber-300 bg-amber-50/40 text-amber-950 focus:ring-amber-500'
                                    : 'border-slate-200 bg-white text-slate-900 focus:ring-indigo-500'
                                }`}
                              />
                            </div>
                            {item.raw_merchant && item.raw_merchant !== item.merchant && (
                              <span className="text-[10px] text-slate-400 font-mono block truncate" title={`Verbatim OCR text: ${item.raw_merchant}`}>
                                OCR: "{item.raw_merchant}"
                              </span>
                            )}
                            {!validation.isValidMerchant && !isSaved && (
                              <div className="text-[10px] text-amber-700 font-medium flex items-center">
                                <AlertCircle className="w-2.5 h-2.5 mr-1 flex-shrink-0 text-amber-600" />
                                <span className="truncate" title={item.merchant_review_reason || 'Merchant name is uncertain — review extracted text'}>
                                  {item.merchant_review_reason || 'Merchant name is uncertain — review extracted text'}
                                </span>
                              </div>
                            )}
                          </div>
                        )}
                      </td>

                      {/* 4. Amount & Currency */}
                      <td className="py-3 px-3 align-middle">
                        {isQueued ? (
                          <div className="h-8 rounded-lg bg-slate-100 border border-slate-200 flex items-center px-2.5 text-slate-400 italic text-[11px]">
                            —
                          </div>
                        ) : isScanning ? (
                          <div className="h-8 rounded-lg bg-amber-50/50 border border-amber-100 flex items-center px-2.5 space-x-1 text-amber-700 text-[11px] animate-pulse">
                            <Loader2 className="w-3 h-3 animate-spin flex-shrink-0" />
                            <span>Detecting amount...</span>
                          </div>
                        ) : (
                          <div className="space-y-1">
                            <div className="relative flex items-center">
                              {item.currency && item.currency !== 'INR' ? (
                                <span
                                  className="absolute left-2 text-[10px] font-extrabold text-amber-800 bg-amber-100 px-1 py-0.2 rounded border border-amber-300"
                                  title={`Detected foreign currency: ${item.currency}`}
                                >
                                  {item.currency}
                                </span>
                              ) : (
                                <span className="absolute left-2.5 font-bold text-slate-400 text-xs pointer-events-none">
                                  ₹
                                </span>
                              )}
                              <input
                                type="number"
                                step="0.01"
                                min="0.01"
                                value={item.amount || ''}
                                disabled={isSaved}
                                onChange={(e) => onUpdateItem(item.id, { amount: e.target.value })}
                                placeholder="0.00"
                                className={`w-full ${item.currency && item.currency !== 'INR' ? 'pl-11' : 'pl-6'} pr-2 py-1.5 text-xs font-bold rounded-lg border transition-all focus:outline-hidden focus:ring-2 disabled:bg-slate-50 disabled:text-slate-500 ${
                                  (!validation.isValidAmount || !validation.isSafeCurrency) && !isSaved
                                    ? 'border-amber-300 bg-amber-50/40 text-amber-950 focus:ring-amber-500'
                                    : 'border-slate-200 bg-white text-slate-900 focus:ring-indigo-500'
                                }`}
                              />
                            </div>

                            {/* Raw extracted amount hint */}
                            {item.raw_amount && String(item.raw_amount).trim() !== String(item.amount).trim() && (
                              <span className="text-[10px] text-slate-400 font-mono block truncate" title={`Raw amount on document: ${item.raw_amount}`}>
                                Raw: {item.raw_amount}
                              </span>
                            )}

                            {/* Foreign currency guard & INR conversion prompt */}
                            {!validation.isSafeCurrency && !isSaved && (
                              <div className="text-[10px] text-amber-800 bg-amber-50/90 p-1.5 rounded-lg border border-amber-200 space-y-1">
                                <div className="flex items-start">
                                  <AlertCircle className="w-3 h-3 mr-1 text-amber-600 flex-shrink-0 mt-0.5" />
                                  <span className="leading-tight">
                                    {item.currency_review_reason || `Currency detected as ${item.currency} — this application stores INR only.`}
                                  </span>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => {
                                    const inrVal = window.prompt(
                                      `Enter INR equivalent for ${item.currency} ${item.amount || ''}:`,
                                      item.amount || ''
                                    );
                                    if (inrVal && !isNaN(parseFloat(inrVal)) && parseFloat(inrVal) > 0) {
                                      onUpdateItem(item.id, { currency: 'INR', amount: String(parseFloat(inrVal)) });
                                    }
                                  }}
                                  className="text-[10px] font-bold text-indigo-700 hover:text-indigo-900 underline cursor-pointer block"
                                >
                                  Convert / Enter INR Equivalent
                                </button>
                              </div>
                            )}

                            {/* Unreadable or zero amount warning */}
                            {!validation.isValidAmount && !isSaved && (
                              <div className="text-[10px] text-amber-700 font-medium flex items-center">
                                <AlertCircle className="w-2.5 h-2.5 mr-1 flex-shrink-0 text-amber-600" />
                                <span className="truncate" title={item.amount_review_reason || 'Amount could not be read — enter the amount manually'}>
                                  {item.amount_review_reason || 'Amount could not be read — enter the amount manually'}
                                </span>
                              </div>
                            )}
                          </div>
                        )}
                      </td>

                      {/* 5. Category */}
                      <td className="py-3 px-3 align-middle">
                        {isQueued ? (
                          <div className="h-8 rounded-lg bg-slate-100 border border-slate-200 flex items-center px-2.5 text-slate-400 italic text-[11px]">
                            —
                          </div>
                        ) : isScanning ? (
                          <div className="h-8 rounded-lg bg-slate-50 border border-slate-200 flex items-center px-2.5 text-slate-400 text-[11px]">
                            <Tag className="w-3 h-3 mr-1 animate-pulse" />
                            <span>Categorizing...</span>
                          </div>
                        ) : (
                          <div className="space-y-1">
                            <select
                              value={item.category || 'Miscellaneous'}
                              disabled={isSaved}
                              onChange={(e) => onUpdateItem(item.id, { category: e.target.value })}
                              className={`w-full py-1.5 px-2 text-xs font-semibold rounded-lg border focus:outline-hidden focus:ring-2 focus:ring-indigo-500 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed ${
                                CATEGORY_COLORS[item.category] || 'bg-white text-slate-800 border-slate-200'
                              }`}
                            >
                              {CATEGORIES.map((cat) => (
                                <option key={cat} value={cat} className="bg-white text-slate-800 font-medium">
                                  {cat}
                                </option>
                              ))}
                            </select>
                            {!validation.isValidCategory && !isSaved && (
                              <div className="text-[10px] text-amber-700 font-medium flex items-center">
                                <AlertCircle className="w-2.5 h-2.5 mr-1 flex-shrink-0 text-amber-600" />
                                <span className="truncate">Please confirm category</span>
                              </div>
                            )}
                          </div>
                        )}
                      </td>

                      {/* 6. Date */}
                      <td className="py-3 px-3 align-middle">
                        {isQueued ? (
                          <div className="h-8 rounded-lg bg-slate-100 border border-slate-200 flex items-center px-2.5 text-slate-400 italic text-[11px]">
                            —
                          </div>
                        ) : isScanning ? (
                          <div className="h-8 rounded-lg bg-slate-50 border border-slate-200 flex items-center px-2.5 text-slate-400 text-[11px]">
                            <Calendar className="w-3 h-3 mr-1 animate-pulse" />
                            <span>Date...</span>
                          </div>
                        ) : (
                          <div className="space-y-1">
                            <input
                              type="date"
                              value={item.expense_date || ''}
                              disabled={isSaved}
                              onChange={(e) => onUpdateItem(item.id, { expense_date: e.target.value })}
                              className={`w-full py-1.5 px-2 text-xs font-medium rounded-lg border transition-all focus:outline-hidden focus:ring-2 disabled:bg-slate-50 disabled:text-slate-500 cursor-pointer ${
                                !validation.isValidDate && !isSaved
                                  ? 'border-amber-300 bg-amber-50/40 text-amber-950 focus:ring-amber-500'
                                  : 'border-slate-200 bg-white text-slate-700 focus:ring-indigo-500'
                              }`}
                            />

                            {/* Raw extracted date hint */}
                            {item.raw_date && item.raw_date !== item.expense_date && (
                              <span className="text-[10px] text-slate-400 font-mono block truncate" title={`Verbatim date on document: ${item.raw_date}`}>
                                Raw: "{item.raw_date}"
                              </span>
                            )}

                            {/* Date uncertainty warnings & confirmation buttons */}
                            {!validation.isValidDate && !isSaved && (
                              item.date_status === 'inferred_year' ? (
                                <div className="text-[10px] text-amber-800 bg-amber-50/90 p-1.5 rounded-lg border border-amber-200 flex items-center justify-between gap-1">
                                  <span className="truncate leading-tight" title={item.date_review_reason}>
                                    Year inferred ({item.expense_date?.slice(0, 4) || '2026'}) — confirm year
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => onUpdateItem(item.id, { is_date_confirmed: true, date_status: 'confirmed' })}
                                    className="px-2 py-0.5 rounded bg-amber-600 hover:bg-amber-700 text-white font-bold text-[9px] flex-shrink-0 cursor-pointer"
                                  >
                                    Confirm
                                  </button>
                                </div>
                              ) : item.date_status === 'ambiguous' ? (
                                <div className="text-[10px] text-amber-800 bg-amber-50/90 p-1.5 rounded-lg border border-amber-200 flex items-center justify-between gap-1">
                                  <span className="truncate leading-tight" title={item.date_review_reason}>
                                    Date is ambiguous — confirm date
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => onUpdateItem(item.id, { is_date_confirmed: true, date_status: 'confirmed' })}
                                    className="px-2 py-0.5 rounded bg-amber-600 hover:bg-amber-700 text-white font-bold text-[9px] flex-shrink-0 cursor-pointer"
                                  >
                                    Confirm
                                  </button>
                                </div>
                              ) : (
                                <div className="text-[10px] text-amber-700 font-medium flex items-center">
                                  <AlertCircle className="w-2.5 h-2.5 mr-1 flex-shrink-0 text-amber-600" />
                                  <span className="truncate" title={item.date_review_reason || 'Date not found — enter the transaction date'}>
                                    {item.date_review_reason || 'Date not found — enter the transaction date'}
                                  </span>
                                </div>
                              )
                            )}
                          </div>
                        )}
                      </td>

                      {/* 7. Notes, Ref ID & Payment Status */}
                      <td className="py-3 px-3 align-middle">
                        {isQueued ? (
                          <div className="h-8 rounded-lg bg-slate-100 border border-slate-200 flex items-center px-2.5 text-slate-400 italic text-[11px]">
                            —
                          </div>
                        ) : isScanning ? (
                          <div className="h-8 rounded-lg bg-slate-50 border border-slate-200 flex items-center px-2.5 text-slate-400 text-[11px]">
                            <FileText className="w-3 h-3 mr-1 animate-pulse" />
                            <span>Notes...</span>
                          </div>
                        ) : (
                          <div className="space-y-1">
                            <input
                              type="text"
                              value={item.notes || ''}
                              disabled={isSaved}
                              onChange={(e) => onUpdateItem(item.id, { notes: e.target.value })}
                              placeholder="Memo or context"
                              className="w-full py-1.5 px-2 text-xs text-slate-600 bg-white border border-slate-200 rounded-lg focus:outline-hidden focus:ring-2 focus:ring-indigo-500 disabled:bg-slate-50 disabled:text-slate-400"
                            />
                            {item.reference_id && (
                              <span className="text-[10px] font-mono text-slate-400 block truncate" title={`Ref: ${item.reference_id}`}>
                                Ref: {item.reference_id}
                              </span>
                            )}
                            {/* Payment status alert (e.g. unpaid bill, quote, pending) */}
                            {!validation.isValidPaymentStatus && !isSaved && (
                              <div className="text-[10px] text-amber-800 bg-amber-50/90 p-1.5 rounded-lg border border-amber-200 flex items-center justify-between gap-1">
                                <div className="flex items-center min-w-0">
                                  <AlertCircle className="w-3 h-3 mr-1 text-amber-600 flex-shrink-0" />
                                  <span className="truncate leading-tight" title={item.payment_review_reason}>
                                    Status: {item.payment_status} (unpaid)
                                  </span>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => onUpdateItem(item.id, { payment_status: 'paid', is_payment_confirmed: true })}
                                  className="px-2 py-0.5 rounded bg-amber-600 hover:bg-amber-700 text-white font-bold text-[9px] flex-shrink-0 cursor-pointer"
                                  title="Confirm payment completed"
                                >
                                  Mark Paid
                                </button>
                              </div>
                            )}
                          </div>
                        )}
                      </td>

                      {/* 8. Row Save & Delete Action */}
                      <td className="py-3 px-3 align-middle text-center">
                        <div className="flex items-center justify-center space-x-1.5">
                          {isSaved ? (
                            <span className="inline-flex items-center px-2.5 py-1 rounded-lg text-xs font-bold text-emerald-800 bg-emerald-100 border border-emerald-300">
                              <Check className="w-3.5 h-3.5 mr-1" />
                              Saved ✓
                            </span>
                          ) : (
                            (!isQueued && !isScanning) && (
                              <button
                                type="button"
                                onClick={() => onSaveItem(item.id)}
                                disabled={isSaving || !validation.isReady}
                                title={
                                  !validation.isReady
                                    ? validation.reasons.join('; ')
                                    : 'Save this single expense'
                                }
                                className="inline-flex items-center px-3 py-1.5 rounded-lg text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-200 disabled:text-slate-400 disabled:cursor-not-allowed shadow-xs transition-all cursor-pointer"
                              >
                                {isSaving ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <>
                                    <Check className="w-3.5 h-3.5 mr-1" />
                                    Save
                                  </>
                                )}
                              </button>
                            )
                          )}

                          {!isSaved && (
                            <button
                              type="button"
                              onClick={() => onRemoveItem(item.id)}
                              title="Remove this row"
                              className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Bottom Footer Summary */}
        {items.length > 0 && (
          <div className="p-3.5 sm:p-4 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600">
            <div className="flex items-center space-x-2">
              <span className="font-semibold text-slate-900">{items.length} Transactions</span>
              <span>•</span>
              <span className="text-emerald-700 font-bold">{readyCount} Ready</span>
              {needsReviewCount > 0 && (
                <>
                  <span>•</span>
                  <span className="text-amber-700 font-semibold">{needsReviewCount} Incomplete</span>
                </>
              )}
              {savedCount > 0 && (
                <>
                  <span>•</span>
                  <span className="text-slate-700">{savedCount} Saved</span>
                </>
              )}
            </div>

            <div className="flex items-center space-x-3">
              <span className="font-extrabold text-slate-900 text-sm">
                Total: ₹{totalDetectedAmount.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
              </span>
              {readyCount > 0 && (
                <button
                  type="button"
                  onClick={onSaveAll}
                  disabled={isBatchSaving}
                  className="inline-flex items-center px-3.5 py-1.5 rounded-xl text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 disabled:cursor-not-allowed shadow-xs transition-colors cursor-pointer"
                >
                  {isBatchSaving ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" />
                      Saving...
                    </>
                  ) : (
                    <>
                      <CheckCheck className="w-3.5 h-3.5 mr-1" />
                      Save All Ready ({readyCount})
                    </>
                  )}
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Lightbox Modal for Receipt Full Preview & Evidence Inspection */}
      {lightboxItem && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="bg-white rounded-2xl max-w-3xl w-full max-h-[90vh] overflow-hidden shadow-2xl flex flex-col border border-slate-200">
            {/* Modal Header */}
            <div className="p-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <div className="flex items-center space-x-2">
                <h3 className="text-sm font-bold text-slate-900">
                  {lightboxItem.fileName || 'Original Document Evidence'}
                </h3>
                {lightboxItem.totalFromImage > 1 && (
                  <span className="text-[11px] font-bold text-indigo-700 bg-indigo-50 border border-indigo-200 px-2 py-0.5 rounded-full">
                    Transaction {lightboxItem.itemIndex} of {lightboxItem.totalFromImage}
                  </span>
                )}
                {lightboxItem.document_type && (
                  <span className="text-[11px] font-semibold text-slate-600 bg-slate-100 border border-slate-200 px-2 py-0.5 rounded-full capitalize">
                    {lightboxItem.document_type.replace('_', ' ')}
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => setLightboxItem(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200 transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-4 overflow-y-auto flex flex-col md:flex-row gap-4 items-center justify-center">
              <div className="max-w-md w-full bg-slate-100 rounded-xl overflow-hidden border border-slate-200 flex items-center justify-center">
                {lightboxItem.preview ? (
                  <img
                    src={lightboxItem.preview}
                    alt="Original receipt"
                    className="max-h-[60vh] w-auto object-contain"
                  />
                ) : (
                  <div className="p-12 text-slate-400 text-center">
                    <FileText className="w-12 h-12 mx-auto mb-2 text-slate-300" />
                    <p className="text-xs">No image preview (manual entry)</p>
                  </div>
                )}
              </div>

              {/* Data Summary Card beside image */}
              <div className="flex-1 w-full space-y-3 bg-slate-50 p-4 rounded-xl border border-slate-200 text-xs">
                <h4 className="font-bold text-slate-800 text-sm border-b border-slate-200 pb-2">
                  Extracted Financial Evidence
                </h4>
                <div className="space-y-2">
                  <div>
                    <span className="text-slate-500 font-medium block">Merchant / Payee:</span>
                    <span className="text-sm font-bold text-slate-900">
                      {lightboxItem.merchant || '—'}
                    </span>
                    {lightboxItem.raw_merchant && lightboxItem.raw_merchant !== lightboxItem.merchant && (
                      <span className="text-[10px] text-slate-400 font-mono block">
                        Raw OCR: "{lightboxItem.raw_merchant}"
                      </span>
                    )}
                  </div>

                  <div>
                    <span className="text-slate-500 font-medium block">Amount & Currency:</span>
                    <span className="text-base font-extrabold text-emerald-600">
                      {lightboxItem.currency && lightboxItem.currency !== 'INR' ? `${lightboxItem.currency} ` : '₹'}
                      {parseFloat(lightboxItem.amount || 0).toLocaleString('en-IN', {
                        minimumFractionDigits: 2,
                      })}
                    </span>
                    {lightboxItem.raw_amount && (
                      <span className="text-[10px] text-slate-400 font-mono block">
                        Raw text: {lightboxItem.raw_amount}
                      </span>
                    )}
                  </div>

                  {/* Subtotal & Tax breakdown if available */}
                  {(lightboxItem.subtotal !== null || lightboxItem.tax !== null) && (
                    <div className="bg-white p-2 rounded-lg border border-slate-200 text-[11px] space-y-1">
                      {lightboxItem.subtotal !== null && (
                        <div className="flex justify-between text-slate-600">
                          <span>Subtotal:</span>
                          <span className="font-semibold">₹{lightboxItem.subtotal}</span>
                        </div>
                      )}
                      {lightboxItem.tax !== null && (
                        <div className="flex justify-between text-slate-600">
                          <span>Tax:</span>
                          <span className="font-semibold">₹{lightboxItem.tax}</span>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Line items summary if available */}
                  {lightboxItem.line_items_summary && (
                    <div>
                      <span className="text-slate-500 font-medium block">Items Summary:</span>
                      <span className="text-slate-700 font-medium">
                        {lightboxItem.line_items_summary}
                      </span>
                    </div>
                  )}

                  <div>
                    <span className="text-slate-500 font-medium block">Category:</span>
                    <span
                      className={`inline-block px-2 py-0.5 rounded font-semibold ${
                        CATEGORY_COLORS[lightboxItem.category] || 'bg-slate-200'
                      }`}
                    >
                      {lightboxItem.category || 'Miscellaneous'}
                    </span>
                  </div>

                  <div>
                    <span className="text-slate-500 font-medium block">Date:</span>
                    <span className="text-slate-800 font-medium">
                      {lightboxItem.expense_date || '—'}
                    </span>
                    {lightboxItem.raw_date && (
                      <span className="text-[10px] text-slate-400 font-mono block">
                        Raw date: "{lightboxItem.raw_date}"
                      </span>
                    )}
                  </div>

                  <div>
                    <span className="text-slate-500 font-medium block">Payment Status:</span>
                    <span className="font-semibold text-slate-800 capitalize">
                      {lightboxItem.payment_status || 'paid'}
                    </span>
                  </div>

                  {lightboxItem.reference_id && (
                    <div>
                      <span className="text-slate-500 font-medium block">Reference ID:</span>
                      <span className="text-slate-700 font-mono text-[11px]">
                        {lightboxItem.reference_id}
                      </span>
                    </div>
                  )}

                  <div>
                    <span className="text-slate-500 font-medium block">Review Status:</span>
                    <span className="font-bold uppercase tracking-wider text-[10px] text-indigo-700">
                      {lightboxItem.saved ? 'Saved ✓' : lightboxItem.status}
                    </span>
                  </div>
                </div>

                <div className="pt-2">
                  <button
                    type="button"
                    onClick={() => setLightboxItem(null)}
                    className="w-full py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg font-semibold transition-colors cursor-pointer"
                  >
                    Done Reviewing
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default BatchReceiptScannerTable;
