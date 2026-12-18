'use client';

import { useState, useCallback, useEffect } from 'react';
import { useSearchParams } from 'next/navigation';
import * as Sentry from '@sentry/nextjs';
import PageHeader from '@/components/ui/PageHeader';
import TreasurerReportView from '@/components/accounting/TreasurerReportView';
import HandoverReportView from '@/components/accounting/HandoverReportView';
import { formatCurrency, todayCST } from '@/lib/utils';

type ReportType = 'financial-summary' | 'treasurer' | 'handover' | null;

const REPORT_TABS: { id: Exclude<ReportType, null>; label: string }[] = [
  { id: 'financial-summary', label: 'Financial Summary' },
  { id: 'treasurer', label: "Treasurer's Report" },
  { id: 'handover', label: 'Committee Hand Over Report' },
];

interface AnnualReport {
  startDate: string;
  endDate: string;
  totalIncome: number;
  totalExpenses: number;
  totalRefunds: number;
  totalFees: number;
  netIncome: number;
  incomeByCategory: Record<string, number>;
  expenseByCategory: Record<string, number>;
  refundsByCategory: Record<string, number>;
  eventSummary: Array<{ eventName: string; income: number; expense: number; profitLoss: number }>;
  pendingReceivables: number;
  pendingPayables: number;
}

interface EventOption { id: string; name: string }

function sortByAmountAsc(byCategory: Record<string, number>): [string, number][] {
  return Object.entries(byCategory).sort(([, a], [, b]) => a - b);
}

