import React, { useState, useEffect, useMemo } from 'react';
import {
  X,
  Receipt,
  Image as ImageIcon,
  Split,
  Calendar,
  Store,
  Tag,
  CheckCircle2,
  AlertTriangle,
  RotateCcw,
  Plus,
  Trash2,
  ZoomIn,
  ZoomOut,
  Maximize2,
  HelpCircle,
  FileText,
  DollarSign,
  ArrowLeft,
  Sparkles,
  ShieldCheck,
} from 'lucide-react';
import { expenseService } from '../services/api.js';
import { useToast } from './Toast.jsx';

const CATEGORIES = [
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

const CATEGORY_COLORS = {
  'Housing': 'bg-indigo-50 text-indigo-700 border-indigo-200',
  'Transportation': 'bg-sky-50 text-sky-700 border-sky-200',
  'Food & Dining': 'bg-emerald-50 text-emerald-700 border-emerald-200',
  'Utilities': 'bg-amber-50 text-amber-700 border-amber-200',
  'Entertainment': 'bg-pink-50 text-pink-700 border-pink-200',
  'Healthcare': 'bg-rose-50 text-rose-700 border-rose-200',
  'Shopping': 'bg-purple-50 text-purple-700 border-purple-200',
  'Personal Care': 'bg-teal-50 text-teal-700 border-teal-200',
  'Miscellaneous': 'bg-slate-100 text-slate-700 border-slate-200',
};

/**
 * Suggest a category based on product/item keywords without claiming it as an immutable fact.
 */
const suggestCategoryFromText = (text = '') => {
  const lower = text.toLowerCase();
  if (/milk|bread|egg|rice|sugar|tea|coffee|cafe|restaurant|burger|pizza|dosa|biryani|meal|food|dinner|lunch|snack|fruit|vegetable|veg|curry|bakery|flour|oil|butter|cheese|paneer|chicken|meat|fish|grocer/i.test(lower)) {
    return 'Food & Dining';
  }
  if (/shampoo|soap|toothpaste|brush|lotion|cream|hair|salon|spa|cosmetic|groom|deodorant|perfume|skin|shaver|shave/i.test(lower)) {
    return 'Personal Care';
  }
  if (/uber|ola|metro|bus|train|ticket|flight|toll|parking|petrol|diesel|fuel|auto|fare|cab|transport/i.test(lower)) {
    return 'Transportation';
  }
  if (/medicine|pharmacy|tablet|syrup|capsule|doctor|clinic|hospital|health|lab|diagnostic|dental|bandage|ointment/i.test(lower)) {
    return 'Healthcare';
  }
  if (/electric|water|gas|wifi|internet|broadband|recharge|dth|cylinder|power|utility/i.test(lower)) {
    return 'Utilities';
  }
  if (/shirt|pant|jeans|cloth|shoes|footwear|dress|t-shirt|saree|bag|electronics|phone|laptop|cable|charger|apparel/i.test(lower)) {
    return 'Shopping';
  }
  if (/movie|cinema|netflix|prime|theatre|concert|game|gaming|bowling|amusement|show|ticket/i.test(lower)) {
    return 'Entertainment';
  }
  if (/rent|maintenance|society|flat|apartment|housing/i.test(lower)) {
    return 'Housing';
  }
  return 'Miscellaneous';
};

export const DigitalReceiptModal = ({
  expense,
  isOpen,
  onClose,
  onExpenseUpdated,
}) => {
  const [activeTab, setActiveTab] = useState('receipt'); // 'receipt' | 'image' | 'split'
  const [fullExpense, setFullExpense] = useState(expense);
  const [loadingDetails, setLoadingDetails] = useState(false);

  // Split management state
  const [splitAllocations, setSplitAllocations] = useState([]);
  const [savingSplits, setSavingSplits] = useState(false);
  const [revertingSplits, setRevertingSplits] = useState(false);
  const [splitError, setSplitError] = useState('');

  // Image viewer zoom
  const [imageZoom, setImageZoom] = useState(1);

  const { success: toastSuccess, error: toastError } = useToast();

  // Load fresh expense details and splits whenever opened
  useEffect(() => {
    if (!isOpen || !expense?.id) return;
    setActiveTab('receipt');
    setSplitError('');
    setImageZoom(1);

    const fetchDetails = async () => {
      setLoadingDetails(true);
      try {
        const res = await expenseService.getExpenseById(expense.id);
        const data = res.data;
        setFullExpense(data);

        // Initialize splits
        if (data.is_split && Array.isArray(data.splits) && data.splits.length > 0) {
          setSplitAllocations(
            data.splits.map((s, idx) => ({
              id: s.id || `split_${idx}`,
              category: s.category,
              amount: String(s.amount),
              description: s.description || '',
            }))
          );
        } else {
          // For unsplit expenses, initialize with an empty allocation set.
          // Do not fabricate arbitrary 60%/40% splits or synthetic categories.
          setSplitAllocations([]);
        }
      } catch (err) {
        console.warn('Could not fetch updated expense details:', err);
        setFullExpense(expense);
      } finally {
        setLoadingDetails(false);
      }
    };

    fetchDetails();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, expense?.id]);

  // Derived receipt metadata
  const receiptData = useMemo(() => {
    if (!fullExpense) return null;
    let data = fullExpense.receipt_data;
    if (typeof data === 'string') {
      try {
        data = JSON.parse(data);
      } catch (_) {
        data = null;
      }
    }
    return data || {};
  }, [fullExpense]);

  const rawLineItems = useMemo(() => {
    if (Array.isArray(receiptData?.line_items) && receiptData.line_items.length > 0) {
      return receiptData.line_items;
    }
    return [];
  }, [receiptData]);

  // Reconciliation calculations
  const originalTotal = Number(fullExpense?.amount) || 0;
  const currentAllocatedTotal = useMemo(() => {
    return splitAllocations.reduce((acc, curr) => {
      const val = parseFloat(curr.amount);
      return acc + (isNaN(val) ? 0 : val);
    }, 0);
  }, [splitAllocations]);

  const discrepancy = useMemo(() => {
    return Number((currentAllocatedTotal - originalTotal).toFixed(2));
  }, [currentAllocatedTotal, originalTotal]);

  const isReconciled = Math.abs(discrepancy) < 0.01;

  if (!isOpen || !fullExpense) return null;

  // Split row operations
  const handleAddSplitRow = () => {
    const unallocated = Math.max(0, originalTotal - currentAllocatedTotal);
    setSplitAllocations((prev) => [
      ...prev,
      {
        id: `split_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        category: fullExpense?.category || 'Food & Dining',
        amount: unallocated > 0 ? unallocated.toFixed(2) : '0.00',
        description: '',
      },
    ]);
  };

  const handleRemoveSplitRow = (id) => {
    if (splitAllocations.length <= 1) {
      toastError('At least 1 category allocation is required.');
      return;
    }
    setSplitAllocations((prev) => prev.filter((s) => s.id !== id));
  };

  const handleUpdateSplitRow = (id, field, value) => {
    setSplitAllocations((prev) =>
      prev.map((s) => (s.id === id ? { ...s, [field]: value } : s))
    );
    setSplitError('');
  };

  // Populate split allocations from verified receipt line items
  const handlePopulateFromLineItems = () => {
    if (rawLineItems.length === 0) {
      toastError('No itemized product lines found on this receipt.');
      return;
    }

    // Group items by suggested category
    const catMap = {};
    rawLineItems.forEach((item) => {
      const cat = item.category_hint || suggestCategoryFromText(item.description);
      const amt = typeof item.amount === 'number' && item.amount > 0 ? item.amount : 0;
      if (!catMap[cat]) {
        catMap[cat] = {
          category: cat,
          amount: 0,
          items: [],
        };
      }
      catMap[cat].amount += amt;
      catMap[cat].items.push(item.description);
    });

    const itemsTotal = Object.values(catMap).reduce((sum, g) => sum + g.amount, 0);
    const taxOrDiff = Number((originalTotal - itemsTotal).toFixed(2));
    const isSingleCategory = Object.keys(catMap).length === 1;

    const newSplits = Object.values(catMap).map((group, idx) => {
      // If all line items belong to a single category (like KFC with 8 Food & Dining items),
      // the verified tax/rounding on this single-category purchase naturally belongs to that same category.
      const finalAmount = isSingleCategory && taxOrDiff > 0
        ? Number((group.amount + taxOrDiff).toFixed(2))
        : group.amount;

      const desc = group.items.slice(0, 3).join(', ') +
        (group.items.length > 3 ? '...' : '') +
        (isSingleCategory && taxOrDiff > 0 ? ` (incl. verified tax ₹${taxOrDiff.toFixed(2)})` : '');

      return {
        id: `li_split_${idx}`,
        category: group.category,
        amount: finalAmount.toFixed(2),
        description: desc,
      };
    });

    // For multi-category receipts with a remaining tax/rounding difference,
    // add an explicit adjustment row instead of silently distorting item prices
    if (newSplits.length > 1 && taxOrDiff > 0) {
      newSplits.push({
        id: 'li_split_tax_adj',
        category: fullExpense.category || 'Miscellaneous',
        amount: taxOrDiff.toFixed(2),
        description: `Verified tax and adjustments (₹${taxOrDiff.toFixed(2)})`,
      });
    }

    setSplitAllocations(newSplits);
    toastSuccess('Allocations populated from verified line items. Please review.');
  };

  // Save Split Allocations
  const handleSaveSplits = async () => {
    setSplitError('');

    if (splitAllocations.length < 1) {
      setSplitError('Please provide at least one category allocation.');
      return;
    }

    for (const alloc of splitAllocations) {
      const amt = parseFloat(alloc.amount);
      if (isNaN(amt) || amt <= 0) {
        setSplitError(`Allocation for "${alloc.category}" must be greater than ₹0.`);
        return;
      }
    }

    if (!isReconciled) {
      const diffStr = Math.abs(discrepancy).toFixed(2);
      setSplitError(
        discrepancy > 0
          ? `Over-allocated by ₹${diffStr}. Allocations must match original transaction total of ₹${originalTotal.toFixed(2)}.`
          : `Under-allocated by ₹${diffStr}. Remaining unallocated spending must be assigned.`
      );
      return;
    }

    setSavingSplits(true);
    try {
      const payload = splitAllocations.map((a) => ({
        category: a.category,
        amount: parseFloat(a.amount),
        description: a.description?.trim() || null,
      }));

      const response = await expenseService.splitExpense(fullExpense.id, payload);
      setFullExpense(response.data);
      toastSuccess(`Transaction split into ${payload.length} categories successfully!`);
      setActiveTab('receipt');
      if (onExpenseUpdated) onExpenseUpdated(response.data);
    } catch (err) {
      const msg = err.response?.data?.error || err.message || 'Failed to save category splits.';
      setSplitError(msg);
      toastError(msg);
    } finally {
      setSavingSplits(false);
    }
  };

  // Revert Split back to single original category
  const handleRevertSplit = async () => {
    const confirmRevert = window.confirm(
      'Are you sure you want to revert this category split? The transaction will be restored to its single original category.'
    );
    if (!confirmRevert) return;

    setRevertingSplits(true);
    try {
      const response = await expenseService.revertExpenseSplit(fullExpense.id);
      setFullExpense(response.data);
      toastSuccess('Category split reverted. Restored to original single expense.');
      setActiveTab('receipt');
      if (onExpenseUpdated) onExpenseUpdated(response.data);
    } catch (err) {
      const msg = err.response?.data?.error || err.message || 'Failed to revert category split.';
      toastError(msg);
    } finally {
      setRevertingSplits(false);
    }
  };

  const hasReceiptImage = Boolean(fullExpense.receipt_image || receiptData?.receipt_image);
  const receiptImage =
    fullExpense.receipt_image && fullExpense.receipt_image !== 'attached'
      ? fullExpense.receipt_image
      : receiptData?.receipt_image && receiptData.receipt_image !== 'attached'
      ? receiptData.receipt_image
      : null;

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4 animate-in fade-in duration-200">
      <div className="bg-white rounded-2xl max-w-2xl w-full shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[92vh]">
        {/* Top App Modal Header */}
        <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200/80 flex items-center justify-between">
          <div className="flex items-center space-x-2.5">
            <div className="w-8 h-8 rounded-lg bg-indigo-50 border border-indigo-100 flex items-center justify-center text-indigo-600">
              <Receipt className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                Digital Receipt
                {fullExpense.is_split && (
                  <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-purple-50 text-purple-700 border border-purple-200">
                    <Split className="w-2.5 h-2.5 mr-1" />
                    Split ({fullExpense.splits?.length || splitAllocations.length})
                  </span>
                )}
              </h3>
              <p className="text-[11px] text-slate-500">Transaction #{fullExpense.id?.slice(0, 8)}</p>
            </div>
          </div>

          {/* Navigation Pill Tabs */}
          <div className="flex items-center bg-slate-200/70 p-0.5 rounded-lg text-xs font-semibold">
            <button
              type="button"
              onClick={() => setActiveTab('receipt')}
              className={`px-3 py-1.5 rounded-md transition-all ${
                activeTab === 'receipt'
                  ? 'bg-white text-indigo-600 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Receipt
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('split')}
              className={`px-3 py-1.5 rounded-md transition-all flex items-center gap-1 ${
                activeTab === 'split'
                  ? 'bg-white text-indigo-600 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Split className="w-3 h-3" />
              Split Categories
            </button>
            {hasReceiptImage && (
              <button
                type="button"
                onClick={() => setActiveTab('image')}
                className={`px-3 py-1.5 rounded-md transition-all flex items-center gap-1 ${
                  activeTab === 'image'
                    ? 'bg-white text-indigo-600 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <ImageIcon className="w-3 h-3" />
                Original Image
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/50 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Modal Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 bg-slate-100/60">
          {/* TAB 1: DIGITAL FORMATTED RECEIPT */}
          {activeTab === 'receipt' && (
            <div className="max-w-md mx-auto bg-white rounded-xl shadow-xs border border-slate-200/90 p-6 relative overflow-hidden font-sans">
              {/* Receipt Top Header */}
              <div className="text-center pb-5 border-b border-dashed border-slate-200">
                <div className="w-10 h-10 rounded-full bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-700 mx-auto mb-2">
                  <Store className="w-5 h-5" />
                </div>
                <h2 className="text-lg font-extrabold text-slate-900 tracking-tight uppercase">
                  {fullExpense.merchant}
                </h2>
                <div className="flex items-center justify-center space-x-2 text-xs text-slate-500 mt-1">
                  <span className="flex items-center">
                    <Calendar className="w-3 h-3 mr-1 text-slate-400" />
                    {fullExpense.expense_date}
                  </span>
                  <span>•</span>
                  <span className="capitalize">{receiptData.document_type || 'Receipt'}</span>
                </div>
                {receiptData.reference_id && (
                  <p className="text-[11px] font-mono text-slate-400 mt-1">
                    REF: {receiptData.reference_id}
                  </p>
                )}
              </div>

              {/* Line Items Table (if available) */}
              {rawLineItems.length > 0 ? (
                <div className="py-4 border-b border-dashed border-slate-200">
                  <div className="text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-2.5">
                    Itemized Purchases ({rawLineItems.length})
                  </div>
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="text-slate-400 border-b border-slate-100 pb-1 text-left">
                        <th className="font-semibold pb-1">Item</th>
                        <th className="font-semibold text-center pb-1 w-12">Qty</th>
                        <th className="font-semibold text-right pb-1">Amount</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {rawLineItems.map((item, idx) => (
                        <tr key={idx} className="text-slate-700">
                          <td className="py-2 pr-2">
                            <div className="font-medium text-slate-900">{item.description}</div>
                            {item.category_hint && (
                              <div className="text-[10px] text-slate-400 flex items-center gap-1">
                                <Tag className="w-2.5 h-2.5" />
                                {item.category_hint}
                              </div>
                            )}
                          </td>
                          <td className="py-2 text-center text-slate-500">
                            {item.quantity !== null && item.quantity !== undefined ? item.quantity : '1'}
                          </td>
                          <td className="py-2 text-right font-semibold text-slate-900 whitespace-nowrap">
                            {item.amount !== null && item.amount !== undefined ? (
                              `₹${Number(item.amount).toFixed(2)}`
                            ) : (
                              <span className="text-slate-400 italic font-normal">Included</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="py-4 border-b border-dashed border-slate-200 text-center">
                  <p className="text-xs text-slate-400 italic">
                    Single expense transaction recorded without itemized product lines.
                  </p>
                </div>
              )}

              {/* Financial Breakdown (Subtotal, Tax, Total) */}
              <div className="py-4 space-y-1.5 text-xs text-slate-600 border-b border-slate-200">
                {receiptData.subtotal !== null && receiptData.subtotal !== undefined && (
                  <div className="flex justify-between">
                    <span>Subtotal</span>
                    <span>₹{Number(receiptData.subtotal).toFixed(2)}</span>
                  </div>
                )}
                {receiptData.tax !== null && receiptData.tax !== undefined && (
                  <div className="flex justify-between">
                    <span>Tax / GST</span>
                    <span>₹{Number(receiptData.tax).toFixed(2)}</span>
                  </div>
                )}
                <div className="flex justify-between text-base font-extrabold text-slate-900 pt-2 border-t border-slate-200">
                  <span>Grand Total</span>
                  <span className="text-indigo-600">
                    ₹{Number(fullExpense.amount).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </span>
                </div>
              </div>

              {/* Category Allocation View */}
              <div className="pt-4">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                    {fullExpense.is_split ? 'Split Categories' : 'Expense Category'}
                  </span>
                  <button
                    type="button"
                    onClick={() => setActiveTab('split')}
                    className="text-xs text-indigo-600 hover:text-indigo-700 font-semibold flex items-center gap-1"
                  >
                    <Split className="w-3 h-3" />
                    {fullExpense.is_split ? 'Edit Splits' : 'Split Category'}
                  </button>
                </div>

                {fullExpense.is_split && Array.isArray(fullExpense.splits) && fullExpense.splits.length > 0 ? (
                  <div className="space-y-1.5 bg-slate-50 p-2.5 rounded-lg border border-slate-200/70">
                    {fullExpense.splits.map((s, idx) => {
                      const badgeClass = CATEGORY_COLORS[s.category] || 'bg-slate-100 text-slate-700 border-slate-200';
                      return (
                        <div key={idx} className="flex items-center justify-between text-xs">
                          <div className="flex items-center space-x-1.5 min-w-0">
                            <span className={`px-2 py-0.5 rounded-md font-semibold text-[10px] border ${badgeClass}`}>
                              {s.category}
                            </span>
                            {s.description && (
                              <span className="text-slate-500 truncate text-[11px]">{s.description}</span>
                            )}
                          </div>
                          <span className="font-bold text-slate-900 ml-2">
                            ₹{Number(s.amount).toFixed(2)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="flex items-center justify-between bg-slate-50 p-2.5 rounded-lg border border-slate-200/70 text-xs">
                    <span className={`px-2.5 py-1 rounded-md font-semibold text-xs border ${CATEGORY_COLORS[fullExpense.category] || 'bg-slate-100'}`}>
                      {fullExpense.category}
                    </span>
                    <span className="font-extrabold text-slate-900">
                      ₹{Number(fullExpense.amount).toFixed(2)}
                    </span>
                  </div>
                )}
              </div>

              {/* Notes */}
              {fullExpense.notes && (
                <div className="mt-4 pt-3 border-t border-dashed border-slate-200 text-xs text-slate-500 flex items-start gap-1.5">
                  <FileText className="w-3.5 h-3.5 text-slate-400 mt-0.5 flex-shrink-0" />
                  <span>{fullExpense.notes}</span>
                </div>
              )}

              {/* Action Buttons inside receipt card */}
              <div className="mt-6 pt-4 border-t border-slate-200 flex items-center justify-between gap-2">
                {receiptImage ? (
                  <button
                    type="button"
                    onClick={() => setActiveTab('image')}
                    className="inline-flex items-center px-3 py-1.5 text-xs font-semibold rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 transition-colors"
                  >
                    <ImageIcon className="w-3.5 h-3.5 mr-1.5 text-slate-500" />
                    View Original Receipt
                  </button>
                ) : (
                  <span className="text-[11px] text-slate-400 italic">No receipt image attached</span>
                )}

                <button
                  type="button"
                  onClick={() => setActiveTab('split')}
                  className="inline-flex items-center px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white transition-colors shadow-2xs"
                >
                  <Split className="w-3.5 h-3.5 mr-1.5" />
                  {fullExpense.is_split ? 'Manage Split' : 'Split into Categories'}
                </button>
              </div>
            </div>
          )}

          {/* TAB 2: ORIGINAL RECEIPT IMAGE */}
          {activeTab === 'image' && (
            <div className="bg-slate-900 rounded-xl p-4 flex flex-col items-center justify-center min-h-[420px] relative overflow-hidden">
              {loadingDetails && !receiptImage ? (
                <div className="flex flex-col items-center justify-center py-16 text-slate-400">
                  <div className="w-8 h-8 border-2 border-indigo-500 border-t-transparent rounded-full animate-spin mb-3" />
                  <p className="text-xs">Loading original receipt image...</p>
                </div>
              ) : receiptImage ? (
                <>
                  {/* Zoom Toolbar */}
                  <div className="absolute top-4 right-4 z-10 flex items-center space-x-1.5 bg-slate-800/90 backdrop-blur-sm p-1.5 rounded-lg border border-slate-700 text-white">
                    <button
                      type="button"
                      onClick={() => setImageZoom((z) => Math.max(0.5, z - 0.25))}
                      className="p-1 hover:bg-slate-700 rounded transition-colors"
                      title="Zoom Out"
                    >
                      <ZoomOut className="w-4 h-4" />
                    </button>
                    <span className="text-xs font-mono px-1">{Math.round(imageZoom * 100)}%</span>
                    <button
                      type="button"
                      onClick={() => setImageZoom((z) => Math.min(3, z + 0.25))}
                      className="p-1 hover:bg-slate-700 rounded transition-colors"
                      title="Zoom In"
                    >
                      <ZoomIn className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setImageZoom(1)}
                      className="p-1 hover:bg-slate-700 rounded transition-colors"
                      title="Reset Zoom"
                    >
                      <RotateCcw className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="overflow-auto max-h-[60vh] max-w-full flex items-center justify-center p-2">
                    <img
                      src={receiptImage}
                      alt="Original receipt"
                      style={{ transform: `scale(${imageZoom})`, transformOrigin: 'center' }}
                      className="max-h-[55vh] object-contain rounded-lg shadow-lg transition-transform duration-150"
                    />
                  </div>

                  <div className="mt-4 flex items-center justify-between w-full text-xs text-slate-400 px-2">
                    <span>Uploaded receipt evidence</span>
                    <button
                      type="button"
                      onClick={() => setActiveTab('receipt')}
                      className="text-indigo-400 hover:text-indigo-300 font-semibold flex items-center gap-1"
                    >
                      <ArrowLeft className="w-3.5 h-3.5" />
                      Back to Digital Receipt
                    </button>
                  </div>
                </>
              ) : (
                <div className="text-center py-12 text-slate-400">
                  <ImageIcon className="w-12 h-12 mx-auto mb-2 opacity-50" />
                  <p className="text-sm font-semibold text-slate-300">No original receipt image stored</p>
                  <p className="text-xs text-slate-500 mt-1 max-w-sm">
                    This expense was either logged manually or saved without an image file.
                  </p>
                  <button
                    type="button"
                    onClick={() => setActiveTab('receipt')}
                    className="mt-4 px-4 py-2 text-xs font-semibold text-indigo-400 hover:text-indigo-300 bg-slate-800 rounded-lg"
                  >
                    View Digital Receipt
                  </button>
                </div>
              )}
            </div>
          )}

          {/* TAB 3: CATEGORY SPLITTING STUDIO */}
          {activeTab === 'split' && (
            <div className="bg-white rounded-xl shadow-xs border border-slate-200 p-5 space-y-5">
              {/* Splitting Intro */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100">
                <div>
                  <h4 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                    <Split className="w-4 h-4 text-indigo-600" />
                    Split Transaction Spending
                  </h4>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Allocate parts of this ₹{originalTotal.toFixed(2)} purchase across multiple expense categories.
                  </p>
                </div>

                {rawLineItems.length > 0 && (
                  <button
                    type="button"
                    onClick={handlePopulateFromLineItems}
                    className="inline-flex items-center px-3 py-1.5 text-xs font-semibold rounded-lg bg-purple-50 text-purple-700 hover:bg-purple-100 border border-purple-200 transition-colors shadow-2xs self-start sm:self-auto"
                  >
                    <Sparkles className="w-3.5 h-3.5 mr-1 text-purple-600" />
                    Populate from Line Items
                  </button>
                )}
              </div>

              {/* Allocation Reconciliation Status Card */}
              <div
                className={`p-3.5 rounded-xl border flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 ${
                  isReconciled
                    ? 'bg-emerald-50/80 border-emerald-200 text-emerald-900'
                    : 'bg-amber-50/80 border-amber-200 text-amber-900'
                }`}
              >
                <div className="flex items-center space-x-2.5">
                  {isReconciled ? (
                    <CheckCircle2 className="w-5 h-5 text-emerald-600 flex-shrink-0" />
                  ) : (
                    <AlertTriangle className="w-5 h-5 text-amber-600 flex-shrink-0" />
                  )}
                  <div>
                    <div className="text-xs font-bold">
                      {isReconciled ? 'Allocations Perfectly Reconciled' : 'Unreconciled Allocation Discrepancy'}
                    </div>
                    <div className="text-[11px] opacity-90 mt-0.5">
                      {isReconciled
                        ? 'Total split sum equals the transaction total exactly.'
                        : discrepancy > 0
                        ? `Overallocated by ₹${discrepancy.toFixed(2)}. Adjust amounts to reconcile.`
                        : `Remaining unassigned: ₹${Math.abs(discrepancy).toFixed(2)}. Total must match exactly.`}
                    </div>
                  </div>
                </div>

                <div className="flex items-center space-x-4 text-xs font-mono self-end sm:self-auto">
                  <div>
                    <span className="text-[10px] uppercase text-slate-500 block">Original</span>
                    <span className="font-bold text-slate-900">₹{originalTotal.toFixed(2)}</span>
                  </div>
                  <div>
                    <span className="text-[10px] uppercase text-slate-500 block">Allocated</span>
                    <span className={`font-bold ${isReconciled ? 'text-emerald-700' : 'text-amber-700'}`}>
                      ₹{currentAllocatedTotal.toFixed(2)}
                    </span>
                  </div>
                </div>
              </div>

              {/* Split Rows Editor */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-700">Categories & Amounts</span>
                  <button
                    type="button"
                    onClick={handleAddSplitRow}
                    className="inline-flex items-center px-2.5 py-1 text-xs font-semibold text-indigo-600 hover:text-indigo-700 hover:bg-indigo-50 rounded-lg transition-colors border border-indigo-200"
                  >
                    <Plus className="w-3.5 h-3.5 mr-1" />
                    Add Category
                  </button>
                </div>

                {splitAllocations.length === 0 ? (
                  <div className="text-center py-8 px-4 border-2 border-dashed border-slate-200 rounded-xl bg-slate-50/50">
                    <div className="w-10 h-10 rounded-full bg-indigo-50 text-indigo-600 flex items-center justify-center mx-auto mb-2.5">
                      <Split className="w-5 h-5" />
                    </div>
                    <h5 className="text-xs font-bold text-slate-800">No Category Allocations Added Yet</h5>
                    <p className="text-[11px] text-slate-500 max-w-md mx-auto mt-1 mb-4">
                      {rawLineItems.length > 0
                        ? `This receipt contains ${rawLineItems.length} extracted line items. You can populate allocations automatically from those items, or add categories manually.`
                        : 'Allocate verified portions of this transaction total across different expense categories.'}
                    </p>
                    <div className="flex flex-wrap items-center justify-center gap-2">
                      {rawLineItems.length > 0 && (
                        <button
                          type="button"
                          onClick={handlePopulateFromLineItems}
                          className="inline-flex items-center px-3 py-1.5 text-xs font-semibold rounded-lg bg-purple-600 text-white hover:bg-purple-700 transition-colors shadow-2xs"
                        >
                          <Sparkles className="w-3.5 h-3.5 mr-1.5" />
                          Populate from Line Items
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={handleAddSplitRow}
                        className="inline-flex items-center px-3 py-1.5 text-xs font-semibold rounded-lg bg-white border border-slate-300 text-slate-700 hover:bg-slate-50 transition-colors"
                      >
                        <Plus className="w-3.5 h-3.5 mr-1.5 text-slate-500" />
                        Add Category Manually
                      </button>
                    </div>
                  </div>
                ) : (
                  splitAllocations.map((alloc) => (
                    <div
                      key={alloc.id}
                      className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 p-3 rounded-xl bg-slate-50/90 border border-slate-200/80"
                    >
                      {/* Category Selector */}
                      <div className="w-full sm:w-44 flex-shrink-0">
                        <select
                          value={alloc.category}
                          onChange={(e) => handleUpdateSplitRow(alloc.id, 'category', e.target.value)}
                          className="w-full text-xs font-semibold px-2.5 py-2 rounded-lg border border-slate-300 bg-white text-slate-900 focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-hidden"
                        >
                          {CATEGORIES.map((cat) => (
                            <option key={cat} value={cat}>
                              {cat}
                            </option>
                          ))}
                        </select>
                      </div>

                      {/* Amount Input */}
                      <div className="relative w-full sm:w-36 flex-shrink-0">
                        <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-slate-400 font-semibold">
                          ₹
                        </span>
                        <input
                          type="number"
                          step="0.01"
                          min="0.01"
                          value={alloc.amount}
                          onChange={(e) => handleUpdateSplitRow(alloc.id, 'amount', e.target.value)}
                          placeholder="0.00"
                          className="w-full text-xs font-bold pl-6 pr-2.5 py-2 rounded-lg border border-slate-300 bg-white text-slate-900 focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-hidden"
                        />
                      </div>

                      {/* Description / Sub-note */}
                      <div className="flex-1 min-w-0">
                        <input
                          type="text"
                          value={alloc.description}
                          onChange={(e) => handleUpdateSplitRow(alloc.id, 'description', e.target.value)}
                          placeholder="Portion note (e.g. Groceries, Toiletries)"
                          className="w-full text-xs px-2.5 py-2 rounded-lg border border-slate-300 bg-white text-slate-900 focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-hidden"
                        />
                      </div>

                      {/* Delete Split Row */}
                      <button
                        type="button"
                        disabled={splitAllocations.length <= 1}
                        onClick={() => handleRemoveSplitRow(alloc.id)}
                        className="p-2 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors disabled:opacity-30 disabled:cursor-not-allowed self-end sm:self-auto"
                        title={splitAllocations.length <= 1 ? 'At least 1 allocation is required' : 'Remove category'}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))
                )}
              </div>

              {/* Error Alert */}
              {splitError && (
                <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-700 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-rose-600 flex-shrink-0 mt-0.5" />
                  <span>{splitError}</span>
                </div>
              )}

              {/* Split Actions Footer */}
              <div className="pt-4 border-t border-slate-100 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
                {fullExpense.is_split ? (
                  <button
                    type="button"
                    disabled={revertingSplits}
                    onClick={handleRevertSplit}
                    className="inline-flex items-center justify-center px-3.5 py-2 text-xs font-semibold rounded-lg text-rose-600 hover:bg-rose-50 border border-rose-200 transition-colors disabled:opacity-50"
                  >
                    <RotateCcw className="w-3.5 h-3.5 mr-1.5" />
                    {revertingSplits ? 'Reverting...' : 'Revert to Single Category'}
                  </button>
                ) : (
                  <span className="text-xs text-slate-400 italic">
                    Original transaction will be preserved and can be recovered at any time.
                  </span>
                )}

                <div className="flex items-center space-x-2">
                  <button
                    type="button"
                    onClick={() => setActiveTab('receipt')}
                    className="flex-1 sm:flex-initial px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-lg transition-colors"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={!isReconciled || savingSplits}
                    onClick={handleSaveSplits}
                    className="flex-1 sm:flex-initial inline-flex items-center justify-center px-5 py-2 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg transition-colors shadow-sm disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5 mr-1.5" />
                    {savingSplits ? 'Saving Splits...' : 'Confirm Category Split'}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default DigitalReceiptModal;
