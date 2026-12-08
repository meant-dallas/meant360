/**
 * Local-only test fixtures for the "Require Pre-Registration" toggle and the
 * GA-only (no real Activity selected) items-registration gap.
 *
 * Creates:
 *  - a new items-model Event with a GA item + one real Activity item,
 *    activitySelectionRequired: true, plus one EventItemRegistration that
 *    selected ONLY the GA item — reproducing the real bug exactly, for
 *    manually exercising the register/checkin flows against it.
 *  - a new legacy Event with requirePreRegistration: true, for manually
 *    exercising the blocked walk-in check-in flow.
 *
 * Idempotent — re-running deletes and recreates both by their fixed names,
 * so it's safe to run again after making further code changes.
 *
 * Run: npx tsx scripts/seed-activity-test-data.ts
 */
import { config } from 'dotenv';
config({ path: '.env.development.local' });
config({ path: '.env.local' });
config({ path: '.env' });

import { PrismaClient } from '../src/generated/prisma/client';
import { PrismaNeonHttp } from '@prisma/adapter-neon';

const prisma = new PrismaClient({ adapter: new PrismaNeonHttp(process.env.DATABASE_URL!, { fullResults: true }) });

const ITEMS_EVENT_NAME = 'TEST — Activity Required';
const LEGACY_EVENT_NAME = 'TEST — Require Pre-Registration';
const GA_ITEM_ID = 'test_ga_item';
const ACTIVITY_ITEM_ID = 'test_activity_item';
const ACTIVITY_ENTRY_TYPE_KEY = 'test_entry_solo';
const SEEDED_EMAIL = 'ga-only-test@example.com';

function daysFromNow(n: number): string {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return d.toISOString().slice(0, 10);
}

async function seedItemsEvent() {
  const existing = await prisma.event.findFirst({ where: { name: ITEMS_EVENT_NAME } });
  if (existing) {
    console.log(`Deleting existing "${ITEMS_EVENT_NAME}" (${existing.id}) to reseed cleanly...`);
    await prisma.eventRegistrationItemSelection.deleteMany({ where: { registration: { eventId: existing.id } } });
    await prisma.eventRegistrationParticipant.deleteMany({ where: { registration: { eventId: existing.id } } });
    await prisma.eventItemRegistration.deleteMany({ where: { eventId: existing.id } });
    await prisma.registrationLedgerEntry.deleteMany({ where: { eventId: existing.id } });
    await prisma.eventAttendance.deleteMany({ where: { eventId: existing.id } });
    await prisma.event.delete({ where: { id: existing.id } });
  }

  const items = {
    registrantTypes: ['individual'],
    allowGuests: true,
    activitySelectionRequired: true,
    items: [
      {
        id: GA_ITEM_ID,
        name: 'General Attendance',
        description: 'Required for everyone attending',
        pricingMode: 'flat',
        memberPrice: 0,
        guestPrice: 0,
        required: true,
        enabled: true,
        customFields: [],
        isGeneralAttendance: true,
        isActivity: false,
        visibleToMembers: true,
        visibleToGuests: true,
      },
      {
        id: ACTIVITY_ITEM_ID,
        name: 'Test Activity',
        description: 'A real Activity a registrant is supposed to pick',
        pricingMode: 'per_unit',
        memberPrice: 10,
        guestPrice: 10,
        required: false,
        enabled: true,
        customFields: [],
        isGeneralAttendance: false,
        isActivity: true,
        visibleToMembers: true,
        visibleToGuests: true,
        entryTypes: [
          {
            key: ACTIVITY_ENTRY_TYPE_KEY,
            label: 'Solo Participant',
            capacity: 100,
            memberPrice: 10,
            guestPrice: 10,
            pricingMode: 'flat',
            maxParticipants: 1,
            minParticipants: 1,
            participantFields: [
              { id: 'test_name_field', type: 'name', label: 'Participant Name', required: true },
            ],
          },
        ],
      },
    ],
  };

  const now = new Date().toISOString();
  const event = await prisma.event.create({
    data: {
      name: ITEMS_EVENT_NAME,
      date: daysFromNow(14),
      description: 'Seeded for testing the GA-only activity-selection bug and its fixes.',
      status: 'Upcoming',
      category: 'Other',
      registrationOpen: 'true',
      showOnPortal: 'true',
      selfServiceEditEnabled: 'true',
      selfServiceCancelEnabled: 'true',
      registrationModel: 'items',
      items: JSON.stringify(items),
      createdAt: now,
      updatedAt: now,
    },
  });
  console.log(`+ Event: ${event.name} (${event.id})`);

  const registration = await prisma.eventItemRegistration.create({
    data: {
      eventId: event.id,
      registrantType: 'Individual Registration',
      attendeeCount: 1,
      contactName: 'GA Only Test',
      contactEmail: SEEDED_EMAIL,
      contactPhone: '',
      totalPrice: '0',
      priceBreakdown: JSON.stringify({ total: 0, subtotal: 0, discounts: [], lineItems: [] }),
      paymentStatus: 'paid',
      paymentMethod: 'free',
      registrationStatus: 'confirmed',
      emailConsent: 'true',
      mediaConsent: '',
      createdAt: now,
      updatedAt: now,
    },
  });
  await prisma.eventRegistrationParticipant.create({
    data: {
      registrationId: registration.id,
      name: 'GA Only Test',
      age: '',
      isParticipant: true,
    },
  });
  await prisma.eventRegistrationItemSelection.create({
    data: {
      registrationId: registration.id,
      itemId: GA_ITEM_ID,
      itemName: 'General Attendance',
      quantity: 1,
      priceCharged: '0',
      status: 'active',
      entryTypeKey: '',
    },
  });
  console.log(`+ GA-only registration for ${SEEDED_EMAIL} (${registration.id}) — no Activity selected`);
  console.log(`  Register page: /events/${event.id}/register`);
  console.log(`  Check-in page: /events/${event.id}/checkin`);
}

async function seedLegacyEvent() {
  const existing = await prisma.event.findFirst({ where: { name: LEGACY_EVENT_NAME } });
  if (existing) {
    console.log(`Deleting existing "${LEGACY_EVENT_NAME}" (${existing.id}) to reseed cleanly...`);
    await prisma.eventParticipant.deleteMany({ where: { eventId: existing.id } });
    await prisma.event.delete({ where: { id: existing.id } });
  }

  const now = new Date().toISOString();
  const event = await prisma.event.create({
    data: {
      name: LEGACY_EVENT_NAME,
      date: daysFromNow(14),
      description: 'Seeded for testing the Require Pre-Registration walk-in toggle.',
      status: 'Upcoming',
      category: 'Other',
      registrationOpen: 'true',
      showOnPortal: 'true',
      requirePreRegistration: 'true',
      registrationModel: 'legacy',
      createdAt: now,
      updatedAt: now,
    },
  });
  console.log(`+ Event: ${event.name} (${event.id})`);
  console.log(`  Check-in page: /events/${event.id}/checkin`);
}

async function main() {
  await seedItemsEvent();
  await seedLegacyEvent();
  console.log('\nDone! Both events were created fresh (any prior run of this script was deleted first).');
}

main()
  .catch((err) => { console.error(err); process.exit(1); })
  .finally(() => prisma.$disconnect());