export default function ReportsPage() {
  const searchParams = useSearchParams();
  const urlEventId = searchParams.get('eventId') || '';

  const [activeReport, setActiveReport] = useState<ReportType>('financial-summary');
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [reportData, setReportData] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [startDate, setStartDate] = useState(urlEventId ? '1970-01-01' : `${new Date().getFullYear()}-01-01`);
  const [endDate, setEndDate] = useState(todayCST());
  const [eventFilter, setEventFilter] = useState(urlEventId);
  const [events, setEvents] = useState<EventOption[]>([]);

  const fetchEvents = useCallback(async () => {
    try {
      const res = await fetch('/api/events');
      const json = await res.json();
      if (json.success) setEvents(json.data.map((e: { id: string; name: string }) => ({ id: e.id, name: e.name })));
    } catch {}
  }, []);

  useEffect(() => { fetchEvents(); }, [fetchEvents]);

  const [beginningBalance, setBeginningBalance] = useState('0');

  const fetchReport = useCallback(async () => {
    setActiveReport('financial-summary');
    setLoading(true);
    try {
      const params = new URLSearchParams({ reportType: 'annual-summary', startDate, endDate });
      if (eventFilter) params.set('eventId', eventFilter);
      const res = await fetch(`/api/fin/reports?${params}`);
      const json = await res.json();
      if (json.success) setReportData(json.data);
    } catch (err) {
      console.error('Report failed:', err);
      Sentry.captureException(err, { extra: { context: 'Financial report generation' } });
    } finally {
      setLoading(false);
    }
  }, [startDate, endDate, eventFilter]);

  // Deep-linked from an event's finance pane on /accounting — generate
  // immediately instead of making the user click "Generate Report" again.
  useEffect(() => {
    if (urlEventId) fetchReport();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [urlEventId]);

  const applyPreset = useCallback((preset: 'month' | 'year') => {
    const now = new Date();
    if (preset === 'month') {
      const first = new Date(now.getFullYear(), now.getMonth(), 1);
      setStartDate(first.toISOString().slice(0, 10));
      setEndDate(todayCST());
    } else {
      setStartDate(`${now.getFullYear()}-01-01`);
      setEndDate(todayCST());
    }
  }, []);

  const handleDownloadPDF = useCallback(async () => {
    if (!activeReport || !reportData) return;

    const jsPDFModule = await import('jspdf');
    const autoTableModule = await import('jspdf-autotable');
    const jsPDF = jsPDFModule.default;
    const autoTable = autoTableModule.default;

    const title = eventFilter ? `Report - ${events.find((e) => e.id === eventFilter)?.name || 'Event'}` : 'Financial Summary';
    const dateRange = `${startDate} to ${endDate}`;
    const doc = new jsPDF({ orientation: 'portrait' });
    const pageWidth = doc.internal.pageSize.getWidth();

    doc.setFontSize(18);
    doc.setFont('helvetica', 'bold');
    doc.text('MEANT', pageWidth / 2, 20, { align: 'center' });
    doc.setFontSize(14);
    doc.text(title, pageWidth / 2, 30, { align: 'center' });
    doc.setFontSize(9);
    doc.setFont('helvetica', 'italic');
    doc.text(dateRange, pageWidth / 2, 37, { align: 'center' });
    doc.setLineWidth(0.5);
    doc.line(14, 41, pageWidth - 14, 41);

    let yPos = 50;
    const data = reportData as AnnualReport;

      doc.setFontSize(12);
      doc.setFont('helvetica', 'bold');
      doc.text('Income by Category (Gross)', 14, yPos);
      yPos += 3;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const incomeRows: any[][] = [
        ...sortByAmountAsc(data.incomeByCategory).map(([cat, amount]) => [cat, formatCurrency(amount)]),
        [{ content: 'Total Gross Income', styles: { fontStyle: 'bold' } }, { content: formatCurrency(data.totalIncome), styles: { fontStyle: 'bold', textColor: [22, 163, 74] } }],
      ];
      if (data.totalFees > 0) {
        const netIncomeAfterFees = data.totalIncome - data.totalFees;
        incomeRows.push(
          [{ content: 'Less: Processing Fees', styles: { textColor: [234, 88, 12] } }, { content: `-${formatCurrency(data.totalFees)}`, styles: { textColor: [234, 88, 12] } }],
          [{ content: 'Net Income', styles: { fontStyle: 'bold', textColor: [22, 163, 74] } }, { content: formatCurrency(netIncomeAfterFees), styles: { fontStyle: 'bold', textColor: [22, 163, 74] } }],
        );
      }
      autoTable(doc, {
        startY: yPos,
        body: incomeRows,
        margin: { left: 14, right: 14 },
        theme: 'striped',
        columnStyles: { 0: { cellWidth: 120 }, 1: { halign: 'right' } },
      });

      if (Object.keys(data.refundsByCategory).length > 0) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        yPos = ((doc as any).lastAutoTable?.finalY ?? yPos + 40) + 12;
        doc.setFontSize(12);
        doc.setFont('helvetica', 'bold');
        doc.text('Refunds by Category', 14, yPos);
        yPos += 3;
        autoTable(doc, {
          startY: yPos,
          body: [
            ...sortByAmountAsc(data.refundsByCategory).map(([cat, amount]) => [cat, `-${formatCurrency(amount)}`]),
            [{ content: 'Total Refunds', styles: { fontStyle: 'bold' as const } }, { content: `-${formatCurrency(data.totalRefunds)}`, styles: { fontStyle: 'bold' as const, textColor: [234, 88, 12] } }],
          ],
          margin: { left: 14, right: 14 },
          theme: 'striped',
          columnStyles: { 0: { cellWidth: 120 }, 1: { halign: 'right' } },
        });
      }

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      yPos = ((doc as any).lastAutoTable?.finalY ?? yPos + 40) + 12;
      doc.setFontSize(12);
      doc.setFont('helvetica', 'bold');
      doc.text('Expenses by Category', 14, yPos);
      yPos += 3;
      autoTable(doc, {
        startY: yPos,
        body: [
          ...sortByAmountAsc(data.expenseByCategory).map(([cat, amount]) => [cat, formatCurrency(amount)]),
          [{ content: 'Total Expenses', styles: { fontStyle: 'bold' as const } }, { content: formatCurrency(data.totalExpenses), styles: { fontStyle: 'bold' as const, textColor: [220, 38, 38] } }],
        ],
        margin: { left: 14, right: 14 },
        theme: 'striped',
        columnStyles: { 0: { cellWidth: 120 }, 1: { halign: 'right' } },
      });

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      yPos = ((doc as any).lastAutoTable?.finalY ?? yPos + 40) + 12;
      const netIncomeAfterFees = data.totalIncome - data.totalFees;
      const beginning = parseFloat(beginningBalance) || 0;
      autoTable(doc, {
        startY: yPos,
        body: [
          ...(beginning !== 0 ? [['Beginning Balance', formatCurrency(beginning)]] : []),
          ['Gross Income', formatCurrency(data.totalIncome)],
          ...(data.totalFees > 0 ? [['Less: Processing Fees', `-${formatCurrency(data.totalFees)}`], ['Net Income', formatCurrency(netIncomeAfterFees)]] : []),
          ...(data.totalRefunds > 0 ? [['Less: Refunds', `-${formatCurrency(data.totalRefunds)}`]] : []),
          ['Less: Expenses', `-${formatCurrency(data.totalExpenses)}`],
          [{ content: 'Net Surplus / Deficit', styles: { fontStyle: 'bold' as const } }, { content: formatCurrency(data.netIncome), styles: { fontStyle: 'bold' as const, textColor: data.netIncome >= 0 ? [22, 163, 74] : [220, 38, 38] } }],
          ...(beginning !== 0 ? [[{ content: 'Ending Balance', styles: { fontStyle: 'bold' as const } }, { content: formatCurrency(beginning + data.netIncome), styles: { fontStyle: 'bold' as const } }]] : []),
        ],
        margin: { left: 14, right: 14 },
        theme: 'grid',
        columnStyles: { 0: { cellWidth: 120 }, 1: { halign: 'right' } },
        styles: { fontSize: 11 },
      });

      if (data.eventSummary.length > 0) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        yPos = ((doc as any).lastAutoTable?.finalY ?? yPos + 40) + 12;
        doc.setFontSize(12);
        doc.setFont('helvetica', 'bold');
        doc.text('Event Summary', 14, yPos);
        yPos += 3;
        autoTable(doc, {
          startY: yPos,
          head: [['Event', 'Income', 'Expense', 'Profit/Loss']],
          body: data.eventSummary.map((e) => [
            e.eventName,
            formatCurrency(e.income),
            formatCurrency(e.expense),
            formatCurrency(e.profitLoss),
          ]),
          margin: { left: 14, right: 14 },
          theme: 'grid',
          headStyles: { fillColor: [79, 70, 229] },
          columnStyles: { 1: { halign: 'right' }, 2: { halign: 'right' }, 3: { halign: 'right' } },
        });
      }

      // Pending Money (only when no event filter)
      if (!eventFilter && (data.pendingReceivables > 0 || data.pendingPayables > 0)) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        yPos = ((doc as any).lastAutoTable?.finalY ?? yPos + 40) + 12;
        doc.setFontSize(12);
        doc.setFont('helvetica', 'bold');
        doc.text('Pending Money', 14, yPos);
        yPos += 3;
        autoTable(doc, {
          startY: yPos,
          body: [
            [{ content: 'Money to Receive', styles: { fillColor: [251, 191, 36] } }, { content: formatCurrency(data.pendingReceivables), styles: { fillColor: [251, 191, 36], fontStyle: 'bold' as const } }],
            [{ content: 'Bills to Pay', styles: { fillColor: [168, 85, 247] } }, { content: formatCurrency(data.pendingPayables), styles: { fillColor: [168, 85, 247], fontStyle: 'bold' as const } }],
          ],
          margin: { left: 14, right: 14 },
          theme: 'grid',
          columnStyles: { 0: { cellWidth: 120 }, 1: { halign: 'right' } },
          styles: { fontSize: 11 },
        });
      }

    const pageCount = doc.getNumberOfPages();
    for (let i = 1; i <= pageCount; i++) {
      doc.setPage(i);
      doc.setFontSize(8);
      doc.setFont('helvetica', 'normal');
      const pageHeight = doc.internal.pageSize.getHeight();
      doc.text(`Generated on ${new Date().toLocaleDateString('en-US', { timeZone: 'America/Chicago' })} | Page ${i} of ${pageCount}`, pageWidth / 2, pageHeight - 10, { align: 'center' });
    }

    doc.save(`${title.replace(/\s+/g, '-').toLowerCase()}-${dateRange.replace(/\s+/g, '-')}.pdf`);
  }, [activeReport, reportData, startDate, endDate, eventFilter, events, beginningBalance]);

  const handleDownloadCsv = useCallback(() => {
    if (!activeReport || !reportData) return;
    const data = reportData as AnnualReport;
    const beginning = parseFloat(beginningBalance) || 0;
    const netIncomeAfterFees = data.totalIncome - data.totalFees;

    const rows: string[][] = [
      ['Category', 'Amount'],
      ...(beginning !== 0 ? [['Beginning Balance', beginning.toFixed(2)]] : []),
      ...sortByAmountAsc(data.incomeByCategory).map(([cat, amount]) => [`Income: ${cat}`, amount.toFixed(2)]),
      ['Total Gross Income', data.totalIncome.toFixed(2)],
      ...(data.totalFees > 0 ? [
        ['Less: Processing Fees', (-data.totalFees).toFixed(2)],
        ['Net Income', netIncomeAfterFees.toFixed(2)],
      ] : []),
      ...sortByAmountAsc(data.refundsByCategory).map(([cat, amount]) => [`Refund: ${cat}`, (-amount).toFixed(2)]),
      ...(data.totalRefunds > 0 ? [['Total Refunds', (-data.totalRefunds).toFixed(2)]] : []),
      ...sortByAmountAsc(data.expenseByCategory).map(([cat, amount]) => [`Expense: ${cat}`, amount.toFixed(2)]),
      ['Total Expenses', data.totalExpenses.toFixed(2)],
      ['Net Surplus / Deficit', data.netIncome.toFixed(2)],
      ...(beginning !== 0 ? [['Ending Balance', (beginning + data.netIncome).toFixed(2)]] : []),
    ];

    const csv = rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `financial-report-${startDate}-to-${endDate}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(a.href);
  }, [activeReport, reportData, beginningBalance, startDate, endDate]);

  return (
    <div>
      <PageHeader title="Financial Report" description="Comprehensive financial summary for any time period." />

      {/* Report Type Tabs */}
      <div className="flex gap-1 mb-4 border-b border-gray-200 dark:border-gray-700">
        {REPORT_TABS.map((tab) => (
          <button
            key={tab.id}
            onClick={() => setActiveReport(tab.id)}
            className={`px-4 py-2 text-sm font-medium border-b-2 -mb-px transition-colors ${
              activeReport === tab.id
                ? 'border-primary-600 text-primary-600 dark:text-primary-400'
                : 'border-transparent text-gray-500 hover:text-gray-700 dark:hover:text-gray-300'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Date and Event Controls */}
      <div className="card p-4 mb-6">
        <div className="flex flex-wrap gap-3 items-center mb-3">
          <label className="text-sm font-medium">Period:</label>
          <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className="input text-sm py-1.5 w-auto" />
          <span className="text-gray-400 text-sm">to</span>
          <input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} className="input text-sm py-1.5 w-auto" />
          <button onClick={() => applyPreset('month')} className="btn btn-outline text-xs py-1">This Month</button>
          <button onClick={() => applyPreset('year')} className="btn btn-outline text-xs py-1">This Year</button>
        </div>
        {activeReport === 'financial-summary' && (
          <>
            <div className="flex flex-wrap gap-3 items-center mb-3">
              <label className="text-sm font-medium">Event (optional):</label>
              <select value={eventFilter} onChange={(e) => setEventFilter(e.target.value)} className="input text-sm py-1.5 w-auto min-w-[200px]">
                <option value="">All Events (includes AR/AP)</option>
                {events.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
              </select>
              <label className="text-sm font-medium">Beginning Balance ($):</label>
              <input
                type="number"
                step="0.01"
                value={beginningBalance}
                onChange={(e) => setBeginningBalance(e.target.value)}
                className="input text-sm py-1.5 w-28"
                title="Optional — set this to carry forward a prior balance for a treasurer-style cash-flow report"
              />
              <button onClick={fetchReport} className="btn btn-primary text-sm py-1.5">
                Generate Report
              </button>
            </div>
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-2">
              {eventFilter ? 'Shows income/expenses for selected event only' : 'Shows all income/expenses plus money owed to us and bills outstanding'}
            </p>
          </>
        )}
        {activeReport === 'treasurer' && (
          <p className="text-xs text-gray-500 dark:text-gray-400">Assets as of the period start/end, plus income and expense by category — matches the MEANT Inc. Treasurer&apos;s Report format.</p>
        )}
        {activeReport === 'handover' && (
          <p className="text-xs text-gray-500 dark:text-gray-400">Uses only the end date below — shows opening balances this BOD term started with vs. current standing as of that date.</p>
        )}
      </div>

      {activeReport === 'financial-summary' && (
        <>
          {loading && <div className="card p-8 text-center text-gray-400">Loading report...</div>}
          {!loading && reportData && (
            <>
              <div className="flex justify-end gap-2 mb-2">
                <button onClick={handleDownloadCsv} className="btn btn-outline text-sm flex items-center gap-1.5">
                  <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 10v6m0 0l-3-3m3 3l3-3m2 8H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" /></svg>
                  Download CSV
                </button>
                <button onClick={handleDownloadPDF} className="btn btn-outline text-sm flex items-center gap-1.5">
                  <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 10v6m0 0l-3-3m3 3l3-3m2 8H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" /></svg>
                  Download PDF
                </button>
              </div>
              <AnnualSummaryReport data={reportData as AnnualReport} eventMode={!!eventFilter} beginningBalance={parseFloat(beginningBalance) || 0} />
            </>
          )}
        </>
      )}

      {activeReport === 'treasurer' && <TreasurerReportView startDate={startDate} endDate={endDate} />}
      {activeReport === 'handover' && <HandoverReportView endDate={endDate} />}
    </div>
  );
}

