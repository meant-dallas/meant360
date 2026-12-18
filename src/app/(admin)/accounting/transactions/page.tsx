'use client';

import { useEffect, useState, useCallback, useRef, Fragment } from 'react';
import { useSearchParams } from 'next/navigation';
import * as Sentry from '@sentry/nextjs';
import PageHeader from '@/components/ui/PageHeader';
import StatusBadge from '@/components/ui/StatusBadge';
import Modal from '@/components/ui/Modal';
import { formatCurrency, formatDate, todayCST } from '@/lib/utils';
import { CATEGORY_BUCKET_LABELS, CATEGORY_BUCKET_ORDER } from '@/lib/fin-category-buckets';
import { downloadExcel } from '@/lib/excel-export';
import { HiOutlineDocumentArrowDown } from 'react-icons/hi2';

interface Transaction {
  id: string;
  provider: string;
  type: string;
  grossAmount: string;
  fee: string;
  netAmount: string;
  payerName: string | null;
  description: string | null;
  transactionDate: string;
  status: string;
  categoryId: string | null;
  eventId: string | null;
  excluded: boolean;
  category: { id: string; name: string; type: string } | null;
  event: { id: string; name: string } | null;
  splits: Array<{ id: string; amount: string; categoryId: string | null; accountName: string | null; eventId: string | null; notes: string | null; category: { name: string; type: string } | null }>;
}

interface Category { id: string; name: string; type: string }
interface EventOption { id: string; name: string; date: string }
interface AccountOption { id: string; name: string }

// CATEGORY_BUCKET_LABELS / CATEGORY_BUCKET_ORDER now live in
// @/lib/fin-category-buckets — shared with the Categories page so both
// pages' dropdowns always agree on what buckets exist.

/** Mirrors classifyLineItem's fallback rule in fin-summary.service.ts: category type wins, uncategorized falls back to the raw ledger type. */
function bucketFor(categoryType: string | null | undefined, transactionType: string): string {
  return categoryType || (transactionType === 'refund' ? 'refund' : transactionType === 'expense' ? 'expense' : 'income');
}
function bucketLabelFor(categoryType: string | null | undefined, transactionType: string): string {
  const bucket = bucketFor(categoryType, transactionType);
  return (CATEGORY_BUCKET_LABELS as Record<string, string>)[bucket] ?? bucket;
}

/**
 * Raw ledger `type` only ever means one of two directions now — legacy
 * 'refund' rows are Outgoing at the ledger level (Refund lives purely as a
 * Category bucket, see CATEGORY_BUCKET_LABELS above). This normalizes the
 * display without touching the underlying raw value.
 */
function rawTypeLabelFor(transactionType: string): string {
  return transactionType === 'income' ? 'Incoming' : 'Outgoing';
}

