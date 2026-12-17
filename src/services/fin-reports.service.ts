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
import { getAllAccountBalancesAsOf, type AccountBalanceRow } from '@/services/fin-accounts.service';

interface AssetSnapshot {
  asOfDate: string;
  accounts: AccountBalanceRow[];
  accountsReceivable: number;
  accountsPayable: number; // stored as a negative number, matching the sample report's convention
  netAssets: number;
}

/** Live outstanding AR/AP — there's no ongoing historical snapshot of these
 * (only the one-time opening figures below), so every "as of" date other
 * than a recorded opening uses the same current figures. Real for a period
 * ending today; an approximation for a past period end. */
async function liveReceivablesAndPayables(): Promise<{ receivable: number; payable: number }> {
  const [ar, ap] = await Promise.all([
    prisma.finAccountsReceivable.findMany({ where: { status: { in: ['pending', 'partial'] } } }),
    prisma.finAccountsPayable.findMany({ where: { status: { in: ['pending', 'partial'] } } }),
  ]);
  const receivable = ar.reduce((s, i) => s + (toNumber(i.amount) - toNumber(i.receivedAmount)), 0);
  const payable = ap.reduce((s, i) => s + (toNumber(i.amount) - toNumber(i.paidAmount)), 0);
  return { receivable, payable };
}

/** A one-time opening AR/AP figure recorded for a specific year (there's no
 * ongoing historical AR/AP tracking — this is a manually-provided baseline,
 * stored as Settings keyed by year, e.g. opening_accounts_receivable_2026).
 * Returns null if nothing was recorded for that year, so callers can fall
 * back to treating the period start as $0 (the old default). */
async function openingReceivablesAndPayables(asOfDate: string): Promise<{ receivable: number; payable: number } | null> {
  const year = asOfDate.slice(0, 4);
  const [arSetting, apSetting] = await Promise.all([
    prisma.setting.findUnique({ where: { key: `opening_accounts_receivable_${year}` } }),
    prisma.setting.findUnique({ where: { key: `opening_accounts_payable_${year}` } }),
  ]);
  if (!arSetting && !apSetting) return null;
  return { receivable: parseFloat(arSetting?.value ?? '0') || 0, payable: parseFloat(apSetting?.value ?? '0') || 0 };
}

async function assetSnapshot(asOfDate: string, isLive: boolean): Promise<AssetSnapshot> {
  const accounts = await getAllAccountBalancesAsOf(new Date(`${asOfDate}T23:59:59Z`));
  const accountsTotal = accounts.reduce((s, a) => s + (a.balance ?? a.openingBalance), 0);
  const { receivable, payable } = isLive
    ? await liveReceivablesAndPayables()
    : (await openingReceivablesAndPayables(asOfDate)) ?? { receivable: 0, payable: 0 };
  return {
    asOfDate,
    accounts,
    accountsReceivable: receivable,
    accountsPayable: -payable,
    netAssets: accountsTotal + receivable - payable,
  };
}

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
    // Total Expenses stays strictly "money that has actually moved" (same
    // as summary.totalExpenses, no AP folded in) — unpaid bills aren't an
    // expense yet. Net Balance is the one figure that accounts for the
    // full pending picture: income minus expenses/refunds, minus what we
    // owe (AP), plus what's owed to us (AR).
    return {
      totalIncome: summary.totalIncome,
      totalExpenses: summary.totalExpenses,
      totalRefunds: summary.totalRefunds,
      totalFees: summary.totalFees,
      netBalance: summary.totalIncome - summary.totalExpenses - summary.totalRefunds - apOutstanding + arOutstanding,
      incomeByCategory: summary.incomeByCategory,
      expenseByCategory: summary.expenseByCategory,
      refundsByCategory: summary.refundsByCategory,
      uncategorized: summary.uncategorizedCount,
      arOutstanding,
      apOutstanding,
    };
  },

  /**
   * MEANT Inc. Treasurer's Report format: assets as of the period's start
   * and end (account balances via getAllAccountBalancesAsOf, plus AR/AP),
   * the change between them, and income/expense by category for the period
   * — reuses annualSummary's category breakdown rather than recomputing it.
   */
  async treasurerReport(startDate: string, endDate: string) {
    const [assetsStart, assetsEnd, summary] = await Promise.all([
      assetSnapshot(startDate, false),
      assetSnapshot(endDate, true),
      this.annualSummary(startDate, endDate),
    ]);
    return {
      startDate,
      endDate,
      assetsStart,
      assetsEnd,
      changeInAssets: assetsEnd.netAssets - assetsStart.netAssets,
      totalIncome: summary.totalIncome,
      totalExpenses: summary.totalExpenses,
      incomeByCategory: summary.incomeByCategory,
      expenseByCategory: summary.expenseByCategory,
    };
  },

  /**
   * Committee Hand Over Report format. "Opening Balances" is fully
   * derived (FinSimpleAccount.openingBalance/openingBalanceDate — the
   * balances this BOD term actually started with). "Current Standing" is
   * fully derived too (account balances as of endDate + live AR/AP). Two
   * pieces genuinely have no ledger signal and are caller-supplied,
   * defaulting to empty/zero: `changes` (inter-account transfers made
   * during the term, e.g. Savings -> CD — nothing in our imported bank
   * data covers CD/Savings activity) and `cashToDeposit` (cash/check
   * collected but not yet deposited — no registration in the system is
   * currently marked as paid-by-cash/check, so there's nothing to derive).
   */
  async handoverReport(
    endDate: string,
    opts: { cashToDeposit?: number; changes?: { account: string; amount: number; note?: string }[] } = {},
  ) {
    const openingAccounts = await prisma.finSimpleAccount.findMany({ orderBy: { sortOrder: 'asc' } });
    const accountsOpeningTotal = openingAccounts.reduce((s, a) => s + Number(a.openingBalance), 0);
    const openingDate = openingAccounts.find((a) => a.openingBalanceDate)?.openingBalanceDate;
    const openingDateStr = openingDate ? openingDate.toISOString().slice(0, 10) : null;

    // Fold in the recorded opening AR/AP (if any) so this report's Net
    // Change stays consistent with the Treasurer's Report's Change in
    // Assets — both should reflect the same real starting position.
    const openingOutstanding = openingDateStr ? (await openingReceivablesAndPayables(openingDateStr)) ?? { receivable: 0, payable: 0 } : { receivable: 0, payable: 0 };
    const openingTotal = accountsOpeningTotal + openingOutstanding.receivable - openingOutstanding.payable;

    const current = await assetSnapshot(endDate, true);
    const cashToDeposit = opts.cashToDeposit ?? 0;
    const changes = opts.changes ?? [];
    const currentTotal = current.netAssets + cashToDeposit;

    return {
      endDate,
      opening: {
        asOfDate: openingDateStr,
        accounts: openingAccounts.map((a) => ({ name: a.name, balance: Number(a.openingBalance) })),
        accountsReceivable: openingOutstanding.receivable,
        accountsPayable: -openingOutstanding.payable,
        total: openingTotal,
      },
      changes,
      current: {
        asOfDate: endDate,
        accounts: current.accounts.map((a) => ({ name: a.name, balance: a.balance ?? a.openingBalance })),
        accountsReceivable: current.accountsReceivable,
        accountsPayable: current.accountsPayable,
        cashToDeposit,
        total: currentTotal,
      },
      netChange: currentTotal - openingTotal,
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
