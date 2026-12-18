/**
 * Single source of truth for the financial ledger's category buckets —
 * every FinCategory.type value, its display label/description/color, and
 * which buckets are offered when creating a new category. Shared between
 * server code (services) and client pages (Categories, Transactions) so
 * the dropdowns everywhere stay in sync instead of drifting independently.
 *
 * A category's bucket is authoritative over the raw ledger `type`
 * (income/expense) a transaction happened to sync in as — e.g. a PayPal
 * payout that PayPal itself labels "refund" but which is really a
 * member-reimbursement payout gets bucketed accordingly via its category,
 * not treated as a real refund.
 *
 * 'reimbursement' and 'do_not_consider' both exist for money that's already
 * been counted once elsewhere in the ledger — counting it again would
 * double it. Both are legacy catch-alls now: member expenses are tracked
 * purely via provider:'manual' + excluded:true (see fin-transaction.service.ts),
 * so no category needs the reimbursement bucket going forward. Kept in the
 * type union only so the one pre-existing (unused) category isn't orphaned;
 * neither is offered for new categories.
 *
 * 'transfer' is a live, current bucket (not legacy) for money moving between
 * the org's own accounts — PayPal<->bank, Square payouts, CD->Savings at
 * maturity. Excluded from every total for the same double-counting reason,
 * but unlike the two legacy buckets above, new rows land here routinely
 * (see scripts/ledger-transfer-import.ts) and classifyLineItem already
 * defaults an uncategorized raw type:'transfer' row to this bucket.
 */
export type CategoryBucket = 'income' | 'expense' | 'refund' | 'reimbursement' | 'do_not_consider' | 'transfer';

export const CATEGORY_BUCKET_ORDER: CategoryBucket[] = ['income', 'expense', 'refund', 'transfer', 'reimbursement', 'do_not_consider'];

/** Buckets offered when creating/editing a category — excludes both legacy catch-alls. */
export const NEW_CATEGORY_BUCKETS: CategoryBucket[] = ['income', 'expense', 'refund', 'transfer'];

export const CATEGORY_BUCKET_LABELS: Record<CategoryBucket, string> = {
  income: 'Income',
  expense: 'Expense',
  refund: 'Refund',
  transfer: 'Internal Transfer',
  reimbursement: 'Reimbursement (legacy)',
  do_not_consider: 'Do Not Consider (legacy)',
};

export const CATEGORY_BUCKET_DESCRIPTIONS: Record<CategoryBucket, string> = {
  income: 'Counts toward Total Income everywhere.',
  expense: 'Counts toward Total Expenses everywhere.',
  refund: 'Subtracted from Total Income (e.g. cancellation refunds).',
  transfer: 'Money moving between the org\'s own accounts (PayPal <-> bank, Square payouts, CD -> Savings at maturity). Real money for account-balance purposes, but never income or expense — excluded from every P&L total.',
  reimbursement: 'Legacy exclusion bucket, no longer in use — member expenses are now tracked via provider:\'manual\' + excluded:true instead. Not offered for new categories.',
  do_not_consider: 'Legacy catch-all exclusion bucket. Not offered for new categories.',
};

export const CATEGORY_BUCKET_COLORS: Record<CategoryBucket, string> = {
  income: 'text-green-600',
  expense: 'text-red-600',
  refund: 'text-orange-600',
  transfer: 'text-blue-600',
  reimbursement: 'text-gray-500',
  do_not_consider: 'text-gray-500',
};

const CATEGORY_BUCKET_SET = new Set<CategoryBucket>(CATEGORY_BUCKET_ORDER);

export function isCategoryBucket(value: string | null | undefined): value is CategoryBucket {
  return !!value && CATEGORY_BUCKET_SET.has(value as CategoryBucket);
}

/** Buckets that show up in the ledger but never contribute to any total. */
export function isExcludedBucket(bucket: CategoryBucket): boolean {
  return bucket === 'do_not_consider' || bucket === 'reimbursement' || bucket === 'transfer';
}
