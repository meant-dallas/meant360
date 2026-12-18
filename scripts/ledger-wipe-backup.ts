// Read-only. Run with: npx tsx --env-file=.env.development.local scripts/ledger-wipe-backup.ts
// Dumps a full snapshot of every FinRawTransaction row that is NOT in the
// preserve set (provider:'manual' AND type:'expense') to a timestamped JSON
// file, before any deletion. One file per provider plus a combined file.
import fs from 'fs';
import path from 'path';
import { PrismaClient } from '../src/generated/prisma/client';
import { PrismaNeonHttp } from '@prisma/adapter-neon';

const prisma = new PrismaClient({ adapter: new PrismaNeonHttp(process.env.DATABASE_URL!, { fullResults: true }) });

const BACKUP_DIR = '/Users/vipinunnikrishnan/meant-treasurer-2026/ledger-wipe-backups';

async function main() {
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  fs.mkdirSync(BACKUP_DIR, { recursive: true });

  const rows = await prisma.finRawTransaction.findMany({
    where: { NOT: { provider: 'manual', type: 'expense' } },
    include: { category: true, event: { select: { id: true, name: true } }, member: { select: { id: true, firstName: true, lastName: true, email: true } }, splits: true },
    orderBy: [{ provider: 'asc' }, { transactionDate: 'asc' }],
  });

  console.log(`Total rows to back up (everything except manual+expense): ${rows.length}`);

  const byProvider = new Map<string, typeof rows>();
  for (const row of rows) {
    const list = byProvider.get(row.provider) ?? [];
    list.push(row);
    byProvider.set(row.provider, list);
  }

  const manifest: Record<string, number> = {};
  for (const [provider, providerRows] of Array.from(byProvider)) {
    const file = path.join(BACKUP_DIR, `${timestamp}_${provider}.json`);
    fs.writeFileSync(file, JSON.stringify(providerRows, null, 2));
    manifest[provider] = providerRows.length;
    console.log(`  ${provider.padEnd(10)} ${providerRows.length.toString().padStart(4)} rows -> ${file}`);
  }

  const combinedFile = path.join(BACKUP_DIR, `${timestamp}_ALL.json`);
  fs.writeFileSync(combinedFile, JSON.stringify(rows, null, 2));
  console.log(`\nCombined backup -> ${combinedFile}`);

  const manifestFile = path.join(BACKUP_DIR, `${timestamp}_manifest.json`);
  fs.writeFileSync(manifestFile, JSON.stringify({ timestamp, host: new URL(process.env.DATABASE_URL!).hostname, counts: manifest, totalRows: rows.length }, null, 2));
  console.log(`Manifest -> ${manifestFile}`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
