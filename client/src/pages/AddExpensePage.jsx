import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  Sparkles,
  UploadCloud,
  ImageIcon,
  Camera,
  Plus,
  CheckCircle2,
  AlertCircle,
  Check,
  CheckCheck,
  Clock,
  Layers,
  Receipt,
  RotateCcw,
} from 'lucide-react';
import { expenseService } from '../services/api.js';
import { useToast } from '../components/Toast.jsx';
import { BatchReceiptScannerTable } from '../components/BatchReceiptScannerTable.jsx';
import { DuplicateWarningModal } from '../components/DuplicateWarningModal.jsx';
import {
  checkTransactionDuplicate,
  validateScannerRow,
  preprocessReceiptImage,
  VALID_SCANNER_CATEGORIES,
  isValidCalendarDate,
  isDuplicateConflictError,
  extractDuplicateDetails,
  mapBatchDuplicateItem,
  buildBatchPayload,
} from '../utils/scannerUtils.js';

const CATEGORIES = VALID_SCANNER_CATEGORIES;

export const AddExpensePage = () => {
  const [searchParams] = useSearchParams();
  const dateFromQuery = searchParams.get('date');
  const todayStr = useMemo(
    () => dateFromQuery || new Date().toISOString().slice(0, 10),
    [dateFromQuery]
  );

  // Scanner Table State
  const [batchItems, setBatchItems] = useState([]);
  const [isBatchSaving, setIsBatchSaving] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [existingExpenses, setExistingExpenses] = useState([]);

  // Duplicate Warning Modal State
  const [duplicateModalState, setDuplicateModalState] = useState({
    isOpen: false,
    itemId: null,
    candidate: null,
    reason: 'similar_transaction',
    message: '',
    existingExpense: null,
    isBatch: false,
    batchCount: 1,
    isRetrying: false,
  });

  const multiFileInputRef = useRef(null);
  const cameraInputRef = useRef(null);
  const isQueueProcessingRef = useRef(false);
  const batchItemsRef = useRef([]);
  batchItemsRef.current = batchItems;

  const { success, error: toastError } = useToast();

  // Load existing expenses on mount for duplicate detection
  useEffect(() => {
    let isMounted = true;
    expenseService
      .getExpenses({ limit: 100 })
      .then((res) => {
        if (isMounted && Array.isArray(res.data)) {
          setExistingExpenses(res.data);
        }
      })
      .catch((err) => {
        console.warn('Could not load existing expenses for duplicate checks:', err?.message);
      });
    return () => {
      isMounted = false;
    };
  }, []);

  // Sequential AI Scanner Worker (processes 1 screenshot at a time to prevent rate limits)
  const processNextInQueue = useCallback(async () => {
    if (isQueueProcessingRef.current) return;

    // Find next queued item
    const currentList = batchItemsRef.current;
    const nextItem = currentList.find((it) => it.status === 'queued' && it.file);
    if (!nextItem) return;

    isQueueProcessingRef.current = true;

    // Set to scanning
    setBatchItems((prev) =>
      prev.map((it) => (it.id === nextItem.id ? { ...it, status: 'scanning' } : it))
    );

    try {
      // Preprocess image (resize oversized images to <=1920px longest edge)
      let processedFile = nextItem.file;
      try {
        processedFile = await preprocessReceiptImage(nextItem.file);
      } catch (e) {
        console.warn('Image preprocessing failed, using original file:', e);
      }

      // Convert file to Base64
      const base64Data = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsDataURL(processedFile);
      });

      const response = await expenseService.scanReceipt({
        image: base64Data,
        mimeType: processedFile.type || 'image/jpeg',
      });

      const data = response.data?.data;
      const extractedList =
        Array.isArray(data?.transactions) && data.transactions.length > 0
          ? data.transactions
          : data?.amount !== undefined || data?.merchant
          ? [data]
          : [];

      if (extractedList.length === 0) {
        // No payment or transaction detected
        setBatchItems((prev) =>
          prev.map((it) =>
            it.id === nextItem.id
              ? {
                  ...it,
                  status: 'needs_review',
                  confidence: 'needs_review',
                  is_ready: false,
                  expense_date: '',
                  raw_date: '',
                  date_status: 'unreadable',
                  is_date_confirmed: false,
                  date_review_reason: 'Date not found — enter transaction date',
                  amount: '',
                  raw_amount: '',
                  is_amount_confirmed: false,
                  amount_review_reason: 'Amount could not be read — enter the amount manually',
                  merchant: '',
                  raw_merchant: '',
                  is_merchant_confirmed: false,
                  merchant_review_reason: 'Merchant name is uncertain — review extracted text',
                  category: 'Miscellaneous',
                  is_category_confirmed: false,
                  currency: 'INR',
                  is_currency_confirmed: true,
                  payment_status: 'paid',
                  is_payment_confirmed: true,
                  error:
                    data?.is_valid_transaction === false
                      ? 'No clear payment details detected in this image.'
                      : 'Could not extract details automatically. You can enter details manually.',
                }
              : it
          )
        );
      } else if (extractedList.length === 1) {
        // Exactly 1 transaction extracted (standard single receipt)
        const tx = extractedList[0];
        const numAmount = parseFloat(tx.amount);
        const hasValidAmount = !isNaN(numAmount) && numAmount > 0;
        const rawAmt = tx.raw_amount ? String(tx.raw_amount) : (hasValidAmount ? String(tx.amount) : '');
        const amountStr = hasValidAmount ? String(tx.amount) : '';

        const merchantStr = tx.merchant ? String(tx.merchant).trim() : '';
        const rawMerchantStr = tx.raw_merchant ? String(tx.raw_merchant).trim() : merchantStr;
        const hasMerchant = Boolean(merchantStr);

        const categoryVal = CATEGORIES.includes(tx.category) ? tx.category : 'Miscellaneous';
        const isCatConfirmed = Boolean(tx.category && CATEGORIES.includes(tx.category) && tx.category !== 'Miscellaneous');

        const dateVal = tx.expense_date || '';
        const rawDateVal = tx.raw_date || '';
        const dateStatus = tx.date_status || (dateVal ? 'extracted' : 'unreadable');
        const isDateConfident = tx.is_date_confident !== false && Boolean(dateVal) && dateStatus === 'extracted';

        const curr = tx.currency || 'INR';
        const isCurrSafe = curr === 'INR';

        const payStatus = tx.payment_status || 'paid';
        const isPayConfirmed = payStatus === 'paid';

        const candidateItem = {
          amount: amountStr,
          raw_amount: rawAmt,
          is_amount_confirmed: hasValidAmount && !tx.amount_review_reason,
          amount_review_reason: tx.amount_review_reason || (hasValidAmount ? null : 'Amount could not be read — enter the amount manually'),
          currency: curr,
          currency_review_reason: tx.currency_review_reason || (isCurrSafe ? null : `Foreign currency (${curr}) detected — this application stores amounts in INR without a currency field`),
          is_currency_confirmed: isCurrSafe,
          merchant: merchantStr,
          raw_merchant: rawMerchantStr,
          is_merchant_confirmed: hasMerchant && !tx.merchant_review_reason,
          merchant_review_reason: tx.merchant_review_reason || (hasMerchant ? null : 'Merchant name is uncertain — review the extracted text'),
          category: categoryVal,
          is_category_confirmed: isCatConfirmed,
          category_review_reason: isCatConfirmed ? null : 'Category could not be confidently determined — please confirm',
          expense_date: dateVal,
          raw_date: rawDateVal,
          date_status: dateStatus,
          is_date_confident: isDateConfident,
          is_date_confirmed: isDateConfident,
          date_review_reason: tx.date_review_reason || (dateVal ? null : 'Date not found — enter the transaction date'),
          payment_status: payStatus,
          is_payment_confirmed: isPayConfirmed,
          payment_review_reason: tx.payment_review_reason || (isPayConfirmed ? null : `Payment status is ${payStatus} — confirm the transaction before recording it as an expense`),
          subtotal: tx.subtotal ?? null,
          tax: tx.tax ?? null,
          line_items_summary: tx.line_items_summary || '',
          line_items: Array.isArray(tx.line_items) ? tx.line_items : [],
          receipt_image: base64Data,
          reference_id: tx.reference_id || '',
          notes: tx.notes || '',
          document_type: tx.document_type || data?.document_type || 'single_receipt',
          confidence: tx.confidence || 'needs_review',
        };

        const validation = validateScannerRow(candidateItem);

        setBatchItems((prev) =>
          prev.map((it) =>
            it.id === nextItem.id
              ? {
                  ...it,
                  ...candidateItem,
                  status: validation.isReady ? 'ready' : 'needs_review',
                  is_ready: validation.isReady,
                  error: validation.isReady ? '' : (validation.reasons[0] || 'Please verify highlighted fields before saving'),
                  flashSuccess: true,
                  isMultiExtract: false,
                  itemIndex: 1,
                  totalFromImage: 1,
                }
              : it
          )
        );
      } else {
        // Multiple transactions extracted from a statement or multi-receipt image!
        const totalCount = extractedList.length;
        const newRows = extractedList.map((tx, idx) => {
          const numAmount = parseFloat(tx.amount);
          const hasValidAmount = !isNaN(numAmount) && numAmount > 0;
          const rawAmt = tx.raw_amount ? String(tx.raw_amount) : (hasValidAmount ? String(tx.amount) : '');
          const amountStr = hasValidAmount ? String(tx.amount) : '';

          const merchantStr = tx.merchant ? String(tx.merchant).trim() : '';
          const rawMerchantStr = tx.raw_merchant ? String(tx.raw_merchant).trim() : merchantStr;
          const hasMerchant = Boolean(merchantStr);

          const categoryVal = CATEGORIES.includes(tx.category) ? tx.category : 'Miscellaneous';
          const isCatConfirmed = Boolean(tx.category && CATEGORIES.includes(tx.category) && tx.category !== 'Miscellaneous');

          const dateVal = tx.expense_date || '';
          const rawDateVal = tx.raw_date || '';
          const dateStatus = tx.date_status || (dateVal ? 'extracted' : 'unreadable');
          const isDateConfident = tx.is_date_confident !== false && Boolean(dateVal) && dateStatus === 'extracted';

          const curr = tx.currency || 'INR';
          const isCurrSafe = curr === 'INR';

          const payStatus = tx.payment_status || 'paid';
          const isPayConfirmed = payStatus === 'paid';

          const candidateItem = {
            amount: amountStr,
            raw_amount: rawAmt,
            is_amount_confirmed: hasValidAmount && !tx.amount_review_reason,
            amount_review_reason: tx.amount_review_reason || (hasValidAmount ? null : 'Amount could not be read — enter the amount manually'),
            currency: curr,
            currency_review_reason: tx.currency_review_reason || (isCurrSafe ? null : `Foreign currency (${curr}) detected — this application stores amounts in INR without a currency field`),
            is_currency_confirmed: isCurrSafe,
            merchant: merchantStr,
            raw_merchant: rawMerchantStr,
            is_merchant_confirmed: hasMerchant && !tx.merchant_review_reason,
            merchant_review_reason: tx.merchant_review_reason || (hasMerchant ? null : 'Merchant name is uncertain — review the extracted text'),
            category: categoryVal,
            is_category_confirmed: isCatConfirmed,
            category_review_reason: isCatConfirmed ? null : 'Category could not be confidently determined — please confirm',
            expense_date: dateVal,
            raw_date: rawDateVal,
            date_status: dateStatus,
            is_date_confident: isDateConfident,
            is_date_confirmed: isDateConfident,
            date_review_reason: tx.date_review_reason || (dateVal ? null : 'Date not found — enter the transaction date'),
            payment_status: payStatus,
            is_payment_confirmed: isPayConfirmed,
            payment_review_reason: tx.payment_review_reason || (isPayConfirmed ? null : `Payment status is ${payStatus} — confirm the transaction before recording it as an expense`),
            subtotal: tx.subtotal ?? null,
            tax: tx.tax ?? null,
            line_items_summary: tx.line_items_summary || '',
            line_items: Array.isArray(tx.line_items) ? tx.line_items : [],
            receipt_image: base64Data,
            reference_id: tx.reference_id || '',
            notes: tx.notes || '',
            document_type: tx.document_type || data?.document_type || 'statement_history',
            confidence: tx.confidence || 'needs_review',
          };

          const validation = validateScannerRow(candidateItem);

          return {
            id: `tx_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 7)}`,
            sourceImageId: nextItem.sourceImageId || nextItem.id,
            file: nextItem.file,
            fileName: nextItem.fileName,
            preview: nextItem.preview,
            ...candidateItem,
            status: validation.isReady ? 'ready' : 'needs_review',
            is_ready: validation.isReady,
            error: validation.isReady ? '' : (validation.reasons[0] || 'Please verify highlighted fields before saving'),
            saving: false,
            saved: false,
            flashSuccess: true,
            isMultiExtract: true,
            itemIndex: idx + 1,
            totalFromImage: totalCount,
          };
        });

        // Replace the single placeholder row with the N extracted rows
        setBatchItems((prev) => {
          const idx = prev.findIndex((it) => it.id === nextItem.id);
          if (idx === -1) return prev;
          const clone = [...prev];
          clone.splice(idx, 1, ...newRows);
          return clone;
        });

        success(`Detected ${totalCount} individual transactions from ${nextItem.fileName}!`);
      }
    } catch (err) {
      console.warn(`Receipt scan error for ${nextItem.fileName}:`, err);
      setBatchItems((prev) =>
        prev.map((it) =>
          it.id === nextItem.id
            ? {
                ...it,
                status: 'needs_review',
                error: err.response?.data?.error || 'Scan failed. You can enter details manually.',
                confidence: 'needs_review',
                is_ready: false,
                amount: '',
                raw_amount: '',
                is_amount_confirmed: false,
                amount_review_reason: 'Amount could not be read — enter the amount manually',
                merchant: '',
                raw_merchant: '',
                is_merchant_confirmed: false,
                merchant_review_reason: 'Merchant name is uncertain — review and enter merchant',
                category: 'Miscellaneous',
                is_category_confirmed: false,
                expense_date: '',
                raw_date: '',
                date_status: 'unreadable',
                is_date_confirmed: false,
                date_review_reason: 'Date not found — enter the transaction date',
                currency: 'INR',
                is_currency_confirmed: true,
                payment_status: 'paid',
                is_payment_confirmed: true,
              }
            : it
        )
      );
    } finally {
      isQueueProcessingRef.current = false;
      // Slight delay before scanning next queued item
      setTimeout(() => {
        processNextInQueue();
      }, 150);
    }
  }, [success]);

  // Add files to queue (supports single image or multiple images uniformly)
  const addFilesToBatch = useCallback(
    (files) => {
      if (!files || files.length === 0) return;

      const validFiles = Array.from(files).filter(
        (f) => f && f.type && f.type.startsWith('image/')
      );

      if (validFiles.length === 0) {
        toastError('Please select valid image files (PNG, JPG, WEBP).');
        return;
      }

      const newItems = validFiles.map((file, i) => {
        const sourceImageId = `img_${Date.now()}_${i}_${Math.random().toString(36).slice(2, 7)}`;
        return {
          id: `tx_${Date.now()}_${i}_${Math.random().toString(36).slice(2, 7)}`,
          sourceImageId,
          file,
          fileName: file.name || `Receipt_${i + 1}`,
          preview: URL.createObjectURL(file),
          status: 'queued',
          amount: '',
          raw_amount: '',
          currency: 'INR',
          is_currency_confirmed: true,
          merchant: '',
          raw_merchant: '',
          is_merchant_confirmed: false,
          category: 'Miscellaneous',
          is_category_confirmed: false,
          expense_date: '',
          raw_date: '',
          date_status: 'unreadable',
          is_date_confirmed: false,
          payment_status: 'paid',
          is_payment_confirmed: true,
          notes: '',
          reference_id: '',
          confidence: 'high',
          is_ready: false,
          error: '',
          saving: false,
          saved: false,
          flashSuccess: false,
          isMultiExtract: false,
          itemIndex: 1,
          totalFromImage: 1,
        };
      });

      setBatchItems((prev) => [...prev, ...newItems]);
      success(
        `Added ${newItems.length} image${newItems.length > 1 ? 's' : ''}! Gemini AI is scanning...`
      );

      setTimeout(() => {
        processNextInQueue();
      }, 60);
    },
    [toastError, success, processNextInQueue]
  );

  // Add manual entry row without an image
  const handleAddManualRow = useCallback(() => {
    const manualItem = {
      id: `man_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      sourceImageId: null,
      file: null,
      fileName: 'Manual Entry',
      preview: null,
      status: 'needs_review',
      amount: '',
      raw_amount: '',
      currency: 'INR',
      is_currency_confirmed: true,
      merchant: '',
      raw_merchant: '',
      is_merchant_confirmed: false,
      category: 'Food & Dining',
      is_category_confirmed: true,
      expense_date: todayStr,
      raw_date: todayStr,
      date_status: 'extracted',
      is_date_confirmed: true,
      payment_status: 'paid',
      is_payment_confirmed: true,
      notes: '',
      reference_id: '',
      confidence: 'high',
      is_ready: false,
      error: 'Please enter merchant and amount',
      saving: false,
      saved: false,
      flashSuccess: true,
      isMultiExtract: false,
      itemIndex: 1,
      totalFromImage: 1,
    };
    setBatchItems((prev) => [manualItem, ...prev]);
  }, [todayStr]);

  // Drag and drop handlers
  const handleDrop = (e) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      addFilesToBatch(e.dataTransfer.files);
    }
  };

  const handleDragOver = (e) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = () => {
    setIsDragging(false);
  };

  // Clipboard Paste handler (Cmd+V / Ctrl+V anywhere on page)
  useEffect(() => {
    const handlePaste = (e) => {
      if (!e.clipboardData) return;
      const items = e.clipboardData.items;
      const files = [];
      for (let i = 0; i < items.length; i++) {
        if (items[i].type && items[i].type.startsWith('image/')) {
          const file = items[i].getAsFile();
          if (file) files.push(file);
        }
      }
      if (files.length > 0) {
        addFilesToBatch(files);
      }
    };

    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, [addFilesToBatch]);

  // Update item field in table
  const handleUpdateBatchItem = (id, fields) => {
    setBatchItems((prev) =>
      prev.map((it) => {
        if (it.id !== id) return it;
        const updated = { ...it, ...fields };

        // 1. Resolve date confirmation if date was updated
        if (fields.expense_date !== undefined) {
          const isoParts = fields.expense_date ? fields.expense_date.match(/^(\d{4})-(\d{2})-(\d{2})$/) : null;
          const isValidDate = isoParts ? isValidCalendarDate(isoParts[1], isoParts[2], isoParts[3]) : false;
          if (isValidDate) {
            updated.is_date_confirmed = true;
            updated.date_status = 'confirmed';
            updated.date_review_reason = null;
          } else {
            updated.is_date_confirmed = false;
            updated.date_status = 'unreadable';
            updated.date_review_reason = 'A valid calendar date (YYYY-MM-DD) is required';
          }
        }
        if (fields.is_date_confirmed !== undefined) {
          updated.is_date_confirmed = fields.is_date_confirmed;
          if (fields.is_date_confirmed) {
            updated.date_status = 'confirmed';
            updated.date_review_reason = null;
          }
        }

        // 2. Resolve amount confirmation
        if (fields.amount !== undefined) {
          const num = parseFloat(fields.amount);
          if (!isNaN(num) && num > 0) {
            updated.is_amount_confirmed = true;
            updated.amount_review_reason = null;
          } else {
            updated.is_amount_confirmed = false;
            updated.amount_review_reason = 'Amount must be greater than zero';
          }
        }
        if (fields.is_amount_confirmed !== undefined) {
          updated.is_amount_confirmed = fields.is_amount_confirmed;
          if (fields.is_amount_confirmed) {
            updated.amount_review_reason = null;
          }
        }

        // 3. Resolve merchant confirmation
        if (fields.merchant !== undefined) {
          if (fields.merchant && fields.merchant.trim()) {
            updated.is_merchant_confirmed = true;
            updated.merchant_review_reason = null;
          } else {
            updated.is_merchant_confirmed = false;
            updated.merchant_review_reason = 'Merchant name is required';
          }
        }

        // 4. Resolve category confirmation
        if (fields.category !== undefined) {
          updated.is_category_confirmed = true;
          updated.category_review_reason = null;
        }

        // 5. Resolve currency confirmation
        if (fields.currency !== undefined) {
          if (fields.currency === 'INR') {
            updated.is_currency_confirmed = true;
            updated.currency_review_reason = null;
          } else {
            updated.is_currency_confirmed = false;
            updated.currency_review_reason = `Foreign currency (${fields.currency}) detected — foreign expenses cannot safely be recorded as INR without explicit currency conversion.`;
          }
        }

        // 6. Resolve payment status confirmation
        if (fields.payment_status !== undefined) {
          if (fields.payment_status === 'paid') {
            updated.is_payment_confirmed = true;
            updated.payment_review_reason = null;
          } else {
            updated.is_payment_confirmed = false;
            updated.payment_review_reason = `Document status is ${fields.payment_status} — confirm payment before recording as expense.`;
          }
        }

        // Clear stale duplicate warnings if key fields are edited
        if (
          fields.merchant !== undefined ||
          fields.amount !== undefined ||
          fields.expense_date !== undefined ||
          fields.reference_id !== undefined
        ) {
          if (it.duplicateError) {
            updated.duplicateError = null;
            updated.allow_duplicate = false;
          }
        }

        // Recompute readiness dynamically using strict validator
        const validation = validateScannerRow(updated);
        updated.is_ready = validation.isReady;

        if (updated.status !== 'queued' && updated.status !== 'scanning' && !updated.saved) {
          updated.status = validation.isReady ? 'ready' : 'needs_review';
          updated.error = validation.isReady ? '' : (validation.reasons[0] || 'Please verify highlighted fields before saving');
        }

        return updated;
      })
    );
  };

  // Remove row from table
  const handleRemoveBatchItem = (id) => {
    setBatchItems((prev) => prev.filter((it) => it.id !== id));
  };

  // Save single row item
  const handleSaveSingleItem = async (itemId, options = {}) => {
    const item = batchItems.find((it) => it.id === itemId);
    if (!item || item.saved) return;

    const validation = validateScannerRow(item);
    if (!validation.isReady) {
      toastError(validation.reasons[0] || 'Please resolve all highlighted fields before saving.');
      return;
    }

    const numericAmount = parseFloat(item.amount);
    const allowDuplicate = options.allow_duplicate ?? item.allow_duplicate ?? false;

    setBatchItems((prev) =>
      prev.map((it) => (it.id === itemId ? { ...it, saving: true } : it))
    );

    if (duplicateModalState.isOpen && duplicateModalState.itemId === itemId) {
      setDuplicateModalState((prev) => ({ ...prev, isRetrying: true }));
    }

    try {
      const receiptData = {
        subtotal: item.subtotal ?? null,
        tax: item.tax ?? null,
        line_items_summary: item.line_items_summary || '',
        line_items: item.line_items || [],
        reference_id: item.reference_id || '',
        raw_merchant: item.raw_merchant || item.merchant,
        raw_amount: item.raw_amount || item.amount,
        raw_date: item.raw_date || item.expense_date,
        currency: item.currency || 'INR',
        document_type: item.document_type || 'single_receipt',
        payment_status: item.payment_status || 'paid',
      };

      await expenseService.createExpense({
        amount: numericAmount,
        merchant: item.merchant.trim(),
        category: item.category,
        expense_date: item.expense_date,
        notes: item.notes?.trim() || undefined,
        currency: item.currency || 'INR',
        payment_status: item.payment_status || 'paid',
        receipt_image: item.receipt_image || item.preview || null,
        receipt_data: receiptData,
        allow_duplicate: allowDuplicate,
      });

      setBatchItems((prev) =>
        prev.map((it) =>
          it.id === itemId
            ? {
                ...it,
                saving: false,
                saved: true,
                status: 'saved',
                error: '',
                duplicateError: null,
                allow_duplicate: allowDuplicate,
              }
            : it
        )
      );

      setDuplicateModalState((prev) => ({ ...prev, isOpen: false, isRetrying: false }));
      success(`Saved ₹${numericAmount.toLocaleString('en-IN')} at ${item.merchant}!`);
    } catch (err) {
      if (isDuplicateConflictError(err)) {
        const dupDetails = extractDuplicateDetails(err);
        const reason = dupDetails?.reason || 'similar_transaction';
        const message = dupDetails?.message || 'Possible duplicate expense detected.';
        const existingExpense = dupDetails?.existing_expense || null;

        // Attach structured duplicate error to the item so it is highlighted in the UI
        setBatchItems((prev) =>
          prev.map((it) =>
            it.id === itemId
              ? {
                  ...it,
                  saving: false,
                  duplicateError: { reason, message, existing_expense: existingExpense },
                }
              : it
          )
        );

        // Open accessible Duplicate Confirmation Modal
        setDuplicateModalState({
          isOpen: true,
          itemId: item.id,
          candidate: item,
          reason,
          message,
          existingExpense,
          isBatch: false,
          batchCount: 1,
          isRetrying: false,
        });
      } else {
        const msg =
          err.response?.data?.error ||
          err.response?.data?.details?.[0]?.message ||
          'Failed to save expense. Please check your connection and try again.';
        toastError(msg);

        setBatchItems((prev) =>
          prev.map((it) => (it.id === itemId ? { ...it, saving: false } : it))
        );

        setDuplicateModalState((prev) => ({ ...prev, isRetrying: false }));
      }
    }
  };

  // Save all ready rows
  const handleSaveAllReady = async (overrideItemId = null) => {
    const readyItems = batchItems.filter(
      (it) => !it.saved && validateScannerRow(it).isReady
    );

    if (readyItems.length === 0) {
      toastError('No ready expenses to save. Please resolve the highlighted fields first.');
      return;
    }

    setIsBatchSaving(true);
    if (duplicateModalState.isOpen) {
      setDuplicateModalState((prev) => ({ ...prev, isRetrying: true }));
    }

    try {
      const payload = buildBatchPayload(readyItems, overrideItemId);

      await expenseService.createBatchExpenses(payload);

      setBatchItems((prev) =>
        prev.map((it) => {
          if (readyItems.some((r) => r.id === it.id)) {
            const wasOverridden = it.id === overrideItemId || Boolean(it.allow_duplicate);
            return {
              ...it,
              saved: true,
              status: 'saved',
              saving: false,
              error: '',
              duplicateError: null,
              allow_duplicate: wasOverridden,
            };
          }
          return it;
        })
      );

      setDuplicateModalState((prev) => ({ ...prev, isOpen: false, isRetrying: false }));
      success(`Successfully saved all ${readyItems.length} expenses to your dashboard!`);
    } catch (err) {
      if (isDuplicateConflictError(err)) {
        const dupDetails = extractDuplicateDetails(err);
        const reason = dupDetails?.reason || 'similar_transaction';
        const message = dupDetails?.message || 'Possible duplicate expense detected in batch.';
        const existingExpense = dupDetails?.existing_expense || null;

        // Safely map duplicate_index to the exact offending item
        const offendingItem = mapBatchDuplicateItem(dupDetails, readyItems);

        if (offendingItem) {
          setBatchItems((prev) =>
            prev.map((it) =>
              it.id === offendingItem.id
                ? {
                    ...it,
                    duplicateError: { reason, message, existing_expense: existingExpense },
                  }
                : it
            )
          );

          setDuplicateModalState({
            isOpen: true,
            itemId: offendingItem.id,
            candidate: offendingItem,
            reason,
            message,
            existingExpense,
            isBatch: true,
            batchCount: readyItems.length,
            isRetrying: false,
          });
        }

        toastError(
          `Batch save paused: 1 item matched an existing transaction (${existingExpense?.merchant || 'duplicate'}). No expenses were saved.`
        );
      } else {
        const msg =
          err.response?.data?.error ||
          err.response?.data?.details?.[0]?.message ||
          'Failed to save batch expenses. Please check your connection and try again.';
        toastError(msg);
      }
    } finally {
      setIsBatchSaving(false);
      setDuplicateModalState((prev) => ({ ...prev, isRetrying: false }));
    }
  };

  // Duplicate Modal callbacks
  const handleConfirmDuplicateOverride = (candidateItem) => {
    if (!candidateItem) return;

    if (duplicateModalState.isBatch) {
      // Mark allow_duplicate strictly on THIS item
      setBatchItems((prev) =>
        prev.map((it) =>
          it.id === candidateItem.id
            ? { ...it, allow_duplicate: true, duplicateError: null }
            : it
        )
      );
      // Retry batch save with this item explicitly overridden
      handleSaveAllReady(candidateItem.id);
    } else {
      // Single save retry
      handleSaveSingleItem(candidateItem.id, { allow_duplicate: true });
    }
  };

  const handleOpenDuplicateModal = (item) => {
    if (!item || !item.duplicateError) return;
    setDuplicateModalState({
      isOpen: true,
      itemId: item.id,
      candidate: item,
      reason: item.duplicateError.reason || 'similar_transaction',
      message: item.duplicateError.message || 'Possible duplicate expense detected.',
      existingExpense: item.duplicateError.existing_expense || null,
      isBatch: false,
      batchCount: 1,
      isRetrying: false,
    });
  };

  const handleCloseDuplicateModal = () => {
    setDuplicateModalState((prev) => ({ ...prev, isOpen: false, isRetrying: false }));
  };

  // Clear all items
  const handleClearBatch = () => {
    setBatchItems([]);
    if (multiFileInputRef.current) multiFileInputRef.current.value = '';
    if (cameraInputRef.current) cameraInputRef.current.value = '';
  };

  // Accurate Summary Metrics (distinct separation between images and detected transactions)
  const metrics = useMemo(() => {
    const uniqueImages = new Set(
      batchItems.map((it) => it.sourceImageId || it.id).filter(Boolean)
    );
    const imagesUploaded = uniqueImages.size;
    const totalTransactions = batchItems.length;

    let readyCount = 0;
    let needsReviewCount = 0;
    let savedCount = 0;
    let scanningCount = 0;
    let queuedCount = 0;
    let detectedTotal = 0;

    batchItems.forEach((it) => {
      const amt = parseFloat(it.amount);
      if (!isNaN(amt) && amt > 0 && (!it.currency || it.currency === 'INR')) {
        detectedTotal += amt;
      }

      const isItemReady = validateScannerRow(it).isReady;
      if (it.saved) {
        savedCount++;
      } else if (isItemReady) {
        readyCount++;
      } else if (it.status === 'scanning') {
        scanningCount++;
      } else if (it.status === 'queued') {
        queuedCount++;
      } else {
        needsReviewCount++;
      }
    });

    return {
      imagesUploaded,
      totalTransactions,
      readyCount,
      needsReviewCount,
      savedCount,
      scanningCount,
      queuedCount,
      detectedTotal,
      isScanning: scanningCount > 0,
      hasQueued: queuedCount > 0,
    };
  }, [batchItems]);

  return (
    <div className="max-w-6xl mx-auto px-3.5 sm:px-6 py-4 sm:py-8 space-y-6 min-w-0">
      {/* Hidden File / Camera Inputs */}
      <input
        ref={multiFileInputRef}
        type="file"
        multiple
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            addFilesToBatch(e.target.files);
            e.target.value = '';
          }
        }}
      />
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files[0]) {
            addFilesToBatch(e.target.files);
            e.target.value = '';
          }
        }}
      />

      {/* A. Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <Link
            to="/expenses"
            className="inline-flex items-center text-xs sm:text-sm font-medium text-slate-500 hover:text-slate-800 transition-colors w-fit mb-1.5"
          >
            <ArrowLeft className="w-4 h-4 mr-1.5" />
            Back to Expenses
          </Link>
          <div className="flex items-center space-x-2.5">
            <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">
              AI Expense Scanner
            </h1>
            <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200/60 shadow-2xs">
              <Sparkles className="w-3 h-3 mr-1 text-amber-500" />
              Gemini Vision
            </span>
          </div>
          <p className="text-xs sm:text-sm text-slate-500 mt-1 max-w-2xl leading-relaxed">
            Upload individual payment receipts or transaction-history screenshots. Gemini AI
            automatically extracts every visible expense into the review table below.
          </p>
        </div>

        {/* Quick Toolbar */}
        <div className="flex items-center space-x-2 self-start sm:self-auto">
          <button
            type="button"
            onClick={handleAddManualRow}
            className="inline-flex items-center px-3.5 py-2 rounded-xl text-xs sm:text-sm font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-200 shadow-2xs transition-all cursor-pointer"
          >
            <Plus className="w-4 h-4 mr-1.5 text-emerald-600" />
            Add Manual Row
          </button>
          {batchItems.length > 0 && (
            <button
              type="button"
              onClick={handleClearBatch}
              className="inline-flex items-center px-3 py-2 rounded-xl text-xs sm:text-sm font-medium text-slate-500 hover:text-rose-600 hover:bg-rose-50 border border-slate-200 transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5 mr-1" />
              Clear
            </button>
          )}
        </div>
      </div>

      {/* B. Unified Upload Area */}
      <div
        onDrop={handleDrop}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        className={`border-2 border-dashed rounded-3xl p-6 sm:p-8 transition-all text-center relative overflow-hidden ${
          isDragging
            ? 'border-indigo-500 bg-indigo-50/70 scale-[1.005]'
            : 'border-slate-300 hover:border-indigo-400 bg-gradient-to-b from-white to-slate-50/60'
        }`}
      >
        <div className="max-w-xl mx-auto flex flex-col items-center">
          <div className="w-14 h-14 rounded-2xl bg-indigo-50 border border-indigo-100 flex items-center justify-center text-indigo-600 mb-3.5 shadow-xs">
            <UploadCloud className={`w-7 h-7 ${isDragging ? 'animate-bounce' : ''}`} />
          </div>

          <h3 className="text-base sm:text-lg font-bold text-slate-900 tracking-tight">
            Drop your receipts or transaction screenshots here
          </h3>

          <p className="text-xs sm:text-sm text-slate-500 mt-1 max-w-md">
            Upload individual receipts or screenshots containing multiple transactions. AI will
            extract the visible expenses for review.
          </p>

          <p className="text-[11px] text-slate-400 mt-2">
            Supports PhonePe, Google Pay, Paytm, bank statements & paper bills (PNG, JPG, WEBP).
            Paste anytime with <kbd className="px-1.5 py-0.5 rounded bg-slate-100 border text-[10px] text-slate-600 font-mono">Cmd+V</kbd>.
          </p>

          {/* Unified Action Buttons */}
          <div className="flex flex-wrap items-center justify-center gap-2.5 mt-5">
            <button
              type="button"
              onClick={() => multiFileInputRef.current?.click()}
              className="inline-flex items-center px-4 py-2.5 rounded-xl text-xs sm:text-sm font-bold text-white bg-indigo-600 hover:bg-indigo-700 shadow-md shadow-indigo-200 transition-all cursor-pointer"
            >
              <ImageIcon className="w-4 h-4 mr-1.5" />
              Upload Images
            </button>

            <button
              type="button"
              onClick={() => cameraInputRef.current?.click()}
              className="inline-flex items-center px-4 py-2.5 rounded-xl text-xs sm:text-sm font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-200 shadow-2xs transition-all cursor-pointer"
            >
              <Camera className="w-4 h-4 mr-1.5 text-amber-500" />
              Take Photo
            </button>
          </div>
        </div>
      </div>

      {/* C. Compact Scanner Summary (Shown whenever items exist) */}
      {batchItems.length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="p-3.5 rounded-2xl bg-white border border-slate-200/80 shadow-2xs flex items-center space-x-3">
            <div className="w-10 h-10 rounded-xl bg-slate-100 flex items-center justify-center text-slate-600 flex-shrink-0">
              <ImageIcon className="w-5 h-5" />
            </div>
            <div>
              <span className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider block">
                Images Uploaded
              </span>
              <span className="text-base font-extrabold text-slate-900">
                {metrics.imagesUploaded}
              </span>
            </div>
          </div>

          <div className="p-3.5 rounded-2xl bg-white border border-slate-200/80 shadow-2xs flex items-center space-x-3">
            <div className="w-10 h-10 rounded-xl bg-indigo-50 flex items-center justify-center text-indigo-600 flex-shrink-0">
              <Layers className="w-5 h-5" />
            </div>
            <div>
              <span className="text-[11px] font-semibold text-indigo-400 uppercase tracking-wider block">
                Transactions Detected
              </span>
              <span className="text-base font-extrabold text-indigo-900">
                {metrics.totalTransactions}
              </span>
            </div>
          </div>

          <div className="p-3.5 rounded-2xl bg-white border border-slate-200/80 shadow-2xs flex items-center space-x-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-50 flex items-center justify-center text-emerald-600 flex-shrink-0">
              <CheckCircle2 className="w-5 h-5" />
            </div>
            <div>
              <span className="text-[11px] font-semibold text-emerald-600 uppercase tracking-wider block">
                Ready to Save
              </span>
              <div className="flex items-baseline space-x-1.5">
                <span className="text-base font-extrabold text-emerald-800">
                  {metrics.readyCount}
                </span>
                {metrics.needsReviewCount > 0 && (
                  <span className="text-[11px] font-medium text-amber-600">
                    ({metrics.needsReviewCount} check)
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="p-3.5 rounded-2xl bg-white border border-slate-200/80 shadow-2xs flex items-center space-x-3">
            <div className="w-10 h-10 rounded-xl bg-purple-50 flex items-center justify-center text-purple-600 flex-shrink-0">
              <Receipt className="w-5 h-5" />
            </div>
            <div>
              <span className="text-[11px] font-semibold text-purple-500 uppercase tracking-wider block">
                Detected Total
              </span>
              <span className="text-base font-extrabold text-purple-950">
                ₹{metrics.detectedTotal.toLocaleString('en-IN', { maximumFractionDigits: 0 })}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Real-time Scanning Progress Banner */}
      {metrics.isScanning && (
        <div className="p-3.5 rounded-2xl bg-amber-50/70 border border-amber-200/80 flex items-center justify-between text-xs text-amber-900 animate-pulse">
          <div className="flex items-center space-x-2">
            <span className="w-2.5 h-2.5 rounded-full bg-amber-500 animate-ping" />
            <span className="font-semibold">
              Gemini Vision AI is extracting transactions... Data will stream directly into the table.
            </span>
          </div>
          <span className="font-bold text-amber-700 font-mono text-[11px]">Processing...</span>
        </div>
      )}

      {/* D. Transaction Review Table */}
      <div
        onDrop={handleDrop}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
      >
        <BatchReceiptScannerTable
          items={batchItems}
          existingExpenses={existingExpenses}
          onUpdateItem={handleUpdateBatchItem}
          onRemoveItem={handleRemoveBatchItem}
          onSaveItem={handleSaveSingleItem}
          onSaveAll={handleSaveAllReady}
          onClearAll={handleClearBatch}
          onReviewDuplicate={handleOpenDuplicateModal}
          isBatchSaving={isBatchSaving}
        />
      </div>

      {/* E. Duplicate Warning Modal */}
      <DuplicateWarningModal
        isOpen={duplicateModalState.isOpen}
        onClose={handleCloseDuplicateModal}
        duplicateData={duplicateModalState}
        onConfirmOverride={handleConfirmDuplicateOverride}
        isRetrying={duplicateModalState.isRetrying}
      />
    </div>
  );
};

export default AddExpensePage;
