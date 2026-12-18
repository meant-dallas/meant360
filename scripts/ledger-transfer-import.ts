// Imports the internal-transfer lines that were deliberately EXCLUDED from
// the main zelle/cash/check and paypal imports (to avoid double-counting
// income/expense) — now brought back as type:'transfer' rows so account
// balances reconcile correctly. type:'transfer' is excluded from every P&L
// total by default (see classifyLineItem in fin-summary.service.ts).
//
// Each real-world transfer is recorded on BOTH sides (standard double-entry)
// using metadata.transferAccount to say which account's balance this row
// belongs to — not just `provider`, since e.g. a PayPal<->bank transfer
// produces two provider:'paypal' rows (one from each CSV) that would mostly
// cancel out if attributed to the same account by provider alone.
//
// Run with:
//   npx tsx --env-file=.env.development.local scripts/ledger-transfer-import.ts              (dry run)
//   CONFIRM=yes npx tsx --env-file=.env.development.local scripts/ledger-transfer-import.ts   (actually inserts)
import fs from 'fs';
import { PrismaClient, Prisma } from '../src/generated/prisma/client';
import { PrismaNeonHttp } from '@prisma/adapter-neon';

const prisma = new PrismaClient({ adapter: new PrismaNeonHttp(process.env.DATABASE_URL!, { fullResults: true }) });
const CONFIRM = process.env.CONFIRM === 'yes';

interface TransferRow {
  provider: string;
  externalId: string;
  amount: number; // signed: positive = money entered this account, negative = money left it
  description: string;
  date: Date;
  transferAccount: 'paypal' | 'checking';
}

function parseCsvWithEmbeddedNewlines(content: string): Record<string, string>[] {
  const text = content.replace(/^﻿/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else inQuotes = false; }
      else cur += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === ',') { row.push(cur); cur = ''; }
    else if (ch === '\r') { /* skip */ }
    else if (ch === '\n') { row.push(cur); cur = ''; if (row.some((c) => c.trim())) rows.push(row); row = []; }
    else cur += ch;
  }
  if (cur.length > 0 || row.length > 0) { row.push(cur); if (row.some((c) => c.trim())) rows.push(row); }
  const headers = rows[0];
  return rows.slice(1).map((cells) => Object.fromEntries(headers.map((h, i) => [h, (cells[i] ?? '').trim()])));
}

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
function parseBankCsv(content: string): Record<string, string>[] {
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

function getRows(): TransferRow[] {
  const rows: TransferRow[] = [];

  // --- PayPal's own CSV: User Initiated Withdrawal / Bank Deposit to PP Account ---
  const paypalContent = fs.readFileSync('/Users/vipinunnikrishnan/Downloads/paypal dec 16.CSV', 'utf-8');
  const paypalRows = parseCsvWithEmbeddedNewlines(paypalContent);
  for (const r of paypalRows) {
    if (r['Type'] !== 'User Initiated Withdrawal' && r['Type'] !== 'Bank Deposit to PP Account') continue;
    const [m, d, y] = r['Date'].split('/').map(Number);
    const [hh, mm, ss] = (r['Time'] || '00:00:00').split(':').map(Number);
    rows.push({
      provider: 'paypal',
      externalId: r['Transaction ID'],
      amount: money(r['Gross']),
      description: r['Type'],
      date: new Date(Date.UTC(y, m - 1, d, hh || 0, mm || 0, ss || 0)),
      transferAccount: 'paypal',
    });
  }

  // --- Bank CSV: Square payout deposits + PayPal transfer lines ---
  const bankContent = fs.readFileSync('/Users/vipinunnikrishnan/Downloads/export_20261216 (1).csv', 'utf-8');
  const bankRows = parseBankCsv(bankContent);
  for (const r of bankRows) {
    const desc = r['Description'];
    const amt = money(r['Amount']);
    const [m, d, y] = r['Date'].split('/').map(Number);
    const date = new Date(Date.UTC(y, m - 1, d));
    if (/External (Deposit|Withdrawal) Square Inc/i.test(desc)) {
      rows.push({ provider: 'square', externalId: `bank-transfer:${r['Date']}:${desc}:${r['Amount']}`, amount: amt, description: desc, date, transferAccount: 'checking' });
    } else if (/External (Deposit|Withdrawal) PAYPAL/i.test(desc)) {
      rows.push({ provider: 'paypal', externalId: `bank-transfer:${r['Date']}:${desc}:${r['Amount']}`, amount: amt, description: desc, date, transferAccount: 'checking' });
    }
  }

  return rows;
}

async function main() {
  const url = new URL(process.env.DATABASE_URL!);
  console.log(`Host: ${url.hostname}`);
  console.log(`Mode: ${CONFIRM ? 'LIVE INSERT' : 'DRY RUN (no changes)'}\n`);

  const rows = getRows();
  const byAccount = new Map<string, { count: number; sum: number }>();
  for (const r of rows) {
    const e = byAccount.get(r.transferAccount) ?? { count: 0, sum: 0 };
    e.count++;
    e.sum += r.amount;
    byAccount.set(r.transferAccount, e);
  }
  console.log('Transfer rows to import:');
  for (const [acct, { count, sum }] of Array.from(byAccount)) console.log(`  ${acct.padEnd(10)} count=${count}  net=${sum.toFixed(2)}`);
  console.log(`  TOTAL: ${rows.length} rows\n`);
  for (const r of rows) console.log(`  [${r.transferAccount}] ${r.date.toISOString().slice(0, 10)} ${r.provider.padEnd(7)} $${r.amount.toFixed(2).padStart(10)}  ${r.description}`);

  if (!CONFIRM) {
    console.log('\nDry run only — rerun with CONFIRM=yes to actually insert these rows.');
    return;
  }

  let created = 0;
  let skipped = 0;
  for (const r of rows) {
    const existing = await prisma.finRawTransaction.findUnique({ where: { externalId: r.externalId } });
    if (existing) { skipped++; continue; }
    await prisma.finRawTransaction.create({
      data: {
        provider: r.provider,
        externalId: r.externalId,
        type: 'transfer',
        grossAmount: new Prisma.Decimal(Math.abs(r.amount)),
        fee: new Prisma.Decimal(0),
        netAmount: new Prisma.Decimal(r.amount),
        description: r.description,
        transactionDate: r.date,
        status: 'Completed',
        metadata: { transferAccount: r.transferAccount, transferImport: true } as Prisma.InputJsonValue,
      },
    });
    created++;
  }
  console.log(`\nCreated ${created} rows (${skipped} already existed).`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
