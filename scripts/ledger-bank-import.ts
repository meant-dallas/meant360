// Run with:
//   npx tsx --env-file=.env.development.local scripts/ledger-bank-import.ts                  (dry run, default)
//   CONFIRM=yes npx tsx --env-file=.env.development.local scripts/ledger-bank-import.ts       (actually inserts)
//
// Imports Zelle + Check + the 2 undetailed "Deposit" lines + the 1 undetailed
// "Withdrawal" line from the full-year bank export CSV as fresh FinRawTransaction
// rows. Square-payout and PayPal-transfer lines are deliberately excluded — that
// money is already counted once via the Square/PayPal provider sync, so
// re-adding it here would double-count it.
//
// No event/member/category attribution is set — left null on purpose, per
// instruction: that gets done manually afterward through the UI.
import fs from 'fs';
import crypto from 'crypto';
import { PrismaClient, Prisma } from '../src/generated/prisma/client';
import { PrismaNeonHttp } from '@prisma/adapter-neon';

// Minimal quote-aware parser for this export's format (every field
// double-quoted; dollar amounts like "$1,750.00" contain commas inside the
// quotes, so a plain split(',') misparses them) — avoids adding a new
// dependency for a one-off script.
function splitCsvLine(line: string): string[] {
  const cells: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (ch === ',' && !inQuotes) {
      cells.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  cells.push(cur);
  return cells.map((c) => c.trim());
}

function parseCsv(content: string): Record<string, string>[] {
  const lines = content.split(/\r?\n/).filter((l) => l.trim().length > 0);
  const headers = splitCsvLine(lines[0]);
  return lines.slice(1).map((line) => {
    const cells = splitCsvLine(line);
    return Object.fromEntries(headers.map((h, i) => [h, cells[i] ?? '']));
  });
}

const prisma = new PrismaClient({ adapter: new PrismaNeonHttp(process.env.DATABASE_URL!, { fullResults: true }) });

const CSV_PATH = '/Users/vipinunnikrishnan/Downloads/export_20261216 (1).csv';

interface BankRow {
  Date: string;
  Description: string;
  'Check Number': string;
  Amount: string;
  Balance: string;
  Order: string;
}

interface ParsedTxn {
  provider: 'zelle' | 'check' | 'cash';
  type: 'income' | 'expense';
  amount: number;
  payerName: string | null;
  description: string;
  date: Date;
  dedupeKey: string;
}

function parseAmount(s: string): number {
  return parseFloat(s.trim().replace(/\$/g, '').replace(/,/g, ''));
}

function parseDate(s: string): Date {
  const [m, d, y] = s.split('/').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

function extractZelleName(desc: string): string | null {
  let m = desc.match(/Zelle\s+To\s+(.+?)\s+\+?1?-?800-531-1401/i);
  if (m) return m[1].trim();
  m = desc.match(/Zelle\s+From\s+(.+?)\s+\+?1?-?800-531-1401/i);
  if (m) return m[1].trim();
  m = desc.match(/Zelle\s+(.+?)\s+\+?1?-?800-531-1401/i);
  if (m) return m[1].trim();
  m = desc.match(/Zelle Transfer\s+(?:Conf#\s*\S+;\s*)?CONF#\s*\S+;\s*(.+)/i);
  if (m) return m[1].trim();
  m = desc.match(/Zelle Transfer Conf#\s*\S+;\s*(.+)/i);
  if (m) return m[1].trim();
  return null;
}

function parseRows(rows: BankRow[]): { included: ParsedTxn[]; excluded: { reason: string; row: BankRow }[] } {
  const included: ParsedTxn[] = [];
  const excluded: { reason: string; row: BankRow }[] = [];
  const seenKeys = new Map<string, number>();

  for (const row of rows) {
    const desc = row.Description;
    const amount = parseAmount(row.Amount);
    const date = parseDate(row.Date);

    let provider: ParsedTxn['provider'] | null = null;
    let payerName: string | null = null;

    if (/Zelle/i.test(desc)) {
      provider = 'zelle';
      payerName = extractZelleName(desc);
    } else if (/Check SERIAL/i.test(desc)) {
      provider = 'check';
      payerName = row['Check Number'] ? `Check #${row['Check Number']}` : null;
    } else if (desc.trim() === 'Deposit' || desc.trim() === 'Withdrawal') {
      provider = 'cash'; // undetailed bank line — best-effort default, fix via UI if actually a check
    } else if (/Square|PAYPAL/i.test(desc)) {
      excluded.push({ reason: 'provider settlement (already counted via provider sync)', row });
      continue;
    } else {
      excluded.push({ reason: 'unrecognized description', row });
      continue;
    }

    const type: ParsedTxn['type'] = amount < 0 ? 'expense' : 'income';
    const dedupeBase = `${row.Date}|${desc}|${row.Amount}`;
    const occurrence = (seenKeys.get(dedupeBase) ?? 0) + 1;
    seenKeys.set(dedupeBase, occurrence);
    const dedupeKey = `bank:${crypto.createHash('sha256').update(`${dedupeBase}|${occurrence}`).digest('hex').slice(0, 32)}`;

    included.push({ provider, type, amount: Math.abs(amount), payerName, description: desc.replace(/\s+/g, ' ').trim(), date, dedupeKey });
  }

  return { included, excluded };
}

async function main() {
  const confirm = process.env.CONFIRM === 'yes';
  const url = new URL(process.env.DATABASE_URL!);
  console.log(`Host: ${url.hostname}`);
  console.log(`Mode: ${confirm ? 'LIVE INSERT' : 'DRY RUN (no changes)'}\n`);

  const csvContent = fs.readFileSync(CSV_PATH, 'utf-8');
  const rows = parseCsv(csvContent) as unknown as BankRow[];

  const { included, excluded } = parseRows(rows);

  const byProviderType = new Map<string, { count: number; sum: number }>();
  for (const t of included) {
    const key = `${t.provider} / ${t.type}`;
    const e = byProviderType.get(key) ?? { count: 0, sum: 0 };
    e.count++;
    e.sum += t.amount;
    byProviderType.set(key, e);
  }
  console.log('To import:');
  for (const [key, { count, sum }] of Array.from(byProviderType)) {
    console.log(`  ${key.padEnd(18)} count=${count.toString().padStart(4)}  sum=${sum.toFixed(2)}`);
  }
  console.log(`  TOTAL: ${included.length} rows\n`);

  console.log(`Excluded: ${excluded.length} rows`);
  const excludedByReason = new Map<string, number>();
  for (const e of excluded) excludedByReason.set(e.reason, (excludedByReason.get(e.reason) ?? 0) + 1);
  for (const [reason, count] of Array.from(excludedByReason)) console.log(`  ${count}  ${reason}`);

  if (!confirm) {
    console.log('\nSample of rows that would be created:');
    for (const t of included.slice(0, 8)) {
      console.log(`  ${t.date.toISOString().slice(0, 10)}  ${t.provider.padEnd(6)} ${t.type.padEnd(8)} $${t.amount.toFixed(2).padStart(10)}  ${t.payerName ?? '(no name)'} | ${t.description}`);
    }
    console.log('\nDry run only — rerun with CONFIRM=yes to actually insert these rows.');
    return;
  }

  let created = 0;
  for (const t of included) {
    const existing = await prisma.finRawTransaction.findUnique({ where: { externalId: t.dedupeKey } });
    if (existing) continue;
    await prisma.finRawTransaction.create({
      data: {
        provider: t.provider,
        externalId: t.dedupeKey,
        type: t.type,
        grossAmount: new Prisma.Decimal(t.amount),
        fee: new Prisma.Decimal(0),
        netAmount: new Prisma.Decimal(t.amount),
        payerName: t.payerName,
        description: t.description,
        transactionDate: t.date,
        status: 'Completed',
        metadata: { bankImport: true, sourceFile: CSV_PATH.split('/').pop() } as Prisma.InputJsonValue,
      },
    });
    created++;
  }
  console.log(`\nCreated ${created} FinRawTransaction rows (${included.length - created} already existed, skipped).`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
