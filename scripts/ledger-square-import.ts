// Run with:
//   npx tsx --env-file=.env.development.local scripts/ledger-square-import.ts                (dry run, default)
//   CONFIRM=yes npx tsx --env-file=.env.development.local scripts/ledger-square-import.ts     (actually inserts)
//
// Imports a Square dashboard "Transactions" CSV export as FinRawTransaction
// rows. Uses the "Payment ID" column as externalId for ordinary payments —
// same identity convention the live Square API sync uses (payment.id, see
// src/lib/square.ts:79) — so this lines up with whatever transactionId is
// already stored on EventItemRegistration/EventParticipant/MemberPayment rows
// for Square-paid registrations. Refund rows use "Transaction ID" instead,
// since a refund shares its original charge's Payment ID (would collide on
// the unique externalId constraint) but has its own unique Transaction ID.
//
// No event/member/category attribution is set — left null on purpose, for
// manual tagging afterward, same as the zelle/cash/check import.
import fs from 'fs';
import { PrismaClient, Prisma } from '../src/generated/prisma/client';
import { PrismaNeonHttp } from '@prisma/adapter-neon';

const prisma = new PrismaClient({ adapter: new PrismaNeonHttp(process.env.DATABASE_URL!, { fullResults: true }) });

const CSV_PATH = '/Users/vipinunnikrishnan/Downloads/transactions-2026-01-01-2027-01-01 (1).csv';

function splitCsvLine(line: string): string[] {
  const cells: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') inQuotes = !inQuotes;
    else if (ch === ',' && !inQuotes) { cells.push(cur); cur = ''; }
    else cur += ch;
  }
  cells.push(cur);
  return cells;
}

function parseCsv(content: string): Record<string, string>[] {
  const lines = content.split(/\r?\n/).filter((l) => l.trim().length > 0);
  const headers = splitCsvLine(lines[0]);
  return lines.slice(1).map((line) => {
    const cells = splitCsvLine(line);
    return Object.fromEntries(headers.map((h, i) => [h, (cells[i] ?? '').trim()]));
  });
}

function money(s: string): number {
  const t = s.trim();
  if (!t) return 0;
  const neg = t.startsWith('-');
  const n = parseFloat(t.replace(/-/g, '').replace(/\$/g, '').replace(/,/g, '')) || 0;
  return neg ? -n : n;
}

interface ParsedTxn {
  externalId: string;
  type: 'income' | 'refund';
  grossAmount: number;
  fee: number;
  netAmount: number;
  payerName: string | null;
  description: string;
  date: Date;
}

async function main() {
  const confirm = process.env.CONFIRM === 'yes';
  const url = new URL(process.env.DATABASE_URL!);
  console.log(`Host: ${url.hostname}`);
  console.log(`Mode: ${confirm ? 'LIVE INSERT' : 'DRY RUN (no changes)'}\n`);

  const content = fs.readFileSync(CSV_PATH, 'utf-8');
  const rows = parseCsv(content);

  const parsed: ParsedTxn[] = rows.map((r) => {
    const gross = money(r['Gross Sales']);
    const fee = Math.abs(money(r['Fees']));
    const netTotal = money(r['Net Total']);
    const isRefund = gross < 0;
    return {
      externalId: isRefund ? r['Transaction ID'] : r['Payment ID'],
      type: isRefund ? 'refund' : 'income',
      grossAmount: Math.abs(gross),
      fee,
      netAmount: isRefund ? -Math.abs(netTotal) : Math.abs(netTotal),
      payerName: r['Customer Name']?.trim() || null,
      description: r['Description']?.trim() || 'Square Payment',
      date: new Date(`${r['Date']}T${r['Time'] || '00:00:00'}`),
    };
  });

  const byType = new Map<string, { count: number; sum: number }>();
  for (const t of parsed) {
    const e = byType.get(t.type) ?? { count: 0, sum: 0 };
    e.count++;
    e.sum += t.type === 'refund' ? t.netAmount : t.grossAmount;
    byType.set(t.type, e);
  }
  console.log('To import:');
  for (const [type, { count, sum }] of Array.from(byType)) console.log(`  ${type.padEnd(8)} count=${count.toString().padStart(4)}  sum=${sum.toFixed(2)}`);
  console.log(`  TOTAL: ${parsed.length} rows\n`);

  const uniqueIds = new Set(parsed.map((t) => t.externalId));
  if (uniqueIds.size !== parsed.length) {
    console.warn(`WARNING: ${parsed.length - uniqueIds.size} duplicate externalId(s) within this file — later ones will be skipped as "already exists" on insert.`);
  }

  if (!confirm) {
    console.log('Sample rows:');
    for (const t of parsed.slice(0, 5)) {
      console.log(`  ${t.date.toISOString().slice(0, 16)}  ${t.type.padEnd(7)} $${t.grossAmount.toFixed(2).padStart(8)} fee=$${t.fee.toFixed(2)}  ${t.payerName ?? '(no name)'} | ${t.description}`);
    }
    console.log('\nDry run only — rerun with CONFIRM=yes to actually insert these rows.');
    return;
  }

  let created = 0;
  let skipped = 0;
  for (const t of parsed) {
    if (!t.externalId) { skipped++; continue; }
    const existing = await prisma.finRawTransaction.findUnique({ where: { externalId: t.externalId } });
    if (existing) { skipped++; continue; }
    await prisma.finRawTransaction.create({
      data: {
        provider: 'square',
        externalId: t.externalId,
        type: t.type,
        grossAmount: new Prisma.Decimal(t.grossAmount),
        fee: new Prisma.Decimal(t.fee),
        netAmount: new Prisma.Decimal(t.netAmount),
        payerName: t.payerName,
        description: t.description,
        transactionDate: t.date,
        status: 'Completed',
        metadata: { squareImport: true, sourceFile: CSV_PATH.split('/').pop() } as Prisma.InputJsonValue,
      },
    });
    created++;
  }
  console.log(`\nCreated ${created} FinRawTransaction rows (${skipped} skipped — already existed or no id).`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
