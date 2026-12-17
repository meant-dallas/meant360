'use client';

import { useEffect, useState, useCallback } from 'react';
import { formatCurrency } from '@/lib/utils';

interface AccountBalance {
  id: string;
  name: string;
  balance: number | null;
  openingBalance: number;
}

interface AssetSnapshot {
  asOfDate: string;
  accounts: AccountBalance[];
  accountsReceivable: number;
  accountsPayable: number;
  netAssets: number;
}

interface TreasurerReport {
  startDate: string;
  endDate: string;
  assetsStart: AssetSnapshot;
  assetsEnd: AssetSnapshot;
  changeInAssets: number;
  totalIncome: number;
  totalExpenses: number;
  incomeByCategory: Record<string, number>;
  expenseByCategory: Record<string, number>;
}

function formatDateLong(iso: string): string {
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: '2-digit', year: 'numeric', timeZone: 'UTC' });
}

function AssetsTable({ snapshot, label }: { snapshot: AssetSnapshot; label: string }) {
  return (
    <div className="card overflow-hidden">
      <div className="px-5 py-3 bg-primary-50 dark:bg-primary-900/20 border-b border-gray-200 dark:border-gray-700">
        <h4 className="font-semibold text-sm text-primary-700 dark:text-primary-300">Assets as of {label}</h4>
      </div>
      <table className="w-full text-sm">
        <tbody>
          {snapshot.accounts.map((a) => (
            <tr key={a.id} className="border-b border-gray-100 dark:border-gray-800">
              <td className="px-5 py-2 text-gray-700 dark:text-gray-300">{a.name}</td>
              <td className="px-5 py-2 text-right font-medium">{a.balance != null ? formatCurrency(a.balance) : '—'}</td>
            </tr>
          ))}
          {snapshot.accountsReceivable !== 0 && (
            <tr className="border-b border-gray-100 dark:border-gray-800">
              <td className="px-5 py-2 text-gray-700 dark:text-gray-300">Accounts Receivable</td>
              <td className="px-5 py-2 text-right font-medium text-amber-600 dark:text-amber-400">{formatCurrency(snapshot.accountsReceivable)}</td>
            </tr>
          )}
          {snapshot.accountsPayable !== 0 && (
            <tr className="border-b border-gray-100 dark:border-gray-800">
              <td className="px-5 py-2 text-gray-700 dark:text-gray-300">Accounts Payable</td>
              <td className="px-5 py-2 text-right font-medium text-red-600 dark:text-red-400">({formatCurrency(Math.abs(snapshot.accountsPayable))})</td>
            </tr>
          )}
          <tr className="bg-gray-50 dark:bg-gray-800/50">
            <td className="px-5 py-2.5 font-bold">Net Assets</td>
            <td className="px-5 py-2.5 text-right font-bold">{formatCurrency(snapshot.netAssets)}</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

function CategoryTable({ title, byCategory, total, accent }: { title: string; byCategory: Record<string, number>; total: number; accent: 'green' | 'red' }) {
  const rows = Object.entries(byCategory).sort(([, a], [, b]) => b - a);
  const color = accent === 'green' ? 'text-green-600 dark:text-green-400' : 'text-red-600 dark:text-red-400';
  const bg = accent === 'green' ? 'bg-green-50 dark:bg-green-900/20' : 'bg-red-50 dark:bg-red-900/20';
  return (
    <div className="card overflow-hidden">
      <div className={`px-5 py-3 border-b border-gray-200 dark:border-gray-700 ${bg}`}>
        <h4 className={`font-semibold text-sm ${color}`}>{title}</h4>
      </div>
      <table className="w-full text-sm">
        <tbody>
          {rows.map(([cat, amount]) => (
            <tr key={cat} className="border-b border-gray-100 dark:border-gray-800">
              <td className="px-5 py-2 text-gray-700 dark:text-gray-300">{cat}</td>
              <td className="px-5 py-2 text-right">{formatCurrency(amount)}</td>
            </tr>
          ))}
          <tr className="bg-gray-50 dark:bg-gray-800/50">
            <td className={`px-5 py-2.5 font-bold`}>Total {accent === 'green' ? 'Income' : 'Expense'}</td>
            <td className={`px-5 py-2.5 text-right font-bold ${color}`}>{formatCurrency(total)}</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

export default function TreasurerReportView({ startDate, endDate }: { startDate: string; endDate: string }) {
  const [data, setData] = useState<TreasurerReport | null>(null);
  const [loading, setLoading] = useState(true);

  const fetchReport = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ reportType: 'treasurer', startDate, endDate });
      const res = await fetch(`/api/fin/reports?${params}`);
      const json = await res.json();
      if (json.success) setData(json.data);
    } catch {
      // best-effort
    } finally {
      setLoading(false);
    }
  }, [startDate, endDate]);

  useEffect(() => { fetchReport(); }, [fetchReport]);

  const handleDownloadPDF = useCallback(async () => {
    if (!data) return;
    const jsPDFModule = await import('jspdf');
    const autoTableModule = await import('jspdf-autotable');
    const jsPDF = jsPDFModule.default;
    const autoTable = autoTableModule.default;

    const doc = new jsPDF({ orientation: 'portrait' });
    const pageWidth = doc.internal.pageSize.getWidth();

    doc.setFontSize(18);
    doc.setFont('helvetica', 'bold');
    doc.text('MEANT Inc. Treasurer\'s Report', pageWidth / 2, 18, { align: 'center' });
    doc.setFontSize(10);
    doc.setFont('helvetica', 'normal');
    doc.text(`Period: ${data.startDate} - ${data.endDate}`, pageWidth / 2, 25, { align: 'center' });

    const assetRows = (snapshot: AssetSnapshot) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const rows: any[][] = snapshot.accounts.map((a) => [a.name, a.balance != null ? formatCurrency(a.balance) : '—']);
      if (snapshot.accountsReceivable !== 0) rows.push(['Accounts Receivable', formatCurrency(snapshot.accountsReceivable)]);
      if (snapshot.accountsPayable !== 0) rows.push(['Accounts Payable', `(${formatCurrency(Math.abs(snapshot.accountsPayable))})`]);
      rows.push([{ content: 'Net Assets', styles: { fontStyle: 'bold' as const } }, { content: formatCurrency(snapshot.netAssets), styles: { fontStyle: 'bold' as const } }]);
      return rows;
    };

    let y = 34;
    doc.setFontSize(11);
    doc.setFont('helvetica', 'bold');
    doc.text(`Assets as of ${data.startDate}`, 14, y);
    autoTable(doc, { startY: y + 3, body: assetRows(data.assetsStart), margin: { left: 14, right: 14 }, theme: 'grid', columnStyles: { 0: { cellWidth: 110 }, 1: { halign: 'right' } } });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    y = ((doc as any).lastAutoTable?.finalY ?? y + 50) + 10;
    doc.text(`Assets as of ${data.endDate}`, 14, y);
    autoTable(doc, { startY: y + 3, body: assetRows(data.assetsEnd), margin: { left: 14, right: 14 }, theme: 'grid', columnStyles: { 0: { cellWidth: 110 }, 1: { halign: 'right' } } });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    y = ((doc as any).lastAutoTable?.finalY ?? y + 50) + 10;
    autoTable(doc, {
      startY: y,
      body: [[{ content: 'Change in Assets', styles: { fontStyle: 'bold' as const, fillColor: data.changeInAssets >= 0 ? [220, 252, 231] : [254, 226, 226] } }, { content: formatCurrency(data.changeInAssets), styles: { fontStyle: 'bold' as const, fillColor: data.changeInAssets >= 0 ? [220, 252, 231] : [254, 226, 226] } }]],
      margin: { left: 14, right: 14 },
      theme: 'grid',
      columnStyles: { 0: { cellWidth: 110 }, 1: { halign: 'right' } },
    });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    y = ((doc as any).lastAutoTable?.finalY ?? y + 20) + 12;
    doc.text(`Income for ${data.startDate.slice(0, 4)}`, 14, y);
    autoTable(doc, {
      startY: y + 3,
      body: [
        ...Object.entries(data.incomeByCategory).sort(([, a], [, b]) => b - a).map(([cat, amt]) => [cat, formatCurrency(amt)]),
        [{ content: 'Total Income', styles: { fontStyle: 'bold' as const } }, { content: formatCurrency(data.totalIncome), styles: { fontStyle: 'bold' as const } }],
      ],
      margin: { left: 14, right: 14 },
      theme: 'grid',
      columnStyles: { 0: { cellWidth: 110 }, 1: { halign: 'right' } },
    });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    y = ((doc as any).lastAutoTable?.finalY ?? y + 50) + 10;
    doc.text(`Expense for ${data.startDate.slice(0, 4)}`, 14, y);
    autoTable(doc, {
      startY: y + 3,
      body: [
        ...Object.entries(data.expenseByCategory).sort(([, a], [, b]) => b - a).map(([cat, amt]) => [cat, formatCurrency(amt)]),
        [{ content: 'Total Expense', styles: { fontStyle: 'bold' as const } }, { content: formatCurrency(data.totalExpenses), styles: { fontStyle: 'bold' as const } }],
      ],
      margin: { left: 14, right: 14 },
      theme: 'grid',
      columnStyles: { 0: { cellWidth: 110 }, 1: { halign: 'right' } },
    });

    doc.save(`meant-treasurer-report-${data.startDate}-to-${data.endDate}.pdf`);
  }, [data]);

  if (loading) return <div className="card p-8 text-center text-gray-400">Loading report...</div>;
  if (!data) return <div className="card p-8 text-center text-gray-400">Could not load report.</div>;

  return (
    <div className="space-y-6">
      <div className="flex justify-end">
        <button onClick={handleDownloadPDF} className="btn btn-outline text-sm flex items-center gap-1.5">
          <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 10v6m0 0l-3-3m3 3l3-3m2 8H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" /></svg>
          Download PDF
        </button>
      </div>

      <div className="card p-6 text-center bg-gradient-to-br from-primary-50 to-white dark:from-primary-900/20 dark:to-gray-900">
        <h2 className="text-xl font-bold text-gray-900 dark:text-gray-100">MEANT Inc. Treasurer&apos;s Report</h2>
        <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">Period: {formatDateLong(data.startDate)} – {formatDateLong(data.endDate)}</p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <AssetsTable snapshot={data.assetsStart} label={formatDateLong(data.startDate)} />
        <AssetsTable snapshot={data.assetsEnd} label={formatDateLong(data.endDate)} />
      </div>

      <div className={`card p-5 flex items-center justify-between ${data.changeInAssets >= 0 ? 'bg-green-50 dark:bg-green-900/20' : 'bg-red-50 dark:bg-red-900/20'}`}>
        <span className="font-semibold text-gray-700 dark:text-gray-300">Change in Assets</span>
        <span className={`text-2xl font-bold ${data.changeInAssets >= 0 ? 'text-green-600 dark:text-green-400' : 'text-red-600 dark:text-red-400'}`}>
          {data.changeInAssets >= 0 ? '+' : ''}{formatCurrency(data.changeInAssets)}
        </span>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <CategoryTable title={`Income for ${data.startDate.slice(0, 4)}`} byCategory={data.incomeByCategory} total={data.totalIncome} accent="green" />
        <CategoryTable title={`Expense for ${data.startDate.slice(0, 4)}`} byCategory={data.expenseByCategory} total={data.totalExpenses} accent="red" />
      </div>
    </div>
  );
}