function CategoryOptions({ categories }: { categories: Category[] }) {
  return (
    <>
      {CATEGORY_BUCKET_ORDER.map((bucket) => {
        const bucketCategories = categories.filter((c) => c.type === bucket);
        if (bucketCategories.length === 0) return null;
        return (
          <optgroup key={bucket} label={CATEGORY_BUCKET_LABELS[bucket]}>
            {bucketCategories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </optgroup>
        );
      })}
    </>
  );
}

/**
 * Category (bucket) + Subcategory (the actual FinCategory) as two dependent
 * dropdowns, instead of one flat list with visual optgroup headers — makes
 * "what bucket does this belong to" an explicit choice rather than
 * something you have to notice from a group label. Still resolves to a
 * single categoryId, so callers don't need to change their state shape.
 */
function CategoryAndSubcategoryPicker({
  categories, categoryId, onChange,
}: {
  categories: Category[];
  categoryId: string;
  onChange: (categoryId: string) => void;
}) {
  const selected = categories.find((c) => c.id === categoryId);
  const [bucket, setBucket] = useState(selected?.type || '');

  useEffect(() => {
    setBucket(categories.find((c) => c.id === categoryId)?.type || '');
  }, [categoryId, categories]);

  const subcategories = categories.filter((c) => c.type === bucket);

  return (
    <div className="grid grid-cols-2 gap-2">
      <select
        value={bucket}
        onChange={(e) => { setBucket(e.target.value); onChange(''); }}
        className="input w-full"
      >
        <option value="">-- Category --</option>
        {CATEGORY_BUCKET_ORDER.filter((b) => categories.some((c) => c.type === b)).map((b) => (
          <option key={b} value={b}>{CATEGORY_BUCKET_LABELS[b]}</option>
        ))}
      </select>
      <select
        value={categoryId}
        onChange={(e) => onChange(e.target.value)}
        disabled={!bucket}
        className="input w-full disabled:opacity-50"
      >
        <option value="">-- Subcategory --</option>
        {subcategories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select>
    </div>
  );
}

function SortableHeader({ field, label, sortBy, sortOrder, onSort, align = 'left', className = '' }: {
  field: string; label: string; sortBy: string; sortOrder: 'asc' | 'desc'; onSort: (field: string) => void; align?: 'left' | 'right'; className?: string
}) {
  const active = sortBy === field;
  return (
    <th
      className={`p-3 text-${align} font-semibold text-gray-600 dark:text-gray-400 cursor-pointer select-none hover:text-gray-900 dark:hover:text-gray-200 ${className}`}
      onClick={() => onSort(field)}
    >
      {label}
      <span className="ml-1 text-xs">
        {active ? (sortOrder === 'asc' ? '▲' : '▼') : '⇅'}
      </span>
    </th>
  );
}

export default function TransactionsPage() {
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [total, setTotal] = useState(0);
  const [sumGross, setSumGross] = useState(0);
  const [sumFee, setSumFee] = useState(0);
  const [sumNet, setSumNet] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [expandedRow, setExpandedRow] = useState<string | null>(null);

  const searchParams = useSearchParams();
  const urlEventId = searchParams.get('eventId') || '';

  const [statusFilter, setStatusFilter] = useState('');
  const [providerFilter, setProviderFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [categoryTypeFilter, setCategoryTypeFilter] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [eventFilter, setEventFilter] = useState(urlEventId);
  // Deep-linked from an event's finance pane — that pane shows all-time
  // totals, so default to all-time here too instead of "this year" so the
  // filtered list and its summary bar match what the user just saw.
  const [startDate, setStartDate] = useState(urlEventId ? '1970-01-01' : `${new Date().getFullYear()}-01-01`);
  const [endDate, setEndDate] = useState(todayCST());
  const [sortBy, setSortBy] = useState('transactionDate');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');

  const [categories, setCategories] = useState<Category[]>([]);
  const [events, setEvents] = useState<EventOption[]>([]);
  const [accounts, setAccounts] = useState<AccountOption[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [showManual, setShowManual] = useState(false);
  const [showClassify, setShowClassify] = useState(false);
  const [showUpload, setShowUpload] = useState(false);
  const [showSync, setShowSync] = useState(false);
  const [syncProvider, setSyncProvider] = useState<'square' | 'paypal'>('square');
  const [syncing, setSyncing] = useState(false);
  const [syncResult, setSyncResult] = useState<{ imported: number; skipped: number; updated?: number; total: number } | null>(null);
  const [classifyCatId, setClassifyCatId] = useState('');
  const [classifyEventId, setClassifyEventId] = useState('');
  const [classifyType, setClassifyType] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [showSplit, setShowSplit] = useState(false);
  const [splitTxn, setSplitTxn] = useState<Transaction | null>(null);
  const [splitRows, setSplitRows] = useState<Array<{ categoryId: string; subCategory: string; amount: string; notes: string }>>([
    { categoryId: '', subCategory: '', amount: '', notes: '' },
    { categoryId: '', subCategory: '', amount: '', notes: '' },
  ]);
  const [splitSaving, setSplitSaving] = useState(false);
  const [editingDesc, setEditingDesc] = useState<string | null>(null);
  const [editDescValue, setEditDescValue] = useState('');
  const [editingEvent, setEditingEvent] = useState<string | null>(null);
  const [editEventValue, setEditEventValue] = useState('');

  const [manualForm, setManualForm] = useState({
    type: 'income',
    provider: 'zelle',
    grossAmount: '',
    description: '',
    transactionDate: todayCST(),
    status: 'Completed',
    categoryId: '',
    eventId: '',
    payerName: '',
    notes: '',
  });

  // Shared with the export handler below, so "download everything matching
  // the current filters" can never drift from what the table itself shows.
  const buildFilterParams = useCallback(() => {
    const params = new URLSearchParams();
    if (statusFilter) params.set('status', statusFilter);
    if (providerFilter) params.set('provider', providerFilter);
    if (typeFilter) params.set('type', typeFilter);
    if (categoryTypeFilter && categoryFilter !== 'uncategorized') params.set('categoryType', categoryTypeFilter);
    if (categoryFilter) params.set('categoryId', categoryFilter);
    if (eventFilter) params.set('eventId', eventFilter);
    if (startDate) params.set('startDate', startDate);
    if (endDate) params.set('endDate', endDate);
    params.set('sortBy', sortBy);
    params.set('sortOrder', sortOrder);
    return params;
  }, [statusFilter, providerFilter, typeFilter, categoryTypeFilter, categoryFilter, eventFilter, startDate, endDate, sortBy, sortOrder]);

  const fetchTransactions = useCallback(async () => {
    setLoading(true);
    try {
      const params = buildFilterParams();
      params.set('page', String(page));
      params.set('pageSize', '25');

      const res = await fetch(`/api/fin/transactions?${params}`);
      const json = await res.json();
      if (json.success) {
        setTransactions(json.data.data);
        setTotal(json.data.total);
        setTotalPages(json.data.totalPages);
        setSumGross(json.data.sumGross ?? 0);
        setSumFee(json.data.sumFee ?? 0);
        setSumNet(json.data.sumNet ?? 0);
      }
    } catch (err) {
      console.error('Failed to fetch transactions:', err);
      Sentry.captureException(err, { extra: { context: 'Transactions fetch' } });
    } finally {
      setLoading(false);
    }
  }, [buildFilterParams, page]);

  const [exporting, setExporting] = useState(false);
  const handleExportExcel = useCallback(async () => {
    setExporting(true);
    try {
      const params = buildFilterParams();
      params.set('page', '1');
      params.set('pageSize', '100000');
      const res = await fetch(`/api/fin/transactions?${params}`);
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'Failed to fetch transactions for export');
      const rows: Transaction[] = json.data.data;
      await downloadExcel(
        `transactions_${todayCST()}`,
        'Transactions',
        [
          { header: 'Date', value: (r: Transaction) => formatDate(r.transactionDate) },
          { header: 'Description', value: (r: Transaction) => r.description || '' },
          { header: 'Payer', value: (r: Transaction) => r.payerName || '' },
          { header: 'Source', value: (r: Transaction) => r.provider },
          { header: 'Type', value: (r: Transaction) => rawTypeLabelFor(r.type) },
          { header: 'Category', value: (r: Transaction) => (r.splits.length ? 'Split' : bucketLabelFor(r.category?.type, r.type)) },
          { header: 'Subcategory', value: (r: Transaction) => (r.splits.length ? '' : r.category?.name || 'Uncategorized') },
          { header: 'Event', value: (r: Transaction) => r.event?.name || '' },
          { header: 'Gross', value: (r: Transaction) => parseFloat(r.grossAmount || '0') },
          { header: 'Fees', value: (r: Transaction) => parseFloat(r.fee || '0') },
          { header: 'Net', value: (r: Transaction) => parseFloat(r.netAmount || '0') },
          { header: 'Status', value: (r: Transaction) => r.status },
          { header: 'Excluded', value: (r: Transaction) => (r.excluded ? 'Yes' : 'No') },
        ],
        rows,
      );
    } catch (err) {
      console.error('Failed to export transactions:', err);
      Sentry.captureException(err, { extra: { context: 'Transactions export' } });
    } finally {
      setExporting(false);
    }
  }, [buildFilterParams]);

  const fetchMeta = useCallback(async () => {
    try {
      const [catRes, eventRes, acctRes] = await Promise.all([
        fetch('/api/fin/categories'),
        fetch('/api/events'),
        fetch('/api/fin/accounts'),
      ]);
      const catJson = await catRes.json();
      const eventJson = await eventRes.json();
      const acctJson = await acctRes.json();
      if (catJson.success) {
        const sorted = [...catJson.data].sort((a: Category, b: Category) => a.name.localeCompare(b.name));
        setCategories(sorted);
      }
      if (eventJson.success) {
        // /api/events sorts alphabetically for every "pick an event" dropdown
        // app-wide — re-sorted here by date (newest first, oldest at the
        // bottom) just for this page's filter, without touching that shared order.
        const sorted = [...eventJson.data].sort((a: { date: string }, b: { date: string }) => b.date.localeCompare(a.date));
        setEvents(sorted.map((e: { id: string; name: string; date: string }) => ({ id: e.id, name: e.name, date: e.date })));
      }
      if (acctJson.success) setAccounts(acctJson.data.map((a: { id: string; name: string }) => ({ id: a.id, name: a.name })));
    } catch {}
  }, []);

  useEffect(() => { fetchTransactions(); }, [fetchTransactions]);
  useEffect(() => { fetchMeta(); }, [fetchMeta]);

  const toggleSelect = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const toggleAll = () => {
    if (selected.size === transactions.length) setSelected(new Set());
    else setSelected(new Set(transactions.map((t) => t.id)));
  };

  const handleClassify = async () => {
    if (!classifyCatId || selected.size === 0) return;
    try {
      const res = await fetch('/api/fin/classify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          transactionIds: Array.from(selected),
          categoryId: classifyCatId,
          eventId: classifyEventId || undefined,
          type: classifyType || undefined,
        }),
      });
      const json = await res.json();
      if (json.success) {
        setShowClassify(false);
        setSelected(new Set());
        setClassifyCatId('');
        setClassifyEventId('');
        setClassifyType('');
        fetchTransactions();
      } else {
        alert(json.error || 'Failed to categorize');
      }
    } catch (err) {
      console.error('Classify failed:', err);
      Sentry.captureException(err, { extra: { context: 'Transaction classify' } });
      alert('Failed to categorize. Please try again.');
    }
  };

  const handleToggleExclude = async (txn: Transaction) => {
    try {
      await fetch('/api/fin/transactions', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: txn.id, excluded: !txn.excluded }),
      });
      fetchTransactions();
    } catch {}
  };

  const handleDelete = async (id: string) => {
    if (!confirm('Delete this transaction?')) return;
    try {
      await fetch('/api/fin/transactions', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id }),
      });
      fetchTransactions();
    } catch {}
  };

  const handleOpenSplit = (txn: Transaction) => {
    setSplitTxn(txn);
    if (txn.splits.length > 0) {
      setSplitRows(txn.splits.map((s) => ({
        categoryId: s.categoryId || '',
        subCategory: s.eventId ? `event:${s.eventId}` : s.accountName ? `account:${s.accountName}` : '',
        amount: String(Number(s.amount)),
        notes: s.notes || '',
      })));
    } else {
      setSplitRows([
        { categoryId: '', subCategory: '', amount: '', notes: '' },
        { categoryId: '', subCategory: '', amount: '', notes: '' },
      ]);
    }
    setShowSplit(true);
  };

  const handleRemoveSplits = async (txnId: string) => {
    if (!confirm('Remove all splits from this transaction?')) return;
    try {
      const res = await fetch('/api/fin/splits', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ transactionId: txnId }),
      });
      const json = await res.json();
      if (json.success) {
        fetchTransactions();
      } else {
        alert(json.error || 'Failed to remove splits');
      }
    } catch {
      alert('Failed to remove splits');
    }
  };

  const splitTotal = splitRows.reduce((sum, r) => sum + (parseFloat(r.amount) || 0), 0);
  const splitNet = splitTxn ? Math.abs(Number(splitTxn.netAmount)) : 0;
  const splitRemaining = splitNet - splitTotal;

  const handleSaveSplit = async () => {
    if (!splitTxn) return;
    const validRows = splitRows.filter((r) => r.amount && parseFloat(r.amount) > 0);
    if (validRows.length < 2) { alert('At least 2 split rows with amounts are required.'); return; }
    if (!validRows.every((r) => r.categoryId)) { alert('Every split row must have a category.'); return; }
    if (Math.abs(splitRemaining) > 0.01) { alert(`Split amounts must equal ${formatCurrency(splitNet)}. Remaining: ${formatCurrency(splitRemaining)}`); return; }

    setSplitSaving(true);
    try {
      const res = await fetch('/api/fin/splits', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          transactionId: splitTxn.id,
          splits: validRows.map((r) => {
            const isEvent = r.subCategory.startsWith('event:');
            const isAccount = r.subCategory.startsWith('account:');
            return {
              categoryId: r.categoryId,
              eventId: isEvent ? r.subCategory.slice(6) : undefined,
              accountName: isAccount ? r.subCategory.slice(8) : undefined,
              amount: parseFloat(r.amount),
              notes: r.notes || undefined,
            };
          }),
        }),
      });
      const json = await res.json();
      if (json.success) {
        setShowSplit(false);
        fetchTransactions();
      } else {
        alert(json.error || 'Failed to save splits');
      }
    } catch {
      alert('Failed to save splits');
    } finally {
      setSplitSaving(false);
    }
  };

  const handleManualCreate = async () => {
    const amount = parseFloat(manualForm.grossAmount);
    if (isNaN(amount)) return;
    try {
      const res = await fetch('/api/fin/transactions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: manualForm.provider,
          type: manualForm.type,
          grossAmount: amount,
          status: manualForm.status,
          description: manualForm.description,
          transactionDate: manualForm.transactionDate,
          categoryId: manualForm.categoryId || undefined,
          eventId: manualForm.eventId || undefined,
          payerName: manualForm.payerName || undefined,
          notes: manualForm.notes || undefined,
        }),
      });
      const json = await res.json();
      if (json.success) {
        setShowManual(false);
        setManualForm({ type: 'income', provider: 'zelle', grossAmount: '', description: '', transactionDate: todayCST(), status: 'Completed', categoryId: '', eventId: '', payerName: '', notes: '' });
        fetchTransactions();
      }
    } catch (err) {
      console.error('Create failed:', err);
      Sentry.captureException(err, { extra: { context: 'Transaction create' } });
    }
  };

  const handleSync = async (provider: 'square' | 'paypal') => {
    setSyncProvider(provider);
    setShowSync(true);
    setSyncing(true);
    setSyncResult(null);
    try {
      const res = await fetch('/api/fin/transactions/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider, startDate, endDate }),
      });
      const json = await res.json();
      if (json.success) {
        setSyncResult(json.data);
        fetchTransactions();
      } else {
        alert(json.error || `Failed to sync ${provider}`);
        setShowSync(false);
      }
    } catch (err) {
      console.error('Sync failed:', err);
      Sentry.captureException(err, { extra: { context: 'Transaction sync', provider } });
      alert(`Sync failed. Check that ${provider} credentials are configured.`);
      setShowSync(false);
    } finally {
      setSyncing(false);
    }
  };

  const handleZelleUpload = async () => {
    const file = fileInputRef.current?.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      const text = await file.text();
      const lines = text.trim().split('\n');
      if (lines.length < 2) { alert('CSV must have a header row and at least one data row.'); return; }

      const header = lines[0].toLowerCase();
      const dateIdx = header.split(',').findIndex((h) => h.trim().includes('date'));
      const descIdx = header.split(',').findIndex((h) => h.trim().includes('desc') || h.trim().includes('memo') || h.trim().includes('name'));
      const amountIdx = header.split(',').findIndex((h) => h.trim().includes('amount'));

      if (dateIdx === -1 || amountIdx === -1) {
        alert('CSV must have Date and Amount columns.');
        return;
      }

      const rows = [];
      for (let i = 1; i < lines.length; i++) {
        const cols = lines[i].split(',').map((c) => c.trim().replace(/^"|"$/g, ''));
        const amount = parseFloat(cols[amountIdx]);
        if (isNaN(amount)) continue;
        rows.push({
          date: cols[dateIdx],
          description: descIdx >= 0 ? cols[descIdx] : undefined,
          amount,
          type: amount >= 0 ? 'income' as const : 'expense' as const,
        });
      }

      if (rows.length === 0) { alert('No valid rows found in CSV.'); return; }

      const res = await fetch('/api/fin/transactions/upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rows }),
      });
      const json = await res.json();
      if (json.success) {
        alert(`Imported ${json.data.imported} Zelle transactions.`);
        setShowUpload(false);
        fetchTransactions();
      } else {
        alert(json.error || 'Upload failed');
      }
    } catch (err) {
      console.error('Upload failed:', err);
      Sentry.captureException(err, { extra: { context: 'Zelle CSV upload' } });
      alert('Failed to parse or upload CSV.');
    } finally {
      setUploading(false);
    }
  };

  const handleSort = (field: string) => {
    if (sortBy === field) {
      setSortOrder(sortOrder === 'asc' ? 'desc' : 'asc');
    } else {
      setSortBy(field);
      setSortOrder('desc');
    }
    setPage(1);
  };

  const handleSaveDescription = async (txnId: string) => {
    try {
      await fetch('/api/fin/transactions', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: txnId, description: editDescValue }),
      });
      setEditingDesc(null);
      fetchTransactions();
    } catch {}
  };

  const handleSaveEvent = async (txnId: string, eventId: string) => {
    try {
      await fetch('/api/fin/transactions', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: txnId, eventId: eventId || null }),
      });
      setEditingEvent(null);
      fetchTransactions();
    } catch {}
  };

  return (
    <div>
      <PageHeader
        title="Transactions"
        action={
          <div className="flex gap-2 flex-wrap">
            <button onClick={() => handleSync('square')} className="btn btn-primary text-sm">Sync Square</button>
            <button onClick={() => handleSync('paypal')} className="btn btn-primary text-sm">Sync PayPal</button>
            <button onClick={() => setShowUpload(true)} className="btn btn-primary text-sm">Upload Zelle CSV</button>
            <button onClick={handleExportExcel} disabled={exporting} className="btn btn-secondary text-sm flex items-center gap-1.5 disabled:opacity-50" title="Download all transactions matching the current filters as Excel">
              <HiOutlineDocumentArrowDown className="w-4 h-4" /> {exporting ? 'Exporting…' : 'Export Excel'}
            </button>
            <button onClick={() => setShowManual(true)} className="btn btn-primary text-sm">+ Add Transaction</button>
          </div>
        }
      />

      {/* Filters */}
      <div className="card p-4 mb-4">
        <div className="flex flex-wrap gap-2 items-center">
          <select value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }} className="input text-sm py-1.5 w-auto min-w-[130px]">
            <option value="">All Statuses</option>
            <option value="Completed">Completed</option>
            <option value="Pending">Pending</option>
          </select>
          <select value={providerFilter} onChange={(e) => { setProviderFilter(e.target.value); setPage(1); }} className="input text-sm py-1.5 w-auto min-w-[120px]">
            <option value="">All Sources</option>
            <option value="square">Square</option>
            <option value="paypal">PayPal</option>
            <option value="zelle">Zelle</option>
            <option value="check">Check</option>
            <option value="cash">Cash</option>
          </select>
          <select value={typeFilter} onChange={(e) => { setTypeFilter(e.target.value); setPage(1); }} className="input text-sm py-1.5 w-auto min-w-[110px]">
            <option value="">All Types</option>
            <option value="income">Incoming</option>
            <option value="expense">Outgoing</option>
          </select>
          <select
            value={categoryFilter === 'uncategorized' ? 'uncategorized' : categoryTypeFilter}
            onChange={(e) => {
              const val = e.target.value;
              setCategoryFilter('');
              setPage(1);
              if (val === 'uncategorized') { setCategoryTypeFilter(''); setCategoryFilter('uncategorized'); }
              else setCategoryTypeFilter(val);
            }}
            className="input text-sm py-1.5 w-auto min-w-[140px]"
          >
            <option value="">All Categories</option>
            <option value="income">Income</option>
            <option value="expense">Expense</option>
            <option value="refund">Refund</option>
            <option value="transfer">Internal Transfer</option>
            {categories.some((c) => c.type === 'do_not_consider') && (
              <option value="do_not_consider">Do Not Consider (legacy)</option>
            )}
            <option value="uncategorized">Uncategorized</option>
          </select>
          <select
            value={categoryFilter === 'uncategorized' ? '' : categoryFilter}
            onChange={(e) => { setCategoryFilter(e.target.value); setPage(1); }}
            disabled={categoryFilter === 'uncategorized'}
            className="input text-sm py-1.5 w-auto min-w-[140px] disabled:opacity-50"
          >
            <option value="">All Subcategories</option>
            {categories
              .filter((c) => !categoryTypeFilter || c.type === categoryTypeFilter)
              .map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <select value={eventFilter} onChange={(e) => { setEventFilter(e.target.value); setPage(1); }} className="input text-sm py-1.5 w-auto min-w-[130px]">
            <option value="">All Events</option>
            {events.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
          </select>
          <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className="input text-sm py-1.5 w-auto" />
          <span className="text-gray-400 text-sm">to</span>
          <input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} className="input text-sm py-1.5 w-auto" />
        </div>

        {selected.size > 0 && (
          <div className="flex gap-2 mt-3 items-center pt-3 border-t border-gray-200 dark:border-gray-700">
            <span className="text-sm text-gray-600 dark:text-gray-400">{selected.size} selected</span>
            <button onClick={() => setShowClassify(true)} className="btn btn-outline text-sm py-1">
              Categorize ({selected.size})
            </button>
          </div>
        )}
      </div>

      {/* Total Sum */}
      {!loading && transactions.length > 0 && (
        <div className="card p-3 mb-4 flex flex-wrap gap-6 items-center text-sm">
          <span className="text-gray-500 dark:text-gray-400 font-medium">{total} transactions</span>
          <div>
            <span className="text-gray-500 dark:text-gray-400">Gross:</span>{' '}
            <span className={`font-semibold ${sumGross < 0 ? 'text-red-600 dark:text-red-400' : ''}`}>{formatCurrency(sumGross)}</span>
          </div>
          <div>
            <span className="text-gray-500 dark:text-gray-400">Fees:</span>{' '}
            <span className="font-semibold text-orange-600 dark:text-orange-400">{formatCurrency(sumFee)}</span>
          </div>
          <div>
            <span className="text-gray-500 dark:text-gray-400">Net:</span>{' '}
            <span className={`font-semibold ${sumNet < 0 ? 'text-red-600 dark:text-red-400' : ''}`}>{formatCurrency(sumNet)}</span>
          </div>
        </div>
      )}

      {/* Table */}
      <div className="card overflow-x-auto">
        <table className="w-full text-sm table-fixed">
          <thead>
            <tr className="border-b border-gray-200 dark:border-gray-700">
              <th className="p-3 text-left w-10">
                <input type="checkbox" checked={selected.size === transactions.length && transactions.length > 0} onChange={toggleAll} className="accent-primary-600" />
              </th>
              <SortableHeader field="transactionDate" label="Date" sortBy={sortBy} sortOrder={sortOrder} onSort={handleSort} className="w-24" />
              <SortableHeader field="description" label="Description" sortBy={sortBy} sortOrder={sortOrder} onSort={handleSort} className="min-w-[180px]" />
              <SortableHeader field="payerName" label="Payer" sortBy={sortBy} sortOrder={sortOrder} onSort={handleSort} className="w-32" />
              <SortableHeader field="provider" label="Source" sortBy={sortBy} sortOrder={sortOrder} onSort={handleSort} className="w-24" />
              <SortableHeader field="type" label="Type" sortBy={sortBy} sortOrder={sortOrder} onSort={handleSort} className="w-20" />
              <th className="p-3 text-left font-semibold text-gray-600 dark:text-gray-400 w-28">Category</th>
              <th className="p-3 text-left font-semibold text-gray-600 dark:text-gray-400 w-28">Subcategory</th>
              <th className="p-3 text-left font-semibold text-gray-600 dark:text-gray-400 w-28">Event</th>
              <SortableHeader field="grossAmount" label="Gross" sortBy={sortBy} sortOrder={sortOrder} onSort={handleSort} align="right" className="w-24" />
              <SortableHeader field="fee" label="Fees" sortBy={sortBy} sortOrder={sortOrder} onSort={handleSort} align="right" className="w-24" />
              <SortableHeader field="netAmount" label="Net" sortBy={sortBy} sortOrder={sortOrder} onSort={handleSort} align="right" className="w-24" />
              <SortableHeader field="status" label="Status" sortBy={sortBy} sortOrder={sortOrder} onSort={handleSort} className="w-24 text-center" />
              <th className="p-3 text-center font-semibold text-gray-600 dark:text-gray-400 w-36">Actions</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={14} className="p-8 text-center text-gray-400">Loading...</td></tr>
            ) : transactions.length === 0 ? (
              <tr><td colSpan={14} className="p-8 text-center text-gray-400">No transactions found</td></tr>
            ) : transactions.map((txn) => {
              const gross = Number(txn.grossAmount);
              const fee = Number(txn.fee);
              const net = Number(txn.netAmount);
              const hasSplits = txn.splits.length > 0;
              const isUncategorized = !txn.categoryId && !hasSplits;
              const bucket = bucketFor(txn.category?.type, txn.type);
              const isIncomeBucket = bucket === 'income';
              const isExpanded = expandedRow === txn.id;
              return (
                <Fragment key={txn.id}>
                  <tr
                    className={`border-b border-gray-100 dark:border-gray-800 hover:bg-gray-50 dark:hover:bg-gray-800/50 cursor-pointer ${txn.excluded ? 'opacity-50' : ''} ${isUncategorized ? 'bg-yellow-50/50 dark:bg-yellow-900/10' : ''} ${isExpanded ? 'bg-blue-50/50 dark:bg-blue-900/10' : ''}`}
                    onClick={() => setExpandedRow(isExpanded ? null : txn.id)}
                  >
                    <td className="px-3 py-1" onClick={(e) => e.stopPropagation()}>
                      <input type="checkbox" checked={selected.has(txn.id)} onChange={() => toggleSelect(txn.id)} className="accent-primary-600" />
                    </td>
                    <td className="px-3 py-1 whitespace-nowrap" title={new Date(txn.transactionDate).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' })}>{new Date(txn.transactionDate).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })}</td>
                    <td className="px-3 py-1" onClick={(e) => e.stopPropagation()}>
                      {editingDesc === txn.id ? (
                        <input
                          autoFocus
                          value={editDescValue}
                          onChange={(e) => setEditDescValue(e.target.value)}
                          onBlur={() => handleSaveDescription(txn.id)}
                          onKeyDown={(e) => { if (e.key === 'Enter') handleSaveDescription(txn.id); if (e.key === 'Escape') setEditingDesc(null); }}
                          className="input w-full text-sm py-0.5"
                        />
                      ) : (
                        <div
                          className="truncate cursor-text hover:bg-gray-100 dark:hover:bg-gray-700 rounded px-1 -mx-1"
                          onClick={() => { setEditingDesc(txn.id); setEditDescValue(txn.description || ''); }}
                          title={txn.description || 'Click to edit'}
                        >
                          {txn.description || '--'}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-1" title={txn.payerName || ''}>
                      <div className="truncate">{txn.payerName || '--'}</div>
                    </td>
                    <td className="px-3 py-1 capitalize" title={txn.provider}>{txn.provider}</td>
                    <td className="px-3 py-1" title={`Raw ledger type: ${txn.type}${txn.type === 'refund' ? ' (legacy)' : ''}`}>
                      {rawTypeLabelFor(txn.type)}
                    </td>
                    <td className="px-3 py-1" title={hasSplits ? 'See splits below' : bucketLabelFor(txn.category?.type, txn.type)}>
                      <div className="truncate">{hasSplits ? <span className="text-gray-400">--</span> : bucketLabelFor(txn.category?.type, txn.type)}</div>
                    </td>
                    <td className="px-3 py-1" title={hasSplits ? 'Split' : (txn.category?.name || 'Uncategorized')}>
                      <div className="truncate">{hasSplits ? <span className="text-purple-600 dark:text-purple-400">Split</span> : (txn.category?.name || <span className="text-yellow-600">Uncat.</span>)}</div>
                    </td>
                    <td className="px-3 py-1" onClick={(e) => e.stopPropagation()}>
                      {editingEvent === txn.id ? (
                        <select
                          autoFocus
                          value={editEventValue}
                          onChange={(e) => { setEditEventValue(e.target.value); handleSaveEvent(txn.id, e.target.value); }}
                          onBlur={() => setEditingEvent(null)}
                          className="input w-full text-sm py-0.5"
                        >
                          <option value="">-- None --</option>
                          {events.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
                        </select>
                      ) : (
                        <div
                          className="truncate cursor-pointer hover:bg-gray-100 dark:hover:bg-gray-700 rounded px-1 -mx-1"
                          onClick={() => { setEditingEvent(txn.id); setEditEventValue(txn.eventId || ''); }}
                          title={txn.event?.name || 'Click to assign event'}
                        >
                          {txn.event?.name || <span className="text-gray-400">--</span>}
                        </div>
                      )}
                    </td>
                    <td className={`px-3 py-1 text-right font-semibold ${isIncomeBucket ? 'text-green-600 dark:text-green-400' : 'text-red-600 dark:text-red-400'}`} title={hasSplits ? 'See splits below' : `Gross: $${Math.abs(gross).toFixed(2)}`}>
                      {hasSplits ? <span className="text-gray-400">--</span> : <>{isIncomeBucket ? '+' : '-'}{formatCurrency(Math.abs(gross))}</>}
                    </td>
                    <td className="px-3 py-1 text-right text-orange-600 dark:text-orange-400" title={fee > 0 ? `Processing fee: $${fee.toFixed(2)}` : 'No fees'}>
                      {hasSplits ? <span className="text-gray-400">--</span> : fee > 0 ? `-${formatCurrency(fee)}` : '--'}
                    </td>
                    <td className={`px-3 py-1 text-right font-semibold ${isIncomeBucket ? 'text-green-600 dark:text-green-400' : 'text-red-600 dark:text-red-400'}`} title={hasSplits ? 'See splits below' : `Net: $${Math.abs(net).toFixed(2)} (Gross $${Math.abs(gross).toFixed(2)} − Fees $${fee.toFixed(2)})`}>
                      {hasSplits ? <span className="text-gray-400">--</span> : <>{isIncomeBucket ? '+' : '-'}{formatCurrency(Math.abs(net))}</>}
                    </td>
                    <td className="px-3 py-1 text-center" title={`${txn.status} • ${txn.type} • ${txn.excluded ? 'Excluded' : 'Included'}`}>
                      <StatusBadge status={txn.status} />
                    </td>
                    <td className="px-3 py-1 text-center" onClick={(e) => e.stopPropagation()}>
                      <div className="flex gap-1 justify-center flex-wrap">
                        {!hasSplits ? (
                          <button onClick={() => handleOpenSplit(txn)} className="text-xs px-2 py-0.5 rounded bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400" title="Split">Split</button>
                        ) : (
                          <>
                            <button onClick={() => handleOpenSplit(txn)} className="text-xs px-2 py-0.5 rounded bg-purple-100 text-purple-700 dark:bg-purple-900/30 dark:text-purple-400" title="Edit splits">Edit Split</button>
                            <button onClick={() => handleRemoveSplits(txn.id)} className="text-xs px-2 py-0.5 rounded bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-400" title="Remove all splits">Unsplit</button>
                          </>
                        )}
                        <button
                          onClick={() => handleToggleExclude(txn)}
                          className={`text-xs px-2 py-0.5 rounded ${txn.excluded ? 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400' : 'bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-400'}`}
                          title={txn.excluded ? 'Include in reports' : 'Exclude from reports'}
                        >
                          {txn.excluded ? 'Include' : 'Exclude'}
                        </button>
                      </div>
                    </td>
                  </tr>
                  {hasSplits && txn.splits.filter((s) => !categoryFilter || s.categoryId === categoryFilter).map((s) => {
                    const splitEventName = s.eventId ? events.find((ev) => ev.id === s.eventId)?.name : null;
                    const subCatLabel = splitEventName || s.accountName || '';
                    return (
                      <tr key={s.id} className="border-b border-gray-100 dark:border-gray-800 bg-purple-50/40 dark:bg-purple-900/5 text-xs">
                        <td className="p-2" />
                        <td className="p-2" />
                        <td className="p-2 pl-6" colSpan={2}>
                          <span className="text-purple-600 dark:text-purple-400">↳</span>{' '}
                          <span className="text-gray-700 dark:text-gray-300">{s.notes || 'Split'}</span>
                        </td>
                        <td className="p-2" />
                        <td className="p-2" />
                        <td className="p-2" title={bucketLabelFor(s.category?.type, txn.type)}>
                          <span className="text-gray-700 dark:text-gray-300">{bucketLabelFor(s.category?.type, txn.type)}</span>
                        </td>
                        <td className="p-2" title={s.category?.name || ''}>
                          <span className="text-gray-700 dark:text-gray-300">{s.category?.name || '--'}</span>
                        </td>
                        <td className="p-2" title={subCatLabel}>
                          {subCatLabel && <span className="text-gray-600 dark:text-gray-400">{subCatLabel}</span>}
                        </td>
                        <td className="p-2 text-right font-medium text-purple-700 dark:text-purple-400" colSpan={3}>
                          {formatCurrency(Number(s.amount))}
                        </td>
                        <td className="p-2" />
                        <td className="p-2" />
                      </tr>
                    );
                  })}
                  {isExpanded && (
                    <tr className="bg-gray-50/80 dark:bg-gray-800/50">
                      <td colSpan={14} className="px-6 py-4">
                        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-sm">
                          <div>
                            <span className="text-gray-500 dark:text-gray-400 text-xs block">Description</span>
                            <span className="text-gray-900 dark:text-gray-100">{txn.description || '--'}</span>
                          </div>
                          <div>
                            <span className="text-gray-500 dark:text-gray-400 text-xs block">Payer</span>
                            <span className="text-gray-900 dark:text-gray-100">{txn.payerName || '--'}</span>
                          </div>
                          <div>
                            <span className="text-gray-500 dark:text-gray-400 text-xs block">Category</span>
                            <span className="text-gray-900 dark:text-gray-100">{txn.category?.name || 'Uncategorized'}</span>
                          </div>
                          <div>
                            <span className="text-gray-500 dark:text-gray-400 text-xs block">Event</span>
                            <span className="text-gray-900 dark:text-gray-100">{txn.event?.name || '--'}</span>
                          </div>
                          <div>
                            <span className="text-gray-500 dark:text-gray-400 text-xs block">Type</span>
                            <span className="text-gray-900 dark:text-gray-100" title={`Raw ledger type: ${txn.type}`}>{rawTypeLabelFor(txn.type)}</span>
                          </div>
                          <div>
                            <span className="text-gray-500 dark:text-gray-400 text-xs block">Full Date</span>
                            <span className="text-gray-900 dark:text-gray-100">{new Date(txn.transactionDate).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' })}</span>
                          </div>
                          <div>
                            <span className="text-gray-500 dark:text-gray-400 text-xs block">Gross / Fees / Net</span>
                            <span className="text-gray-900 dark:text-gray-100">
                              {formatCurrency(Math.abs(gross))} − {formatCurrency(fee)} = {formatCurrency(Math.abs(net))}
                            </span>
                          </div>
                          <div>
                            <span className="text-gray-500 dark:text-gray-400 text-xs block">Flags</span>
                            <span className="text-gray-900 dark:text-gray-100">
                              {txn.excluded ? 'Excluded' : 'Included'}{hasSplits ? ' • Split' : ''}
                            </span>
                          </div>
                        </div>
                        <div className="mt-3 pt-3 border-t border-gray-200 dark:border-gray-700 flex gap-2">
                          {hasSplits && (
                            <button onClick={() => handleRemoveSplits(txn.id)} className="text-xs px-2 py-1 rounded bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-400">Unsplit</button>
                          )}
                          {txn.provider === 'manual' && (
                            <button onClick={() => handleDelete(txn.id)} className="text-xs px-2 py-1 rounded bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400">Delete</button>
                          )}
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>

        {totalPages > 1 && (
          <div className="flex items-center justify-between p-4 border-t border-gray-200 dark:border-gray-700">
            <span className="text-sm text-gray-500">Page {page} of {totalPages} ({total} total)</span>
            <div className="flex gap-1">
              <button disabled={page <= 1} onClick={() => setPage(page - 1)} className="btn btn-outline text-xs py-1 px-3">Prev</button>
              <button disabled={page >= totalPages} onClick={() => setPage(page + 1)} className="btn btn-outline text-xs py-1 px-3">Next</button>
            </div>
          </div>
        )}
      </div>

      {/* Classify Modal */}
      <Modal open={showClassify} onClose={() => { setShowClassify(false); setClassifyType(''); }} title="Categorize Transactions">
        <p className="text-sm text-gray-500 dark:text-gray-400 mb-4">
          Assign a category to {selected.size} selected transaction{selected.size !== 1 ? 's' : ''}.
        </p>
        <label className="block text-sm font-medium mb-1">Type</label>
        <select value={classifyType} onChange={(e) => setClassifyType(e.target.value)} className="input w-full mb-3">
          <option value="">-- Auto (from category) --</option>
          <option value="income">Incoming</option>
          <option value="expense">Outgoing</option>
        </select>
        <label className="block text-sm font-medium mb-1">Category</label>
        <div className="mb-3">
          <CategoryAndSubcategoryPicker categories={categories} categoryId={classifyCatId} onChange={setClassifyCatId} />
        </div>
        <label className="block text-sm font-medium mb-1">Event (optional)</label>
        <select value={classifyEventId} onChange={(e) => setClassifyEventId(e.target.value)} className="input w-full mb-4">
          <option value="">-- No event --</option>
          {events.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
        </select>
        <div className="flex gap-2 justify-end">
          <button onClick={() => { setShowClassify(false); setClassifyType(''); }} className="btn btn-outline">Cancel</button>
          <button onClick={handleClassify} disabled={!classifyCatId} className="btn btn-primary">Categorize</button>
        </div>
      </Modal>

      {/* Manual Entry Modal */}
      <Modal open={showManual} onClose={() => setShowManual(false)} title="Add Transaction">
        <label className="block text-sm font-medium mb-1">Type</label>
        <select value={manualForm.type} onChange={(e) => setManualForm({ ...manualForm, type: e.target.value })} className="input w-full mb-3">
          <option value="income">Incoming (money received)</option>
          <option value="expense">Outgoing (money paid out)</option>
        </select>
        <label className="block text-sm font-medium mb-1">Source</label>
        <select value={manualForm.provider} onChange={(e) => setManualForm({ ...manualForm, provider: e.target.value })} className="input w-full mb-3">
          <option value="paypal">PayPal</option>
          <option value="square">Square</option>
          <option value="zelle">Zelle</option>
          <option value="check">Check</option>
          <option value="cash">Cash</option>
        </select>
        <label className="block text-sm font-medium mb-1">Status</label>
        <select value={manualForm.status} onChange={(e) => setManualForm({ ...manualForm, status: e.target.value })} className="input w-full mb-3">
          <option value="Completed">Completed</option>
          <option value="Pending">Pending</option>
        </select>
        <label className="block text-sm font-medium mb-1">Description</label>
        <input value={manualForm.description} onChange={(e) => setManualForm({ ...manualForm, description: e.target.value })} className="input w-full mb-3" placeholder="e.g., Venue deposit for Holi event" />
        <label className="block text-sm font-medium mb-1">Amount</label>
        <input type="number" step="0.01" value={manualForm.grossAmount} onChange={(e) => setManualForm({ ...manualForm, grossAmount: e.target.value })} className="input w-full mb-3" placeholder="0.00" />
        <label className="block text-sm font-medium mb-1">Date</label>
        <input type="date" value={manualForm.transactionDate} onChange={(e) => setManualForm({ ...manualForm, transactionDate: e.target.value })} className="input w-full mb-3" />
        <label className="block text-sm font-medium mb-1">Category</label>
        <div className="mb-3">
          <CategoryAndSubcategoryPicker categories={categories} categoryId={manualForm.categoryId} onChange={(categoryId) => setManualForm({ ...manualForm, categoryId })} />
        </div>
        <label className="block text-sm font-medium mb-1">Event (optional)</label>
        <select value={manualForm.eventId} onChange={(e) => setManualForm({ ...manualForm, eventId: e.target.value })} className="input w-full mb-3">
          <option value="">-- No event --</option>
          {events.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
        </select>
        <label className="block text-sm font-medium mb-1">Paid by / Received from</label>
        <input value={manualForm.payerName} onChange={(e) => setManualForm({ ...manualForm, payerName: e.target.value })} className="input w-full mb-3" placeholder="Person or company name" />
        <label className="block text-sm font-medium mb-1">Notes (optional)</label>
        <textarea value={manualForm.notes} onChange={(e) => setManualForm({ ...manualForm, notes: e.target.value })} className="input w-full mb-4" rows={2} />
        <div className="flex gap-2 justify-end">
          <button onClick={() => setShowManual(false)} className="btn btn-outline">Cancel</button>
          <button onClick={handleManualCreate} className="btn btn-primary">Save Transaction</button>
        </div>
      </Modal>

      {/* Upload Zelle CSV Modal */}
      <Modal open={showUpload} onClose={() => setShowUpload(false)} title="Upload Zelle CSV">
        <p className="text-sm text-gray-500 dark:text-gray-400 mb-4">
          Upload a CSV file from Zelle. We&apos;ll import the transactions as completed entries.
        </p>
        <label className="block text-sm font-medium mb-1">CSV File</label>
        <input ref={fileInputRef} type="file" accept=".csv" className="input w-full mb-2" />
        <p className="text-xs text-gray-400 mb-4">Expected columns: Date, Description/Memo/Name, Amount. Positive = income, negative = expense.</p>
        <div className="flex gap-2 justify-end">
          <button onClick={() => setShowUpload(false)} className="btn btn-outline">Cancel</button>
          <button onClick={handleZelleUpload} disabled={uploading} className="btn btn-primary">
            {uploading ? 'Uploading...' : 'Upload & Import'}
          </button>
        </div>
      </Modal>

      {/* Sync Modal */}
      <Modal open={showSync} onClose={() => setShowSync(false)} title={`Sync ${syncProvider === 'square' ? 'Square' : 'PayPal'} Transactions`}>
        {syncing ? (
          <div className="text-center py-6">
            <div className="text-sm text-gray-500 mb-2">Importing transactions from {syncProvider === 'square' ? 'Square' : 'PayPal'}...</div>
            <div className="text-xs text-gray-400">Date range: {startDate} to {endDate}</div>
          </div>
        ) : syncResult ? (
          <div className="py-2">
            <div className="text-center mb-4">
              <div className="text-3xl font-bold text-green-600">{syncResult.imported}</div>
              <div className="text-sm text-gray-500">new transactions imported</div>
            </div>
            <div className="grid grid-cols-3 gap-3 text-sm text-center mb-4">
              <div className="p-3 bg-gray-50 dark:bg-gray-800 rounded">
                <div className="font-semibold">{syncResult.total}</div>
                <div className="text-xs text-gray-500">found in {syncProvider === 'square' ? 'Square' : 'PayPal'}</div>
              </div>
              <div className="p-3 bg-gray-50 dark:bg-gray-800 rounded">
                <div className="font-semibold">{syncResult.skipped}</div>
                <div className="text-xs text-gray-500">unchanged</div>
              </div>
              {(syncResult.updated ?? 0) > 0 && (
                <div className="p-3 bg-blue-50 dark:bg-blue-900/20 rounded">
                  <div className="font-semibold text-blue-600">{syncResult.updated}</div>
                  <div className="text-xs text-blue-500">amounts corrected</div>
                </div>
              )}
            </div>
            <div className="flex justify-end">
              <button onClick={() => setShowSync(false)} className="btn btn-primary text-sm">Done</button>
            </div>
          </div>
        ) : null}
      </Modal>

      {/* Split Transaction Modal */}
      <Modal open={showSplit} onClose={() => setShowSplit(false)} title="Split Transaction" size="lg">
        {splitTxn && (
          <div>
            <div className="mb-4 p-3 bg-gray-50 dark:bg-gray-800 rounded text-sm">
              <div className="flex justify-between">
                <span className="text-gray-500">Transaction</span>
                <span className="font-semibold">{splitTxn.description || splitTxn.payerName || '--'}</span>
              </div>
              <div className="flex justify-between mt-1">
                <span className="text-gray-500">Net Amount</span>
                <span className="font-semibold">{formatCurrency(Math.abs(Number(splitTxn.netAmount)))}</span>
              </div>
            </div>

            <div className="space-y-3 mb-4">
              {splitRows.map((row, idx) => (
                <div key={idx} className="flex gap-2 items-start">
                  <div className="flex-1 min-w-0">
                    <label className="block text-xs text-gray-500 mb-0.5">Category</label>
                    <select
                      value={row.categoryId}
                      onChange={(e) => {
                        const next = [...splitRows];
                        next[idx] = { ...next[idx], categoryId: e.target.value };
                        setSplitRows(next);
                      }}
                      className="input w-full text-sm py-1.5"
                    >
                      <option value="">-- None --</option>
                      <CategoryOptions categories={categories} />
                    </select>
                  </div>
                  <div className="flex-1 min-w-0">
                    <label className="block text-xs text-gray-500 mb-0.5">Sub-category</label>
                    <select
                      value={row.subCategory}
                      onChange={(e) => {
                        const next = [...splitRows];
                        next[idx] = { ...next[idx], subCategory: e.target.value };
                        setSplitRows(next);
                      }}
                      className="input w-full text-sm py-1.5"
                    >
                      <option value="">-- None --</option>
                      <optgroup label="Accounts">
                        {accounts.map((a) => <option key={a.id} value={`account:${a.name}`}>{a.name}</option>)}
                      </optgroup>
                      <optgroup label="Events">
                        {events.map((ev) => <option key={ev.id} value={`event:${ev.id}`}>{ev.name}</option>)}
                      </optgroup>
                    </select>
                  </div>
                  <div className="w-28">
                    <label className="block text-xs text-gray-500 mb-0.5">Amount</label>
                    <input
                      type="number"
                      step="0.01"
                      value={row.amount}
                      onChange={(e) => {
                        const next = [...splitRows];
                        next[idx] = { ...next[idx], amount: e.target.value };
                        setSplitRows(next);
                      }}
                      className="input w-full text-sm py-1.5"
                      placeholder="0.00"
                    />
                  </div>
                  <div className="flex-1 min-w-0">
                    <label className="block text-xs text-gray-500 mb-0.5">Notes</label>
                    <input
                      value={row.notes}
                      onChange={(e) => {
                        const next = [...splitRows];
                        next[idx] = { ...next[idx], notes: e.target.value };
                        setSplitRows(next);
                      }}
                      className="input w-full text-sm py-1.5"
                      placeholder="Optional"
                    />
                  </div>
                  {splitRows.length > 2 && (
                    <button
                      onClick={() => setSplitRows(splitRows.filter((_, i) => i !== idx))}
                      className="mt-5 text-red-500 hover:text-red-700 text-sm px-1"
                      title="Remove row"
                    >
                      &times;
                    </button>
                  )}
                </div>
              ))}
            </div>

            <button
              onClick={() => setSplitRows([...splitRows, { categoryId: '', subCategory: '', amount: '', notes: '' }])}
              className="text-sm text-blue-600 dark:text-blue-400 hover:underline mb-4"
            >
              + Add another split
            </button>

            <div className={`p-3 rounded text-sm mb-4 ${Math.abs(splitRemaining) <= 0.01 ? 'bg-green-50 dark:bg-green-900/20 text-green-700 dark:text-green-400' : 'bg-yellow-50 dark:bg-yellow-900/20 text-yellow-700 dark:text-yellow-400'}`}>
              <div className="flex justify-between">
                <span>Split total:</span>
                <span className="font-semibold">{formatCurrency(splitTotal)}</span>
              </div>
              <div className="flex justify-between">
                <span>Remaining:</span>
                <span className="font-semibold">{formatCurrency(Math.abs(splitRemaining))}</span>
              </div>
            </div>

            <div className="flex gap-2 justify-end">
              <button onClick={() => setShowSplit(false)} className="btn btn-outline">Cancel</button>
              <button
                onClick={handleSaveSplit}
                disabled={splitSaving || Math.abs(splitRemaining) > 0.01}
                className="btn btn-primary"
              >
                {splitSaving ? 'Saving...' : 'Save Splits'}
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
