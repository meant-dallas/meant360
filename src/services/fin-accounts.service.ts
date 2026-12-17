import { prisma } from '@/lib/db';
import { classifyLineItem } from '@/services/fin-summary.service';

/**
 * An account's balance as of any date — openingBalance plus every ledger
 * transaction between openingBalanceDate and asOfDate (inclusive). Powers
 * both the live "Current Expected Standing" (asOfDate omitted = now) and
 * historical report snapshots (e.g. a Treasurer's Report's "Assets as of
 * [period end]"), so there's one implementation instead of two drifting
 * copies.
 *
 * Account-to-ledger mapping: PayPal and Checking pull in their own
 * provider-based income/expense/refund rows (the normal case); every
 * account additionally picks up any type:'transfer' row tagged to it via
 * metadata.transferAccount (its value is the account's own name,
 * lowercased) — not provider alone, since e.g. a PayPal<->bank transfer's
 * two rows can both be provider:'paypal' and would otherwise nearly cancel
 * if attributed to the same account. This is what makes a CD->Savings
 * maturity move show up on both accounts correctly, the same way a
 * PayPal<->bank transfer does. An account with no provider-based rows and
 * no transfer rows ever tagged to it (e.g. Savings before any transfer was
 * recorded) is effectively static — just the opening balance.
 */
export async function getAccountBalanceAsOf(
  accountName: string,
  openingBalance: number,
  openingBalanceDate: Date | null,
  asOfDate?: Date,
): Promise<number | null> {
  if (!openingBalanceDate) return null;
  if (asOfDate && asOfDate < openingBalanceDate) return null; // asking about a date before this account's own anchor
  const name = accountName.toLowerCase();
  const dateFilter = asOfDate ? { gte: openingBalanceDate, lte: asOfDate } : { gte: openingBalanceDate };
  let delta = 0;

  // Provider-based income/expense/refund rows — type:'transfer' is always
  // excluded here (via the `type: { not: 'transfer' }` filter) regardless
  // of its metadata tag, so it can never be double-handled alongside the
  // single transfer query below.
  if (name.includes('paypal')) {
    const rows = await prisma.finRawTransaction.findMany({
      where: { provider: 'paypal', type: { not: 'transfer' }, status: 'Completed', excluded: false, transactionDate: dateFilter },
      include: { category: true },
    });
    for (const r of rows) {
      const { bucket, magnitude } = classifyLineItem(r.category?.type, r.type, Number(r.netAmount));
      if (bucket === 'do_not_consider' || bucket === 'reimbursement' || bucket === 'transfer') continue;
      delta += bucket === 'income' ? magnitude : -magnitude;
    }
  } else if (name.includes('checking')) {
    const bankRows = await prisma.finRawTransaction.findMany({ where: { provider: { in: ['zelle', 'check', 'cash'] }, type: { not: 'transfer' }, status: 'Completed', excluded: false, transactionDate: dateFilter }, include: { category: true } });
    for (const r of bankRows) {
      const { bucket, magnitude } = classifyLineItem(r.category?.type, r.type, Number(r.netAmount));
      if (bucket === 'do_not_consider' || bucket === 'reimbursement' || bucket === 'transfer') continue;
      delta += bucket === 'income' ? magnitude : -magnitude;
    }
  }

  // The single place every account (including the provider-based ones
  // above) picks up transfers explicitly tagged to it — the only
  // mechanism at all for accounts with no provider of their own (Savings, CD).
  const transferRows = await prisma.finRawTransaction.findMany({
    where: { type: 'transfer', status: 'Completed', transactionDate: dateFilter, metadata: { path: ['transferAccount'], equals: name } },
  });
  for (const r of transferRows) delta += Number(r.netAmount);

  return openingBalance + delta;
}

export interface AccountBalanceRow {
  id: string;
  name: string;
  openingBalance: number;
  openingBalanceDate: Date | null;
  balance: number | null; // null only when openingBalanceDate is unset
}

/** Every FinSimpleAccount's balance as of a given date (or now, if omitted). */
export async function getAllAccountBalancesAsOf(asOfDate?: Date): Promise<AccountBalanceRow[]> {
  const accounts = await prisma.finSimpleAccount.findMany({ orderBy: { sortOrder: 'asc' } });
  return Promise.all(
    accounts.map(async (a) => ({
      id: a.id,
      name: a.name,
      openingBalance: Number(a.openingBalance),
      openingBalanceDate: a.openingBalanceDate,
      balance: await getAccountBalanceAsOf(a.name, Number(a.openingBalance), a.openingBalanceDate, asOfDate),
    })),
  );
}
