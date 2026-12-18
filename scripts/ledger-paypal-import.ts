// Run with:
//   npx tsx --env-file=.env.development.local scripts/ledger-paypal-import.ts                (dry run, default)
//   CONFIRM=yes npx tsx --env-file=.env.development.local scripts/ledger-paypal-import.ts     (actually inserts)
//
// Imports a PayPal "Activity" CSV export as FinRawTransaction rows.
// "Transaction ID" is used as externalId — same identity convention the live
// PayPal API sync uses (info.transaction_id, see src/lib/paypal.ts:129), so
// this lines up with transactionId already stored on registrations.
//
// "User Initiated Withdrawal" / "Bank Deposit to PP Account" rows are
// excluded — internal transfers between the org's own PayPal and bank
// accounts (the same transfers already excluded from the bank-side import),
// not real income/expense.
//
// type is derived from sign + PayPal's own "Type" column: PayPal's own
// "Payment Refund" label -> refund (sign preserved as-is from the CSV,
// including the one reversed case where a vendor refunded the org rather
// than the org refunding a member); otherwise income if Gross >= 0, expense
// (stored as a positive magnitude, matching every other expense source in
// this ledger) if Gross < 0.
//
// No event/member/category attribution is set — left null on purpose, for
// manual tagging afterward, same as the zelle/cash/check/square imports.
import fs from 'fs';
import { PrismaClient, Prisma } from '../src/generated/prisma/client';
import { PrismaNeonHttp } from '@prisma/adapter-neon';

const prisma = new PrismaClient({ adapter: new PrismaNeonHttp(process.env.DATABASE_URL!, { fullResults: true }) });

const CSV_PATH = '/Users/vipinunnikrishnan/Downloads/paypal dec 16.CSV';
const EXCLUDED_TYPES = new Set(['User Initiated Withdrawal', 'Bank Deposit to PP Account']);

// Parses the whole file as one character stream (not pre-split by line) so a
// quoted field containing a literal newline (e.g. a multi-line address) stays
// part of that field instead of being mistaken for a new row.
function parseCsv(content: string): Record<string, string>[] {
  const text = content.replace(/^﻿/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') { cur += '"'; i++; }
        else inQuotes = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cur);
      cur = '';
    } else if (ch === '\r') {
      // skip, \n handles the row break
    } else if (ch === '\n') {
      row.push(cur);
      cur = '';
      if (row.some((c) => c.trim().length > 0)) rows.push(row);
      row = [];
    } else {
      cur += ch;
    }
  }
  if (cur.length > 0 || row.length > 0) {
    row.push(cur);
    if (row.some((c) => c.trim().length > 0)) rows.push(row);
  }

  const headers = rows[0];
  return rows.slice(1).map((cells) => Object.fromEntries(headers.map((h, i) => [h, (cells[i] ?? '').trim()])));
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
  type: 'income' | 'expense' | 'refund';
  grossAmount: number;
  fee: number;
  netAmount: number;
  payerName: string | null;
  payerEmail: string | null;
  description: string;
  date: Date;
  status: string;
  referenceTxnId: string;
  eventId?: string;
  memberId?: string;
}

// PayPal's Transaction ID is the same value already stored on
// EventItemRegistration/EventParticipant.transactionId and
// MemberPayment.transactionId for anyone who paid through the app (it's the
// live API sync's own externalId convention) — a real FK match, not a guess.
// Registration/participant matches win over a membership payment match since
// they carry an eventId; a membership payment only ever gives memberId.
async function buildAttributionMap(txnIds: string[]): Promise<Map<string, { eventId?: string; memberId?: string }>> {
  const map = new Map<string, { eventId?: string; memberId?: string }>();

  const memberPayments = await prisma.memberPayment.findMany({
    where: { transactionId: { in: txnIds } },
    select: { transactionId: true, memberId: true },
  });
  for (const r of memberPayments) map.set(r.transactionId, { memberId: r.memberId });

  const participants = await prisma.eventParticipant.findMany({
    where: { transactionId: { in: txnIds } },
    select: { transactionId: true, eventId: true, memberId: true },
  });
  for (const r of participants) map.set(r.transactionId, { eventId: r.eventId, memberId: r.memberId ?? undefined });

  const registrations = await prisma.eventItemRegistration.findMany({
    where: { transactionId: { in: txnIds } },
    select: { transactionId: true, eventId: true, memberId: true },
  });
  for (const r of registrations) map.set(r.transactionId, { eventId: r.eventId, memberId: r.memberId ?? undefined });

  return map;
}

