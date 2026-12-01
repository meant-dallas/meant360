import { prisma } from '@/lib/db';
import { toNumber } from '@/lib/utils';
import {
  getFinancialSummary,
  getEventBreakdown,
  getTransactionsForFilter,
  classifyLineItem,
  isExcludedBucket,
  type FinTxnWithRelations,
} from '@/services/fin-summary.service';

export const finReportsService = {
  async monthlyIncome(startDate: string, endDate: string, eventId?: string) {
    // Include both income and refund types (refunds are negative income)
    const [incomeTxns, refundTxns] = await Promise.all([
      getTransactionsForFilter({ startDate, endDate, eventId, type: 'income' }),
      getTransactionsForFilter({ startDate, endDate, eventId, type: 'refund' }),
    ]);
    return groupByMonthAndCategory([...incomeTxns, ...refundTxns], eventId);
  },

  async monthlyExpenses(startDate: string, endDate: string, eventId?: string) {
    const txns = await getTransactionsForFilter({ startDate, endDate, eventId, type: 'expense' });
    return groupByMonthAndCategory(txns, eventId);
  },

  async annualSummary(startDate: string, endDate: string, eventId?: string) {
    const summary = await getFinancialSummary({ startDate, endDate, eventId });
    return {
      startDate,
      endDate,
      // Gross — refunds are their own figure (totalRefunds), not netted in
      // here; netIncome already accounts for them (see summarizeByCategory).
      totalIncome: summary.totalIncome,
      totalExpenses: summary.totalExpenses,
      totalRefunds: summary.totalRefunds,
      totalFees: summary.totalFees,
      netIncome: summary.netIncome,
      incomeByCategory: summary.incomeByCategory,
      expenseByCategory: summary.expenseByCategory,
      refundsByCategory: summary.refundsByCategory,
      eventSummary: summary.eventBreakdown ?? [],
      pendingReceivables: summary.pendingReceivables ?? 0,
      pendingPayables: summary.pendingPayables ?? 0,
    };
  },

  async eventSummary(startDate: string, endDate: string) {
    return getEventBreakdown({ startDate, endDate });
  },

  async receivablesSummary() {
    const items = await prisma.finAccountsReceivable.findMany({
      where: { status: { in: ['pending', 'partial'] } },
      orderBy: { dueDate: 'asc' },
    });

    let total = 0;
    const now = new Date();
    let overdue = 0;
    for (const item of items) {
      const remaining = toNumber(item.amount) - toNumber(item.receivedAmount);
      total += remaining;
      if (item.dueDate && item.dueDate < now) overdue += remaining;
    }

    return { total, overdue, items };
  },

  async payablesSummary() {
    const items = await prisma.finAccountsPayable.findMany({
      where: { status: { in: ['pending', 'partial'] } },
      orderBy: { dueDate: 'asc' },
    });

    let total = 0;
    const now = new Date();
    let overdue = 0;
    for (const item of items) {
      const remaining = toNumber(item.amount) - toNumber(item.paidAmount);
      total += remaining;
      if (item.dueDate && item.dueDate < now) overdue += remaining;
    }

    return { total, overdue, items };
  },

  async overview(startDate: string, endDate: string) {
    const summary = await getFinancialSummary({ startDate, endDate });
    const apOutstanding = summary.pendingPayables ?? 0;
    const arOutstanding = summary.pendingReceivables ?? 0;
    // Dashboard-only view: unpaid bills are a real, near-certain obligation,
    // so Total Expenses (and Net) fold them in here — unlike the Financial
    // Report page, which stays strictly "money that has actually moved" by
    // reading summary.totalExpenses/netIncome directly.
    const totalExpenses = summary.totalExpenses + apOutstanding;
    return {
      totalIncome: summary.totalIncome,
      totalExpenses,
      totalRefunds: summary.totalRefunds,
      totalFees: summary.totalFees,
      netBalance: summary.totalIncome - totalExpenses - summary.totalRefunds,
      incomeByCategory: summary.incomeByCategory,
      expenseByCategory: summary.expenseByCategory,
      refundsByCategory: summary.refundsByCategory,
      uncategorized: summary.uncategorizedCount,
      arOutstanding,
      apOutstanding,
    };
  },
};

function groupByMonthAndCategory(txns: FinTxnWithRelations[], eventId?: string) {
  const months: Record<string, Record<string, number>> = {};
  const categories = new Set<string>();

  for (const t of txns) {
    const monthKey = `${t.transactionDate.getFullYear()}-${String(t.transactionDate.getMonth() + 1).padStart(2, '0')}`;

    if (!months[monthKey]) months[monthKey] = {};

    if (t.splits.length > 0) {
      const relevantSplits = eventId
        ? t.splits.filter((s) => (s.eventId ?? t.eventId) === eventId)
        : t.splits;
      for (const split of relevantSplits) {
        const { bucket, magnitude } = classifyLineItem(split.category?.type, t.type, toNumber(split.amount));
        if (isExcludedBucket(bucket)) continue;
        const catName = split.category?.name ?? 'Uncategorized';
        categories.add(catName);
        months[monthKey][catName] = (months[monthKey][catName] ?? 0) + (bucket === 'refund' ? -magnitude : magnitude);
      }
    } else {
      const { bucket, magnitude } = classifyLineItem(t.category?.type, t.type, toNumber(t.netAmount));
      if (isExcludedBucket(bucket)) continue;
      const catName = t.category?.name ?? 'Uncategorized';
      categories.add(catName);
      months[monthKey][catName] = (months[monthKey][catName] ?? 0) + (bucket === 'refund' ? -magnitude : magnitude);
    }
  }

  const monthTotals: Record<string, number> = {};
  const categoryTotals: Record<string, number> = {};
  let grandTotal = 0;

  for (const [month, cats] of Object.entries(months)) {
    let monthSum = 0;
    for (const [cat, amount] of Object.entries(cats)) {
      monthSum += amount;
      categoryTotals[cat] = (categoryTotals[cat] ?? 0) + amount;
    }
    monthTotals[month] = monthSum;
    grandTotal += monthSum;
  }

  return {
    months,
    categories: Array.from(categories).sort(),
    monthTotals,
    categoryTotals,
    grandTotal,
  };
}
