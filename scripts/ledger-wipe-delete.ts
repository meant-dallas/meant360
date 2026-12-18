// Run with:
//   npx tsx --env-file=.env.development.local scripts/ledger-wipe-delete.ts cash,check         (dry run, default)
//   CONFIRM=yes npx tsx --env-file=.env.development.local scripts/ledger-wipe-delete.ts cash,check   (actually deletes)
//
// Deletes FinRawTransaction rows for the given provider(s). Hard safety net:
// refuses to touch provider:'manual' AND type:'expense' rows no matter what
// providers are passed, since that's the permanently-preserved set.
import { PrismaClient } from '../src/generated/prisma/client';
import { PrismaNeonHttp } from '@prisma/adapter-neon';

const prisma = new PrismaClient({ adapter: new PrismaNeonHttp(process.env.DATABASE_URL!, { fullResults: true }) });

async function main() {
  const providersArg = process.argv[2];
  if (!providersArg) {
    console.error('Usage: ledger-wipe-delete.ts <provider1,provider2,...>');
    process.exit(1);
  }
  const providers = providersArg.split(',').map((p) => p.trim());
  const confirm = process.env.CONFIRM === 'yes';

  const url = new URL(process.env.DATABASE_URL!);
  console.log(`Host: ${url.hostname}`);
  console.log(`Providers targeted: ${providers.join(', ')}`);
  console.log(`Mode: ${confirm ? 'LIVE DELETE' : 'DRY RUN (no changes)'}\n`);

  const where = { provider: { in: providers }, NOT: { provider: 'manual', type: 'expense' } };

  const rows = await prisma.finRawTransaction.findMany({
    where,
    select: { id: true, provider: true, type: true, externalId: true, netAmount: true, payerName: true, description: true, transactionDate: true, eventId: true },
    orderBy: [{ provider: 'asc' }, { type: 'asc' }],
  });

  const byProviderType = new Map<string, { count: number; sum: number }>();
  for (const r of rows) {
    const key = `${r.provider} / ${r.type}`;
    const entry = byProviderType.get(key) ?? { count: 0, sum: 0 };
    entry.count++;
    entry.sum += Number(r.netAmount);
    byProviderType.set(key, entry);
  }

  console.log('Rows matched:');
  for (const [key, { count, sum }] of Array.from(byProviderType)) {
    console.log(`  ${key.padEnd(20)} count=${count.toString().padStart(5)}  netSum=${sum.toFixed(2)}`);
  }
  console.log(`  TOTAL: ${rows.length} rows\n`);

  if (!confirm) {
    console.log('Dry run only — rerun with CONFIRM=yes to actually delete these rows.');
    return;
  }

  // Splits reference transactionId — clear those first to avoid orphaned rows.
  const ids = rows.map((r) => r.id);
  const splitsDeleted = await prisma.finTransactionSplit.deleteMany({ where: { transactionId: { in: ids } } });
  const deleted = await prisma.finRawTransaction.deleteMany({ where });

  console.log(`Deleted ${deleted.count} FinRawTransaction rows (and ${splitsDeleted.count} split rows) for provider(s): ${providers.join(', ')}`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
