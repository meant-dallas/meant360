/**
 * Seeds test registrations on the live "MEANT Math and Science Olympiad
 * 2026" event (1789940598782-b0ff5t7) for manually exercising:
 *  - the new admin Registration Status editor (confirm someone off the
 *    waitlist) — see adminUpdateItemsRegistration in event-items.service.ts
 *  - the new admin Payment Status editor against a General-Attendance-only
 *    registration that shows as "Free" ($0, auto-paid) because no real
 *    Activity was selected — flip it to Unpaid with the fee it should have
 *    charged, so it's collectible at check-in.
 *
 * Idempotent: skips any contact email that already has a registration on
 * this event, so re-running after a partial failure won't duplicate rows.
 *
 * Run: npx tsx scripts/seed-olympiad-test-registrations.ts
 */
import { config } from 'dotenv';
config({ path: '.env.development.local' });
config({ path: '.env.local' });
config({ path: '.env' });

import { PrismaClient } from '../src/generated/prisma/client';
import { PrismaNeonHttp } from '@prisma/adapter-neon';

const prisma = new PrismaClient({ adapter: new PrismaNeonHttp(process.env.DATABASE_URL!, { fullResults: true }) });

const EVENT_ID = '1789940598782-b0ff5t7';
// Matches every other test row already on this event (Test Student
// One..Four) and the GA roster item's customFieldResponses shape.
const GA_ITEM_ID = 'item_1791477546775_hs50';
const GA_ITEM_NAME = 'Student  Participant Name(s)';
const MATH_ITEM_ID = 'item_1791676993220_1zw0';
const MATH_ITEM_NAME = 'Math Olympiad (Grades 1 to 11)';
const MATH_ENTRY_TYPE_KEY = 'entry_1791676932298_4cco';
const MATH_PRICE = 25;

const GA_CUSTOM_FIELDS = {
  field_1791678002467_9olg: 'Plano',
  field_1792966917634_yg00: 'Friends or Family',
  field_1793060252703_itcb: '2145551234',
};
const REG_CUSTOM_FIELDS = { field_1792553187431_c8xm: 'true' };

interface Spec {
  name: string;
  email: string;
  age: string;
  registrationStatus: 'confirmed' | 'waitlist';
  paymentStatus: string;
  paymentMethod: string;
  transactionId: string;
  withActivity: boolean;
}

const SPECS: Spec[] = [
  // GA-only "Free" reproductions — no real Activity selected, so totalPrice
  // stays $0 and the create flow auto-marks them paid. See
  // project_checkin_walkin_and_ga_only_bug memory for the original bug.
  { name: 'Test Student Five', email: 'vipin.angelo+test5@gmail.com', age: '10', registrationStatus: 'confirmed', paymentStatus: 'paid', paymentMethod: 'free', transactionId: '', withActivity: false },
  { name: 'Test Student Six', email: 'vipin.angelo+test6@gmail.com', age: '11', registrationStatus: 'confirmed', paymentStatus: 'paid', paymentMethod: 'free', transactionId: '', withActivity: false },
  // Waitlist test cases — one unpaid (promote + collect payment), one
  // already paid (promote only).
  { name: 'Test Student Seven', email: 'vipin.angelo+test7@gmail.com', age: '12', registrationStatus: 'waitlist', paymentStatus: '', paymentMethod: '', transactionId: '', withActivity: true },
  { name: 'Test Student Eight', email: 'vipin.angelo+test8@gmail.com', age: '13', registrationStatus: 'waitlist', paymentStatus: 'paid', paymentMethod: 'paypal', transactionId: 'TEST-SEED-8', withActivity: true },
];

async function main() {
  const event = await prisma.event.findUnique({ where: { id: EVENT_ID } });
  if (!event) throw new Error(`Event ${EVENT_ID} not found`);
  console.log(`Seeding onto "${event.name}" (${EVENT_ID})`);

  for (const spec of SPECS) {
    const existing = await prisma.eventItemRegistration.findFirst({
      where: { eventId: EVENT_ID, contactEmail: spec.email },
    });
    if (existing) {
      console.log(`SKIP ${spec.name} <${spec.email}> — already has registration ${existing.id}`);
      continue;
    }

    const now = new Date().toISOString();
    const totalPrice = spec.withActivity ? MATH_PRICE : 0;

    const registration = await prisma.eventItemRegistration.create({
      data: {
        eventId: EVENT_ID,
        registrantType: 'Kids Registration',
        attendeeCount: 1,
        contactName: spec.name,
        contactEmail: spec.email,
        contactPhone: '',
        baseRegistrationFee: '0',
        customFieldResponses: REG_CUSTOM_FIELDS,
        totalPrice: String(totalPrice),
        priceBreakdown: spec.withActivity
          ? { total: totalPrice, subtotal: totalPrice, discounts: [], lineItems: [{ label: `${MATH_ITEM_NAME} (Student Participant)`, amount: totalPrice, participants: [spec.name] }] }
          : { total: 0, subtotal: 0, discounts: [], lineItems: [] },
        paymentStatus: spec.paymentStatus,
        paymentMethod: spec.paymentMethod,
        transactionId: spec.transactionId,
        registrationStatus: spec.registrationStatus,
        emailConsent: 'false',
        mediaConsent: 'true',
        createdAt: now,
        updatedAt: now,
      },
    });

    await prisma.eventRegistrationParticipant.create({
      data: {
        registrationId: registration.id,
        name: spec.name,
        age: spec.age,
        isParticipant: true,
      },
    });

    await prisma.eventRegistrationItemSelection.create({
      data: {
        registrationId: registration.id,
        itemId: GA_ITEM_ID,
        itemName: GA_ITEM_NAME,
        quantity: 1,
        priceCharged: '0',
        customFieldResponses: GA_CUSTOM_FIELDS,
        status: 'active',
        entryTypeKey: '',
      },
    });

    if (spec.withActivity) {
      await prisma.eventRegistrationItemSelection.create({
        data: {
          registrationId: registration.id,
          itemId: MATH_ITEM_ID,
          itemName: MATH_ITEM_NAME,
          quantity: 1,
          priceCharged: String(MATH_PRICE),
          customFieldResponses: {},
          status: 'active',
          entryTypeKey: MATH_ENTRY_TYPE_KEY,
          participantNames: [{ name: spec.name, fields: {} }],
        },
      });
    }

    console.log(`CREATED ${spec.name} <${spec.email}> — registration ${registration.id} (${spec.registrationStatus}, ${spec.paymentStatus || 'unpaid'}, $${totalPrice})`);
  }
}

main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
