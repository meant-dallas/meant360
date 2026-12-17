// Applies the stated rule for "Total amount (Banquet Registration +
// Membership if applicable - 2026)" payments:
//   - banquet-only amounts {30,40,60,70,80,90,100} -> Event Income, no split
//   - combo amounts {155,185,195,205,215} -> split into Membership (125 or 75)
//     + Event Income (remainder), family/individual resolved per-amount or,
//     for the $155 tie, by spouse/child records
//   - negative (-60) rows -> Event Refund, no split
import { PrismaClient, Prisma } from '../src/generated/prisma/client';
import { PrismaNeonHttp } from '@prisma/adapter-neon';

const prisma = new PrismaClient({ adapter: new PrismaNeonHttp(process.env.DATABASE_URL!, { fullResults: true }) });

const BANQUET_EVENT_ID = '1773199954136-ebykiwh';
const EVENT_INCOME_CATEGORY = 'cmmwg1cj9000104l40076i0lc';
const MEMBERSHIP_CATEGORY = 'cmmwbq0yd000004l8hfj6ebks';
const EVENT_REFUND_CATEGORY = 'cmu541am5000104l2tcyrqlva';
const BANQUET_ONLY_AMOUNTS = new Set([30, 40, 60, 70, 80, 90, 100]);

// Resolved ahead of time: $155 is ambiguous by amount alone (125+30 or
// 75+80) — both payers have a spouse/child on file, confirming Family.
const FAMILY_MEMBER_ID_FOR_155: Record<string, string> = {
  'Salini Rajam': 'cmmbo5blo01h3155xitykoldi',
  'pazhayaveettil sanalkumar': 'cmmbo4jcn00zu155x7kh32qhy',
};

async function main() {
  const rows = await prisma.finRawTransaction.findMany({
    where: { description: { contains: 'Total amount (Banquet Registration', mode: 'insensitive' } },
    select: { id: true, grossAmount: true, netAmount: true, type: true, payerName: true },
  });

  let splitCount = 0;
  let plainCount = 0;
  let refundCount = 0;

  for (const r of rows) {
    const gross = Number(r.grossAmount);
    const net = Number(r.netAmount);

    if (gross < 0) {
      await prisma.finRawTransaction.update({ where: { id: r.id }, data: { eventId: BANQUET_EVENT_ID, categoryId: EVENT_REFUND_CATEGORY } });
      refundCount++;
      continue;
    }

    if (BANQUET_ONLY_AMOUNTS.has(gross)) {
      await prisma.finRawTransaction.update({ where: { id: r.id }, data: { eventId: BANQUET_EVENT_ID, categoryId: EVENT_INCOME_CATEGORY } });
      plainCount++;
      continue;
    }

    const familyRemainder = gross - 125;
    const individualRemainder = gross - 75;
    const familyWorks = BANQUET_ONLY_AMOUNTS.has(familyRemainder);
    const individualWorks = BANQUET_ONLY_AMOUNTS.has(individualRemainder);

    let membershipFee: number;
    let remainder: number;
    let memberId: string | undefined;

    if (gross === 155) {
      membershipFee = 125;
      remainder = 30;
      memberId = FAMILY_MEMBER_ID_FOR_155[r.payerName ?? ''];
    } else if (familyWorks) {
      membershipFee = 125;
      remainder = familyRemainder;
    } else if (individualWorks) {
      membershipFee = 75;
      remainder = individualRemainder;
    } else {
      console.log(`SKIPPED (no clean split): ${r.payerName} | $${gross}`);
      continue;
    }

    // Splits must sum to netAmount, not grossAmount — apportion any fee
    // proportionally onto the larger (Event Income) share, matching the
    // convention used elsewhere (membership payments are typically fee-free
    // Friends & Family style transfers, event income absorbs the fee).
    const fee = gross - net;
    await prisma.finTransactionSplit.deleteMany({ where: { transactionId: r.id } });
    await prisma.finTransactionSplit.create({ data: { transactionId: r.id, categoryId: MEMBERSHIP_CATEGORY, amount: new Prisma.Decimal(membershipFee), eventId: null, memberId: memberId ?? null, notes: 'Membership portion of combined Banquet+Membership payment' } });
    await prisma.finTransactionSplit.create({ data: { transactionId: r.id, categoryId: EVENT_INCOME_CATEGORY, amount: new Prisma.Decimal(remainder - fee), eventId: BANQUET_EVENT_ID, memberId: memberId ?? null, notes: 'Banquet portion of combined Banquet+Membership payment' } });
    await prisma.finRawTransaction.update({ where: { id: r.id }, data: { eventId: null, categoryId: null, memberId: memberId ?? null } });
    console.log(`SPLIT: ${r.payerName} | $${gross} -> Membership $${membershipFee} + Event Income $${(remainder - fee).toFixed(2)}`);
    splitCount++;
  }

  console.log(`\nDone. Split: ${splitCount}, plain Event Income: ${plainCount}, Event Refund: ${refundCount}, total: ${rows.length}`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
