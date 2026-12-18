// Read-only. Run with: npx tsx --env-file=.env.development.local scripts/ledger-reconcile-audit.ts
// Sanity-checks the DB this is pointed at, then reports what the wipe/reimport
// exercise needs to know: FinRawTransaction counts per provider (what gets
// wiped vs. kept), and legacy Income/Expense/Transaction migration coverage
// (what's blocking dropping those tables).
import { PrismaClient } from '../src/generated/prisma/client';
import { PrismaNeonHttp } from '@prisma/adapter-neon';

const prisma = new PrismaClient({ adapter: new PrismaNeonHttp(process.env.DATABASE_URL!, { fullResults: true }) });

async function main() {
  const url = new URL(process.env.DATABASE_URL!);
  console.log(`Connected host: ${url.hostname}\n`);

  console.log('=== FinRawTransaction by provider (what the wipe/reimport touches) ===');
  const byProvider = await prisma.finRawTransaction.groupBy({
    by: ['provider', 'type'],
    _count: { _all: true },
    _sum: { netAmount: true },
  });
  for (const row of byProvider.sort((a, b) => a.provider.localeCompare(b.provider) || a.type.localeCompare(b.type))) {
    console.log(`${row.provider.padEnd(10)} ${row.type.padEnd(10)} count=${row._count._all.toString().padStart(6)}  netSum=${row._sum.netAmount}`);
  }

  console.log('\n=== Legacy table row counts ===');
  const [incomeCount, expenseCount, transactionCount] = await Promise.all([
    prisma.income.count(),
    prisma.expense.count(),
    prisma.transaction.count(),
  ]);
  console.log(`legacy Income:      ${incomeCount}`);
  console.log(`legacy Expense:     ${expenseCount}`);
  console.log(`legacy Transaction: ${transactionCount}`);

  console.log('\n=== Legacy migration coverage (rows already copied into FinRawTransaction) ===');
  for (const table of ['income', 'expense'] as const) {
    const migrated = await prisma.finRawTransaction.findMany({
      where: { metadata: { path: ['legacySourceTable'], equals: table } },
      select: { metadata: true },
    });
    const migratedIds = new Set(
      migrated.map((r) => (r.metadata as { legacySourceId?: string } | null)?.legacySourceId).filter(Boolean),
    );
    const total = table === 'income' ? incomeCount : expenseCount;
    console.log(`${table.padEnd(8)} migrated=${migratedIds.size} / total=${total}  (unmigrated=${total - migratedIds.size})`);
  }

  console.log('\n=== Registration/payment linkage sanity (for re-tagging after reimport) ===');
  const [regTxnCount, participantTxnCount, memberPaymentTxnCount, ledgerChargeCount, ledgerRefundCount] = await Promise.all([
    prisma.eventItemRegistration.count({ where: { transactionId: { not: '' } } }),
    prisma.eventParticipant.count({ where: { transactionId: { not: '' } } }),
    prisma.memberPayment.count({ where: { transactionId: { not: '' } } }),
    prisma.registrationLedgerEntry.count({ where: { type: 'charge' } }),
    prisma.registrationLedgerEntry.count({ where: { type: 'refund' } }),
  ]);
  console.log(`EventItemRegistration with transactionId: ${regTxnCount}`);
  console.log(`EventParticipant with transactionId:       ${participantTxnCount}`);
  console.log(`MemberPayment with transactionId:          ${memberPaymentTxnCount}`);
  console.log(`RegistrationLedgerEntry 'charge' entries:   ${ledgerChargeCount}`);
  console.log(`RegistrationLedgerEntry 'refund' entries:   ${ledgerRefundCount}`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