function AnnualSummaryReport({ data: d, eventMode, beginningBalance }: { data: AnnualReport; eventMode: boolean; beginningBalance: number }) {
  const netIncomeAfterFees = d.totalIncome - d.totalFees;
  return (
    <div className="space-y-6">
      {beginningBalance !== 0 && (
        <div className="card p-4 flex justify-between items-center text-sm">
          <span className="text-gray-500 dark:text-gray-400">Beginning Balance</span>
          <span className="font-semibold">{formatCurrency(beginningBalance)}</span>
        </div>
      )}
      <div className="card p-6">
        <h3 className="text-lg font-semibold mb-4">Financial Summary</h3>
        <div className={`grid grid-cols-1 gap-6 ${d.totalRefunds > 0 ? 'sm:grid-cols-3' : 'sm:grid-cols-2'}`}>
          {/* Income Section */}
          <div>
            <h4 className="font-semibold text-sm mb-2 text-green-600">Income by Category (Gross)</h4>
            {sortByAmountAsc(d.incomeByCategory).map(([cat, amount]) => (
              <div key={cat} className="flex justify-between text-sm py-1 border-b border-gray-100 dark:border-gray-800">
                <span>{cat}</span><span>{formatCurrency(amount)}</span>
              </div>
            ))}
            <div className="flex justify-between font-bold text-sm pt-2 mt-1 border-t-2 border-green-300">
              <span>Total Gross Income</span><span className="text-green-600">{formatCurrency(d.totalIncome)}</span>
            </div>

            {d.totalFees > 0 && (
              <div className="mt-3 pt-3 border-t border-gray-200 dark:border-gray-700 space-y-1">
                <div className="flex justify-between text-sm text-orange-600 dark:text-orange-400">
                  <span>Less: Processing Fees</span><span>-{formatCurrency(d.totalFees)}</span>
                </div>
                <div className="flex justify-between font-bold text-sm pt-1 border-t border-green-200">
                  <span>Net Income</span><span className="text-green-600">{formatCurrency(netIncomeAfterFees)}</span>
                </div>
              </div>
            )}
          </div>

          {/* Refunds Section */}
          {d.totalRefunds > 0 && (
            <div>
              <h4 className="font-semibold text-sm mb-2 text-amber-600">Refunds by Category</h4>
              {sortByAmountAsc(d.refundsByCategory).map(([cat, amount]) => (
                <div key={cat} className="flex justify-between text-sm py-1 border-b border-gray-100 dark:border-gray-800">
                  <span>{cat}</span><span>-{formatCurrency(amount)}</span>
                </div>
              ))}
              <div className="flex justify-between font-bold text-sm pt-2 mt-1 border-t-2 border-amber-300">
                <span>Total Refunds</span><span className="text-amber-600">-{formatCurrency(d.totalRefunds)}</span>
              </div>
            </div>
          )}

          {/* Expenses Section */}
          <div>
            <h4 className="font-semibold text-sm mb-2 text-red-600">Expenses by Category</h4>
            {Object.entries(d.expenseByCategory).length > 0 ? (
              sortByAmountAsc(d.expenseByCategory).map(([cat, amount]) => (
                <div key={cat} className="flex justify-between text-sm py-1 border-b border-gray-100 dark:border-gray-800">
                  <span>{cat}</span><span>{formatCurrency(amount)}</span>
                </div>
              ))
            ) : (
              <div className="text-sm text-gray-400 py-1">No expenses</div>
            )}
            <div className="flex justify-between font-bold text-sm pt-2 mt-1 border-t-2 border-red-300">
              <span>Total Expenses</span><span className="text-red-600">{formatCurrency(d.totalExpenses)}</span>
            </div>
          </div>
        </div>

        {/* Net Surplus / Deficit */}
        <div className="mt-6 p-4 rounded-lg flex justify-between items-center" style={{ background: d.netIncome >= 0 ? 'rgba(22,163,74,0.08)' : 'rgba(220,38,38,0.08)' }}>
          <div>
            <div className="text-xs text-gray-500 uppercase">Net Surplus / Deficit</div>
            <div className={`text-2xl font-bold ${d.netIncome >= 0 ? 'text-green-600' : 'text-red-600'}`}>{formatCurrency(d.netIncome)}</div>
          </div>
          <div className="text-right text-sm text-gray-600 dark:text-gray-400">
            <div>Gross Income: {formatCurrency(d.totalIncome)}</div>
            {d.totalFees > 0 && <div>Less: Fees: -{formatCurrency(d.totalFees)}</div>}
            {d.totalFees > 0 && <div>Net Income: {formatCurrency(netIncomeAfterFees)}</div>}
            {d.totalRefunds > 0 && <div>Less: Refunds: -{formatCurrency(d.totalRefunds)}</div>}
            <div>Less: Expenses: -{formatCurrency(d.totalExpenses)}</div>
          </div>
        </div>

        {beginningBalance !== 0 && (
          <div className="mt-3 flex justify-between items-center text-sm border-t border-gray-200 dark:border-gray-700 pt-3">
            <span className="text-gray-500 dark:text-gray-400">Ending Balance (Beginning + Net Surplus/Deficit)</span>
            <span className="font-bold">{formatCurrency(beginningBalance + d.netIncome)}</span>
          </div>
        )}
      </div>

      {d.eventSummary.length > 0 && (
        <div className="card p-6">
          <h3 className="text-lg font-semibold mb-4">Event Summary</h3>
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-gray-200 dark:border-gray-700">
                <th className="p-2 text-left font-semibold">Event</th>
                <th className="p-2 text-right font-semibold text-green-600">Income</th>
                <th className="p-2 text-right font-semibold text-red-600">Expense</th>
                <th className="p-2 text-right font-semibold">Profit/Loss</th>
              </tr>
            </thead>
            <tbody>
              {d.eventSummary.map((e) => (
                <tr key={e.eventName} className="border-b border-gray-100 dark:border-gray-800">
                  <td className="p-2 font-medium">{e.eventName}</td>
                  <td className="p-2 text-right text-green-600">{formatCurrency(e.income)}</td>
                  <td className="p-2 text-right text-red-600">{formatCurrency(e.expense)}</td>
                  <td className={`p-2 text-right font-semibold ${e.profitLoss >= 0 ? 'text-green-600' : 'text-red-600'}`}>{formatCurrency(e.profitLoss)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {!eventMode && (d.pendingReceivables > 0 || d.pendingPayables > 0) && (
        <div className="card p-6">
          <h3 className="text-lg font-semibold mb-4">Pending Money</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="p-4 bg-amber-50 dark:bg-amber-900/20 rounded-lg">
              <div className="text-xs text-gray-500 uppercase">Money to Receive</div>
              <div className="text-xl font-bold text-amber-600">{formatCurrency(d.pendingReceivables)}</div>
            </div>
            <div className="p-4 bg-purple-50 dark:bg-purple-900/20 rounded-lg">
              <div className="text-xs text-gray-500 uppercase">Bills to Pay</div>
              <div className="text-xl font-bold text-purple-600">{formatCurrency(d.pendingPayables)}</div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
