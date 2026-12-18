// One-off fix: attribute the 23 paypal refund rows left null by the main
// import (ledger-paypal-import.ts never set categoryId, and refund rows
// don't carry an eventId match on EventItemRegistration/EventParticipant/
// MemberPayment.transactionId since those hold the ORIGINAL charge's id,
// not the refund's). Two attribution passes:
//   1. RegistrationLedgerEntry.transactionId (the refund's own id) -> eventId
//   2. Event-name match in the description, for rows that predate the ledger
// Everything matched gets categoryId = Event Refund; the 2 membership refunds
// get Membership Refund; 3 genuinely ambiguous rows are left untouched.
import { PrismaClient } from '../src/generated/prisma/client';
import { PrismaNeonHttp } from '@prisma/adapter-neon';

const prisma = new PrismaClient({ adapter: new PrismaNeonHttp(process.env.DATABASE_URL!, { fullResults: true }) });

const EVENT_REFUND_CATEGORY = 'cmu541am5000104l2tcyrqlva';
const MEMBERSHIP_REFUND_CATEGORY = 'cmu54325q000004la1b7whc2f';

const MEMBERSHIP_DESCRIPTIONS = ['Life Membership', 'MEANT Membership (vsuji@yahoo.com)'];

async function main() {
  const refunds = await prisma.finRawTransaction.findMany({
    where: { provider: 'paypal', type: 'refund' },
    select: { id: true, externalId: true, description: true },
  });

  const refundExternalIds = refunds.map((r) => r.externalId).filter((id): id is string => id !== null);
  const ledgerMatches = await prisma.registrationLedgerEntry.findMany({
    where: { transactionId: { in: refundExternalIds }, type: 'refund' },
    select: { transactionId: true, eventId: true },
  });
  const ledgerEventByTxnId = new Map(ledgerMatches.map((m) => [m.transactionId, m.eventId]));

  const events = await prisma.event.findMany({ select: { id: true, name: true } });

  let viaLedger = 0;
  let viaDescription = 0;
  let viaMembership = 0;
  let skipped = 0;

  for (const r of refunds) {
    const ledgerEventId = ledgerEventByTxnId.get(r.externalId);
    if (ledgerEventId) {
      await prisma.finRawTransaction.update({ where: { id: r.id }, data: { eventId: ledgerEventId, categoryId: EVENT_REFUND_CATEGORY } });
      viaLedger++;
      continue;
    }

    const matchedEvent = events.find((e) => r.description?.startsWith(e.name));
    if (matchedEvent) {
      await prisma.finRawTransaction.update({ where: { id: r.id }, data: { eventId: matchedEvent.id, categoryId: EVENT_REFUND_CATEGORY } });
      viaDescription++;
      console.log(`  description-matched: "${r.description}" -> ${matchedEvent.name}`);
      continue;
    }

    if (MEMBERSHIP_DESCRIPTIONS.some((d) => r.description?.startsWith(d))) {
      await prisma.finRawTransaction.update({ where: { id: r.id }, data: { categoryId: MEMBERSHIP_REFUND_CATEGORY } });
      viaMembership++;
      continue;
    }

    console.log(`  SKIPPED (ambiguous, left untouched): "${r.description}"`);
    skipped++;
  }

  console.log(`\nAttributed via RegistrationLedgerEntry: ${viaLedger}`);
  console.log(`Attributed via event-name match in description: ${viaDescription}`);
  console.log(`Categorized as Membership Refund: ${viaMembership}`);
  console.log(`Skipped (left for manual review): ${skipped}`);
  console.log(`Total: ${viaLedger + viaDescription + viaMembership + skipped} / ${refunds.length}`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
