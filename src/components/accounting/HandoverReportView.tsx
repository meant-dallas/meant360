'use client';

import { useEffect, useState, useCallback } from 'react';
import { formatCurrency } from '@/lib/utils';

interface AccountLine { name: string; balance: number }
interface ChangeLine { account: string; amount: number; note?: string }

interface HandoverReport {
  endDate: string;
  opening: { asOfDate: string | null; accounts: AccountLine[]; accountsReceivable: number; accountsPayable: number; total: number };
  changes: ChangeLine[];
  current: {
    asOfDate: string;
    accounts: AccountLine[];
    accountsReceivable: number;
    accountsPayable: number;
    cashToDeposit: number;
    total: number;
  };
  netChange: number;
}

function formatDateLong(iso: string): string {
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: '2-digit', year: 'numeric', timeZone: 'UTC' });
}

export default function HandoverReportView({ endDate }: { endDate: string }) {
  const [data, setData] = useState<HandoverReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [cashToDeposit, setCashToDeposit] = useState('0');
  const [changes, setChanges] = useState<ChangeLine[]>([]);
  const [newChange, setNewChange] = useState({ account: '', amount: '', note: '' });

  const fetchReport = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ reportType: 'handover', endDate });
      if (parseFloat(cashToDeposit)) params.set('cashToDeposit', cashToDeposit);
      const res = await fetch(`/api/fin/reports?${params}`);
      const json = await res.json();
      if (json.success) setData(json.data);
    } catch {
      // best-effort
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [endDate, cashToDeposit]);

  useEffect(() => { fetchReport(); }, [fetchReport]);

  // "Changes Made" (inter-account transfers like Savings -> CD) has no
  // ledger signal at all — purely a client-side note-taking addition for
  // the report/PDF, not persisted or folded into any total calculation.
  const addChange = () => {
    const amount = parseFloat(newChange.amount);
    if (!newChange.account.trim() || isNaN(amount)) return;
    setChanges((prev) => [...prev, { account: newChange.account, amount, note: newChange.note || undefined }]);
    setNewChange({ account: '', amount: '', note: '' });
  };
  const removeChange = (i: number) => setChanges((prev) => prev.filter((_, idx) => idx !== i));

  const handleDownloadPDF = useCallback(async () => {
    if (!data) return;
    const jsPDFModule = await import('jspdf');
    const autoTableModule = await import('jspdf-autotable');
    const jsPDF = jsPDFModule.default;
    const autoTable = autoTableModule.default;

    const doc = new jsPDF({ orientation: 'portrait' });
    const pageWidth = doc.internal.pageSize.getWidth();
    const year = new Date(data.endDate).getFullYear();

    doc.setFontSize(18);
    doc.setFont('helvetica', 'bold');
    doc.text(`${year} BOD Finance Report`, pageWidth / 2, 18, { align: 'center' });

    let y = 30;
    if (data.opening.asOfDate) {
      doc.setFontSize(11);
      doc.text(`As of ${data.opening.asOfDate} (Handover In)`, 14, y);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const openingRows: any[][] = data.opening.accounts.map((a) => [a.name, formatCurrency(a.balance)]);
      if (data.opening.accountsPayable !== 0) openingRows.push(['Accounts Payable', `(${formatCurrency(Math.abs(data.opening.accountsPayable))})`]);
      if (data.opening.accountsReceivable !== 0) openingRows.push(['Accounts Receivable', formatCurrency(data.opening.accountsReceivable)]);
      openingRows.push([{ content: 'TOTAL', styles: { fontStyle: 'bold' as const } }, { content: formatCurrency(data.opening.total), styles: { fontStyle: 'bold' as const } }]);
      autoTable(doc, {
        startY: y + 3,
        body: openingRows,
        margin: { left: 14, right: 14 },
        theme: 'grid',
        columnStyles: { 0: { cellWidth: 110 }, 1: { halign: 'right' } },
      });
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      y = ((doc as any).lastAutoTable?.finalY ?? y + 50) + 10;
    }

    if (changes.length > 0) {
      doc.text(`Changes Made This Term`, 14, y);
      autoTable(doc, {
        startY: y + 3,
        head: [['Account', 'Amount', 'Note']],
        body: changes.map((c) => [c.account, formatCurrency(c.amount), c.note ?? '']),
        margin: { left: 14, right: 14 },
        theme: 'grid',
      });
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      y = ((doc as any).lastAutoTable?.finalY ?? y + 50) + 10;
    }

    doc.text(`As of ${data.current.asOfDate}`, 14, y);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const currentRows: any[][] = data.current.accounts.map((a) => [a.name, formatCurrency(a.balance)]);
    if (data.current.accountsPayable !== 0) currentRows.push(['Accounts Payable', `(${formatCurrency(Math.abs(data.current.accountsPayable))})`]);
    if (data.current.accountsReceivable !== 0) currentRows.push(['Accounts Receivable', formatCurrency(data.current.accountsReceivable)]);
    if (data.current.cashToDeposit !== 0) currentRows.push(['Cash/Check to be deposited', formatCurrency(data.current.cashToDeposit)]);
    currentRows.push([{ content: 'TOTAL', styles: { fontStyle: 'bold' as const } }, { content: formatCurrency(data.current.total), styles: { fontStyle: 'bold' as const } }]);
    autoTable(doc, { startY: y + 3, body: currentRows, margin: { left: 14, right: 14 }, theme: 'grid', columnStyles: { 0: { cellWidth: 110 }, 1: { halign: 'right' } } });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    y = ((doc as any).lastAutoTable?.finalY ?? y + 50) + 12;
    autoTable(doc, {
      startY: y,
      body: [[{ content: 'NET CHANGE', styles: { fontStyle: 'bold' as const, fillColor: [187, 247, 208], fontSize: 13 } }, { content: formatCurrency(data.netChange), styles: { fontStyle: 'bold' as const, fillColor: [187, 247, 208], fontSize: 13, halign: 'right' as const } }]],
      margin: { left: 14, right: 14 },
      theme: 'grid',
    });

    doc.save(`meant-handover-report-${data.endDate}.pdf`);
  }, [data, changes]);

  if (loading && !data) return <div className="card p-8 text-center text-gray-400">Loading report...</div>;
  if (!data) return <div className="card p-8 text-center text-gray-400">Could not load report.</div>;

  const year = new Date(data.endDate).getFullYear();

  return (
    <div className="space-y-6">
      <div className="flex justify-end">
        <button onClick={handleDownloadPDF} className="btn btn-outline text-sm flex items-center gap-1.5">
          <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 10v6m0 0l-3-3m3 3l3-3m2 8H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" /></svg>
          Download PDF
        </button>
      </div>

      <div className="card p-6 text-center bg-gradient-to-br from-primary-50 to-white dark:from-primary-900/20 dark:to-gray-900">
        <h2 className="text-xl font-bold text-gray-900 dark:text-gray-100">{year} BOD Finance Report</h2>
      </div>

      {/* Opening balances — fully derived from FinSimpleAccount */}
      {data.opening.asOfDate && (
        <div className="card overflow-hidden">
          <div className="px-5 py-3 bg-blue-50 dark:bg-blue-900/20 border-b border-gray-200 dark:border-gray-700">
            <h4 className="font-semibold text-sm text-blue-700 dark:text-blue-300">As of {formatDateLong(data.opening.asOfDate)} (Handover In)</h4>
          </div>
          <table className="w-full text-sm">
            <tbody>
              {data.opening.accounts.map((a) => (
                <tr key={a.name} className="border-b border-gray-100 dark:border-gray-800">
                  <td className="px-5 py-2 text-gray-700 dark:text-gray-300">{a.name}</td>
                  <td className="px-5 py-2 text-right font-medium">{formatCurrency(a.balance)}</td>
                </tr>
              ))}
              {data.opening.accountsPayable !== 0 && (
                <tr className="border-b border-gray-100 dark:border-gray-800">
                  <td className="px-5 py-2 text-gray-700 dark:text-gray-300">Accounts Payable</td>
                  <td className="px-5 py-2 text-right font-medium text-red-600 dark:text-red-400">({formatCurrency(Math.abs(data.opening.accountsPayable))})</td>
                </tr>
              )}
              {data.opening.accountsReceivable !== 0 && (
                <tr className="border-b border-gray-100 dark:border-gray-800">
                  <td className="px-5 py-2 text-gray-700 dark:text-gray-300">Accounts Receivable</td>
                  <td className="px-5 py-2 text-right font-medium text-amber-600 dark:text-amber-400">{formatCurrency(data.opening.accountsReceivable)}</td>
                </tr>
              )}
              <tr className="bg-gray-50 dark:bg-gray-800/50">
                <td className="px-5 py-2.5 font-bold">TOTAL</td>
                <td className="px-5 py-2.5 text-right font-bold">{formatCurrency(data.opening.total)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      )}

      {/* Changes made this term — no ledger signal; editable, PDF/display-only */}
      <div className="card overflow-hidden">
        <div className="px-5 py-3 bg-purple-50 dark:bg-purple-900/20 border-b border-gray-200 dark:border-gray-700">
          <h4 className="font-semibold text-sm text-purple-700 dark:text-purple-300">Changes Made This Term</h4>
          <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">Inter-account movements (e.g. Savings → CD) — nothing in the ledger tracks these; add them here for the record. Doesn&apos;t affect any total.</p>
        </div>
        {changes.length > 0 && (
          <table className="w-full text-sm">
            <tbody>
              {changes.map((c, i) => (
                <tr key={i} className="border-b border-gray-100 dark:border-gray-800">
                  <td className="px-5 py-2 text-gray-700 dark:text-gray-300">{c.account}</td>
                  <td className="px-5 py-2 text-right font-medium">{formatCurrency(c.amount)}</td>
                  <td className="px-5 py-2 text-xs text-gray-500">{c.note}</td>
                  <td className="px-2 py-2 text-right">
                    <button onClick={() => removeChange(i)} className="text-xs text-red-500 hover:underline">Remove</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <div className="p-3 flex flex-wrap gap-2 items-center bg-gray-50 dark:bg-gray-800/30">
          <input value={newChange.account} onChange={(e) => setNewChange({ ...newChange, account: e.target.value })} placeholder="Account" className="input text-sm py-1 w-32" />
          <input value={newChange.amount} onChange={(e) => setNewChange({ ...newChange, amount: e.target.value })} placeholder="Amount" type="number" step="0.01" className="input text-sm py-1 w-28" />
          <input value={newChange.note} onChange={(e) => setNewChange({ ...newChange, note: e.target.value })} placeholder="Note (optional)" className="input text-sm py-1 flex-1 min-w-[150px]" />
          <button onClick={addChange} className="btn btn-outline text-xs py-1">+ Add</button>
        </div>
      </div>

      {/* Current standing — fully derived except cashToDeposit */}
      <div className="card overflow-hidden">
        <div className="px-5 py-3 bg-primary-50 dark:bg-primary-900/20 border-b border-gray-200 dark:border-gray-700">
          <h4 className="font-semibold text-sm text-primary-700 dark:text-primary-300">As of {formatDateLong(data.current.asOfDate)}</h4>
        </div>
        <table className="w-full text-sm">
          <tbody>
            {data.current.accounts.map((a) => (
              <tr key={a.name} className="border-b border-gray-100 dark:border-gray-800">
                <td className="px-5 py-2 text-gray-700 dark:text-gray-300">{a.name}</td>
                <td className="px-5 py-2 text-right font-medium">{formatCurrency(a.balance)}</td>
              </tr>
            ))}
            {data.current.accountsPayable !== 0 && (
              <tr className="border-b border-gray-100 dark:border-gray-800">
                <td className="px-5 py-2 text-gray-700 dark:text-gray-300">Accounts Payable</td>
                <td className="px-5 py-2 text-right font-medium text-red-600 dark:text-red-400">({formatCurrency(Math.abs(data.current.accountsPayable))})</td>
              </tr>
            )}
            {data.current.accountsReceivable !== 0 && (
              <tr className="border-b border-gray-100 dark:border-gray-800">
                <td className="px-5 py-2 text-gray-700 dark:text-gray-300">Accounts Receivable</td>
                <td className="px-5 py-2 text-right font-medium text-amber-600 dark:text-amber-400">{formatCurrency(data.current.accountsReceivable)}</td>
              </tr>
            )}
            <tr className="border-b border-gray-100 dark:border-gray-800">
              <td className="px-5 py-2 text-gray-700 dark:text-gray-300">
                Cash/Check to be deposited
                <span className="block text-xs text-gray-400">No registration is currently marked paid-by-cash/check — enter manually if there&apos;s a real undeposited amount</span>
              </td>
              <td className="px-5 py-2 text-right">
                <input
                  type="number"
                  step="0.01"
                  value={cashToDeposit}
                  onChange={(e) => setCashToDeposit(e.target.value)}
                  className="input text-sm py-1 w-28 text-right"
                />
              </td>
            </tr>
            <tr className="bg-gray-50 dark:bg-gray-800/50">
              <td className="px-5 py-2.5 font-bold">TOTAL</td>
              <td className="px-5 py-2.5 text-right font-bold">{formatCurrency(data.current.total)}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <div className={`card p-5 flex items-center justify-between ${data.netChange >= 0 ? 'bg-green-50 dark:bg-green-900/20' : 'bg-red-50 dark:bg-red-900/20'}`}>
        <span className="font-bold text-lg text-gray-700 dark:text-gray-300">NET CHANGE</span>
        <span className={`text-2xl font-bold ${data.netChange >= 0 ? 'text-green-600 dark:text-green-400' : 'text-red-600 dark:text-red-400'}`}>
          {data.netChange >= 0 ? '+' : ''}{formatCurrency(data.netChange)}
        </span>
      </div>
    </div>
  );
}