async function main() {
  const confirm = process.env.CONFIRM === 'yes';
  const url = new URL(process.env.DATABASE_URL!);
  console.log(`Host: ${url.hostname}`);
  console.log(`Mode: ${confirm ? 'LIVE INSERT' : 'DRY RUN (no changes)'}\n`);

  const content = fs.readFileSync(CSV_PATH, 'utf-8');
  const rows = parseCsv(content);

  const excluded: Record<string, string>[] = [];
  const parsed: ParsedTxn[] = [];

  for (const r of rows) {
    if (EXCLUDED_TYPES.has(r['Type'])) {
      excluded.push(r);
      continue;
    }
    const gross = money(r['Gross']);
    const fee = Math.abs(money(r['Fee']));
    const net = money(r['Net']);
    const isRefund = r['Type'] === 'Payment Refund';

    const type: ParsedTxn['type'] = isRefund ? 'refund' : gross >= 0 ? 'income' : 'expense';
    const [m, d, y] = r['Date'].split('/').map(Number);
    const [hh, mm, ss] = (r['Time'] || '00:00:00').split(':').map(Number);
    const date = new Date(Date.UTC(y, m - 1, d, hh || 0, mm || 0, ss || 0));

    const description = r['Item Title']?.trim() || r['Subject']?.trim() || r['Note']?.trim() || `${r['Type']}: ${r['Name']}`.trim();

    parsed.push({
      externalId: r['Transaction ID'],
      type,
      grossAmount: type === 'expense' ? Math.abs(gross) : gross,
      fee,
      netAmount: type === 'expense' ? Math.abs(net) : net,
      payerName: r['Name']?.trim() || null,
      payerEmail: r['From Email Address']?.trim() || null,
      description,
      date,
      status: r['Status']?.trim() || 'Completed',
      referenceTxnId: r['Reference Txn ID']?.trim() || '',
    });
  }

  const attribution = await buildAttributionMap(parsed.map((t) => t.externalId));
  let attributedCount = 0;
  for (const t of parsed) {
    const a = attribution.get(t.externalId);
    if (a) {
      attributedCount++;
      t.eventId = a.eventId;
      t.memberId = a.memberId;
    }
  }

  const byType = new Map<string, { count: number; sum: number }>();
  for (const t of parsed) {
    const e = byType.get(t.type) ?? { count: 0, sum: 0 };
    e.count++;
    e.sum += t.netAmount;
    byType.set(t.type, e);
  }
  console.log('To import:');
  for (const [type, { count, sum }] of Array.from(byType)) console.log(`  ${type.padEnd(8)} count=${count.toString().padStart(4)}  sum=${sum.toFixed(2)}`);
  console.log(`  TOTAL: ${parsed.length} rows`);
  console.log(`  Auto-attributed via transactionId match: ${attributedCount} / ${parsed.length} (eventId and/or memberId set; rest left null for manual tagging)\n`);
  console.log(`Excluded (internal PayPal<->bank transfers): ${excluded.length} rows`);
  for (const r of excluded) console.log(`  ${r['Date']}  ${r['Type']}  ${r['Gross']}`);

  const flagged = parsed.filter((t) => t.type === 'refund' && t.netAmount > 0);
  if (flagged.length) {
    console.log(`\nFlag for review: ${flagged.length} refund row(s) where money flowed IN (vendor refunded the org, not the org refunding a member):`);
    for (const t of flagged) console.log(`  ${t.date.toISOString().slice(0, 10)}  ${t.payerName}  $${t.netAmount.toFixed(2)}  | ${t.description}`);
  }

  const uniqueIds = new Set(parsed.map((t) => t.externalId));
  if (uniqueIds.size !== parsed.length) {
    console.warn(`\nWARNING: ${parsed.length - uniqueIds.size} duplicate externalId(s) within this file.`);
  }

  if (!confirm) {
    console.log('\nDry run only — rerun with CONFIRM=yes to actually insert these rows.');
    return;
  }

  let created = 0;
  let skipped = 0;
  for (const t of parsed) {
    const existing = await prisma.finRawTransaction.findUnique({ where: { externalId: t.externalId } });
    if (existing) { skipped++; continue; }
    await prisma.finRawTransaction.create({
      data: {
        provider: 'paypal',
        externalId: t.externalId,
        type: t.type,
        grossAmount: new Prisma.Decimal(t.grossAmount),
        fee: new Prisma.Decimal(t.fee),
        netAmount: new Prisma.Decimal(t.netAmount),
        payerName: t.payerName,
        payerEmail: t.payerEmail,
        description: t.description,
        transactionDate: t.date,
        status: t.status,
        eventId: t.eventId,
        memberId: t.memberId,
        metadata: { paypalImport: true, sourceFile: CSV_PATH.split('/').pop(), referenceTxnId: t.referenceTxnId || undefined } as Prisma.InputJsonValue,
      },
    });
    created++;
  }
  console.log(`\nCreated ${created} FinRawTransaction rows (${skipped} skipped — already existed).`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
