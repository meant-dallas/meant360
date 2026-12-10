import { prisma } from '@/lib/db';
import { Prisma } from '@/generated/prisma/client';
import * as Sentry from '@sentry/nextjs';
import { parseAmount } from '@/lib/utils';
import { isMemberActive } from '@/lib/member-status';
import { logActivity } from '@/lib/audit-log';
import { parseItemCatalog, parseFormConfig, parseParticipantFields, resolveRegistrationFeatures, registrantTypeLabel, getItemsTerminology, isAllowedGuestEmail, isRegistrationFullyCheckedIn } from '@/lib/event-config';
import { calculateItemsPrice, itemLabelWithQuantity, collectGeneralAttendanceWaivedNames, countUnwaivedRosterNames, type ItemPriceInput } from '@/lib/pricing';
import { buildItemsRegistrationEmail, buildItemsRegistrationAdminAlertEmail, buildItemsCheckinFieldsEmail, type ItemsEmailLineItem, type ItemsEmailPriceBreakdown } from '@/lib/items-registration-emails';
import { formatCustomMessage } from '@/lib/email-templates';
import { describeRefundOutcome } from '@/lib/refund-outcome';
import { getAppUrl } from '@/lib/app-url';
import type { ItemConfig, EntryTypeConfig, RefundOutcome } from '@/types';
import { eventRepository, eventItemRegistrationRepository, eventRegistrationParticipantRepository, eventRegistrationItemSelectionRepository, registrationLedgerRepository, settingRepository, memberSpouseRepository, memberChildRepository } from '@/repositories';
import { resolveIdentity, resolveHouseholdEmails } from '@/lib/identity';
import { NotFoundError } from './crud.service';
import { recordAttendance } from './engagement.service';
import { refundRegistrationPayment } from './refunds.service';
import { resolveCategoryBranding, buildUpcomingEventsList, getCategoryEmail, renewMembershipOnly } from './events.service';
import { sendEmail } from './email.service';
import { getPublicSponsors } from './sponsors.service';

export class ItemSoldOutError extends Error {
  constructor(itemName: string) {
    super(`"${itemName}" just sold out — please remove it or pick something else.`);
    this.name = 'ItemSoldOutError';
  }
}

// Distinct from ItemSoldOutError — this fires when the EVENT's combined
// cap across every Activity item's entries is exhausted, not any single
// item/entry type's own capacity, so it needs its own, less item-specific
// message.
export class EventSlotsFullError extends Error {
  constructor() {
    super('This event has reached its maximum number of activity slots — please remove an entry or pick something else.');
    this.name = 'EventSlotsFullError';
  }
}

export class GuestsNotAllowedError extends Error {
  constructor() {
    super('This event is open to verified members only.');
    this.name = 'GuestsNotAllowedError';
  }
}

// Fires when the event's catalog has at least one enabled Activity item but
// the submitted selections contain none — General Attendance is auto-included
// whenever it's enabled (see applyGeneralAttendanceWaiver/selections above),
// so without this check a registrant (or a direct API call bypassing the
// client's own guard) could "complete" registration having picked no actual
// Activity at all.
export class ActivitySelectionRequiredError extends Error {
  constructor(message = 'Please select at least one activity before submitting.') {
    super(message);
    this.name = 'ActivitySelectionRequiredError';
  }
}

// Distinct from GuestsNotAllowedError — a matched member whose status isn't
// 'Active' is never treated as a guest (see isMemberActive), so this fires
// instead whenever a client-supplied membershipRenewal block is missing or
// doesn't actually clear the member's expired status.
export class MembershipRenewalRequiredError extends Error {
  constructor() {
    super('Your membership has expired — please renew to continue.');
    this.name = 'MembershipRenewalRequiredError';
  }
}

// Fires when an existing registration still owes a balance (paymentStatus
// isn't 'paid' and totalPrice > 0) and the check-in call didn't include a
// payment to cover it — mirrors MembershipRenewalRequiredError's "block
// until the client supplies what's owed" shape, one check-in step later.
export class PaymentRequiredError extends Error {
  constructor() {
    super('Payment is required to complete check-in.');
    this.name = 'PaymentRequiredError';
  }
}

export class GuestEmailDomainNotAllowedError extends Error {
  constructor(allowedDomains: string[]) {
    super(`This event only accepts guest registrations from ${allowedDomains.join(', ')} email addresses.`);
    this.name = 'GuestEmailDomainNotAllowedError';
  }
}

export class SelfServiceEditDisabledError extends Error {
  constructor() {
    super('Self-service editing is not enabled for this event.');
    this.name = 'SelfServiceEditDisabledError';
  }
}

export class SelfServiceCancelDisabledError extends Error {
  constructor() {
    super('Self-service cancellation is not enabled for this event.');
    this.name = 'SelfServiceCancelDisabledError';
  }
}

// Mirrors the portal/register UI's "lock out edit/cancel once everyone's
// checked in" rule (see isRegistrationFullyCheckedIn) — enforced here too so
// a stale/bookmarked edit or cancel link can't bypass what the button
// visibility alone was only pretending to guarantee. Never thrown for
// isAdminOrCommittee callers; staff can always correct a registration.
export class AlreadyCheckedInError extends Error {
  constructor() {
    super('This registration is fully checked in and can no longer be edited or cancelled. Please contact the committee.');
    this.name = 'AlreadyCheckedInError';
  }
}

export class CheckoutNotEnabledError extends Error {
  constructor() {
    super('Checkout is not enabled for this event.');
    this.name = 'CheckoutNotEnabledError';
  }
}

export class RegistrationCancelledError extends Error {
  constructor() {
    super('This registration has been cancelled.');
    this.name = 'RegistrationCancelledError';
  }
}

// Fires when createWalkInRegistration is called for an event whose catalog
// has allowWalkInCheckin explicitly set to false — door staff may not
// improvise a brand-new registration for someone with no prior sign-up.
// Only guards creating a NEW registration; it does not affect adding a
// walk-in attendee to an already-found one (addWalkInAttendee).
export class WalkInNotAllowedError extends Error {
  constructor() {
    super('Walk-in check-in is not allowed for this event. Please register ahead of time.');
    this.name = 'WalkInNotAllowedError';
  }
}

export async function requireItemsEvent(eventId: string) {
  const event = await eventRepository.findById(eventId);
  if (!event || event.registrationModel !== 'items' || event.deletedAt) throw new NotFoundError('Event');
  return event;
}

/**
 * A matched member (by email/memberId) must be currently active to proceed —
 * expired members are never treated as guests (see isMemberActive), so this
 * either applies a bundled renewal payment (flipping their status) or blocks
 * with MembershipRenewalRequiredError. Shared by create/update/check-in/
 * walk-in so the gate behaves identically everywhere a member is resolved,
 * instead of re-implementing the same re-check at each call site.
 */
async function ensureMemberActiveOrRenew(
  member: { id: string; status: string } | null,
  renewal: MembershipRenewalInput | undefined,
  payer: { name: string; email: string },
  eventName: string,
) {
  if (!member || isMemberActive(member.status)) return;
  if (!renewal) throw new MembershipRenewalRequiredError();
  await renewMembershipOnly({
    memberId: member.id,
    membershipType: renewal.membershipType,
    amount: renewal.amount,
    payerName: payer.name,
    payerEmail: payer.email,
    paymentMethod: renewal.paymentMethod,
    transactionId: renewal.transactionId,
    eventName,
  });
}

// ========================================
// Public catalog (registration/home pages)
// ========================================

export async function getItemsEventPublicDetail(eventId: string) {
  const event = await requireItemsEvent(eventId);
  const catalog = parseItemCatalog(event.items);
  const formConfig = parseFormConfig(event.formConfig);
  // Full field list (including non-portal-visible ones) — shared by both
  // the portal (self-service, must filter to visibleOnPortal before
  // rendering) and the check-in page (staff, sees every field regardless
  // of portal visibility). Filtering is a client-side rendering decision,
  // not a data-layer one, same as every other config this function returns.
  const participantFields = parseParticipantFields(event.participantFields);
  const registrationFeatures = resolveRegistrationFeatures(event);

  const items = await Promise.all(
    catalog.items.map(async (item) => {
      // capacity === 0 means "no capacity available" (sold out), distinct
      // from undefined/blank which means unlimited — so this must check
      // `!= null`, not truthiness, or a 0 gets treated as unlimited too.
      let remainingCapacity: number | null = null;
      if (item.capacity != null) {
        const active = await eventRegistrationItemSelectionRepository.findActiveByItemId(item.id);
        const used = active.reduce((sum, s) => sum + (parseInt(s.quantity || '0', 10) || 0), 0);
        remainingCapacity = Math.max(0, item.capacity - used);
      }
      let entryTypes: (EntryTypeConfig & { remainingCapacity: number | null })[] | undefined;
      if (item.isActivity && item.entryTypes) {
        entryTypes = await Promise.all(item.entryTypes.map(async (et) => {
          if (et.capacity == null) return { ...et, remainingCapacity: null };
          // Capacity is per-entry (a slot/room/group), not per-participant —
          // a 2-person Group entry still only uses one of that entry type's slots.
          const used = await eventRegistrationItemSelectionRepository.countActiveByItemAndEntryType(item.id, et.key);
          return { ...et, remainingCapacity: Math.max(0, et.capacity - used) };
        }));
      }
      return { ...item, remainingCapacity, entryTypes };
    }),
  );

  // Same category → logo/bgColor resolution legacy's getPublicDetail uses,
  // so the shared PublicLayout header renders identically for both models.
  const [settings, allEvents] = await Promise.all([settingRepository.getAll(), eventRepository.findAll()]);
  const { categoryLogoUrl, categoryBgColor } = resolveCategoryBranding(event.category, settings);
  const upcomingEvents = buildUpcomingEventsList(allEvents, eventId, settings);

  // Event-wide cap across every Activity item's entries combined — separate
  // from (and enforced alongside) each entry type's own capacity.
  let remainingTotalActivitySlots: number | null = null;
  if (catalog.maxTotalActivitySlots) {
    const usedTotalSlots = await eventRegistrationItemSelectionRepository.countActiveActivitySlotsForEvent(eventId);
    remainingTotalActivitySlots = Math.max(0, catalog.maxTotalActivitySlots - usedTotalSlots);
  }

  return {
    event: {
      id: event.id,
      name: event.name,
      date: event.date,
      description: event.description,
      category: event.category,
      categoryLogoUrl,
      categoryBgColor,
      registrationOpen: event.registrationOpen === 'true',
      showOnPortal: event.showOnPortal !== 'false',
      venue: catalog.venue,
      eventTime: catalog.eventTime,
      highlightTags: catalog.highlightTags,
      participantFields,
      ...registrationFeatures,
    },
    registrantTypes: catalog.registrantTypes,
    registrantTypeLabel: registrantTypeLabel(catalog.registrantTypes),
    maxAttendeesPerRegistration: catalog.maxAttendeesPerRegistration ?? null,
    allowGuests: catalog.allowGuests,
    activitySelectionRequired: !!catalog.activitySelectionRequired,
    discountRules: {
      siblingDiscount: catalog.siblingDiscount,
      multiEventDiscount: catalog.multiEventDiscount,
      earlyBirdDiscount: catalog.earlyBirdDiscount,
    },
    additionalInfoHeading: catalog.additionalInfoHeading || 'Additional Information',
    additionalInfoSubheading: catalog.additionalInfoSubheading || '',
    terminology: getItemsTerminology(catalog),
    formConfig,
    items,
    upcomingEvents,
    remainingTotalActivitySlots,
    maxTotalActivitySlots: catalog.maxTotalActivitySlots ?? null,
  };
}

/**
 * Event-home stats for an items-model event, shaped to match legacy's
 * getPublicDetail() so both models can render through the same
 * EventHomeClient template. Items-model events don't have per-activity
 * slots, so that field is zeroed out — but the overall registration cap
 * (Event.capacity, set on the items-config page) is real and already
 * enforced at registration time (see the waitlist check in
 * createItemsRegistration), so it's computed here the same way, not
 * hardcoded, so the home page actually shows it.
 */
export async function getItemsEventHomeDetail(eventId: string) {
  const event = await requireItemsEvent(eventId);
  const registrationFeatures = resolveRegistrationFeatures(event);
  const catalog = parseItemCatalog(event.items);
  const terminology = getItemsTerminology(catalog);

  const [registrations, allEvents, settings] = await Promise.all([
    getItemsRegistrationsForEvent(eventId),
    eventRepository.findAll(),
    settingRepository.getAll(),
  ]);

  const { categoryLogoUrl, categoryBgColor } = resolveCategoryBranding(event.category, settings);
  const upcomingEvents = buildUpcomingEventsList(allEvents, eventId, settings);

  const active = registrations.filter((r) => r.registrationStatus !== 'cancelled');
  const confirmed = active.filter((r) => r.registrationStatus !== 'waitlist');
  const waitlist = active.filter((r) => r.registrationStatus === 'waitlist');

  // Same counting rule as createItemsRegistration's waitlist check: family
  // events count registration rows, individual (adult/kids) events count
  // headcount — otherwise a 6-person "individual" registration would only
  // ever occupy a single slot against the cap.
  const capacity = event.capacity ? parseInt(event.capacity, 10) : 0;
  const isFamilyEvent = catalog.registrantTypes.includes('family');
  const capacityUsed = isFamilyEvent
    ? active.length
    : active.reduce((sum, r) => sum + (parseInt(r.attendeeCount || '1', 10) || 0), 0);
  const spotsRemaining = capacity > 0 ? Math.max(0, capacity - capacityUsed) : -1;

  const memberRegAttendees = confirmed.filter((r) => r.memberId).length;
  const guestRegAttendees = confirmed.length - memberRegAttendees;

  const checkedInRegs = confirmed.filter((r) => r.participants.some((p) => p.checkedInAt));
  const memberCheckinAttendees = checkedInRegs.filter((r) => r.memberId).length;
  const guestCheckinAttendees = checkedInRegs.length - memberCheckinAttendees;

  return {
    id: event.id,
    name: event.name,
    date: event.date,
    description: event.description,
    status: event.status,
    category: event.category || '',
    categoryLogoUrl,
    categoryBgColor,
    pricingRules: '',
    formConfig: '',
    activities: '',
    activityPricingMode: '',
    guestPolicy: '',
    registrationOpen: event.registrationOpen === 'true' ? 'true' : '',
    venue: catalog.venue,
    eventTime: catalog.eventTime,
    highlightTags: catalog.highlightTags,
    capacity,
    capacityMode: 'per_registration',
    spotsRemaining,
    waitlistCount: waitlist.length,
    totalRegistrations: confirmed.length,
    totalCheckins: memberCheckinAttendees + guestCheckinAttendees,
    totalWalkins: 0,
    memberCheckinAttendees,
    guestCheckinAttendees,
    memberRegAttendees,
    guestRegAttendees,
    totalUniqueAttendees: confirmed.length,
    totalUniqueGuests: guestRegAttendees,
    upcomingEvents,
    activityMaxSlots: undefined,
    totalActivitySlots: 0,
    selfServiceEditEnabled: registrationFeatures.selfServiceEditEnabled,
    selfServiceCancelEnabled: registrationFeatures.selfServiceCancelEnabled,
    cancelRefundEnabled: registrationFeatures.cancelRefundEnabled,
    terminology,
  };
}

// ========================================
// Identity — OTP-verified member/guest lookup (registration + check-in)
// ========================================

export interface ItemsRegistrantExistingRegistration {
  [field: string]: unknown;
  participants: Record<string, string>[];
  itemSelections: Record<string, string>[];
}

export interface ItemsRegistrantLookup {
  isMember: boolean;
  memberId?: string;
  memberName?: string;
  allowGuests: boolean;
  existingRegistration: ItemsRegistrantExistingRegistration | null;
  /** Spouse + children on file, for the "Use Family from Profile" button — only populated when isMember. */
  familyMembers: { name: string; age: string }[];
  /**
   * A matched member whose Member.status isn't 'Active' — they're a member,
   * never a guest (see isMemberActive), but must renew before registering,
   * editing, or checking in. Always false when isMember is false.
   */
  requiresRenewal: boolean;
  /**
   * The member's current price tier (Family/Individual/Student — Member.membershipLevel,
   * NOT Member.membershipType, which only ever holds 'Yearly'/'Life Member') —
   * used to pre-select the matching Settings membership-type entry on the
   * renewal step.
   */
  currentMembershipLevel?: string;
}

export async function lookupItemsRegistrant(
  eventId: string,
  email: string,
): Promise<ItemsRegistrantLookup> {
  const event = await requireItemsEvent(eventId);
  const catalog = parseItemCatalog(event.items);
  const emailLower = email.toLowerCase().trim();

  const identity = await resolveIdentity(emailLower);
  const isMember = identity.kind !== 'guest' && !!identity.memberId;

  const [spouses, children] = isMember && identity.memberId
    ? await Promise.all([memberSpouseRepository.findByMemberId(identity.memberId), memberChildRepository.findByMemberId(identity.memberId)])
    : [[] as Awaited<ReturnType<typeof memberSpouseRepository.findByMemberId>>, [] as Awaited<ReturnType<typeof memberChildRepository.findByMemberId>>];

  // Always widen to the whole household's known emails — one spouse may
  // register everyone under her email while the other later edits or checks
  // in under his own; both registration and check-in must find the same
  // shared registration regardless of which flow or which spouse's email.
  const contactEmails = isMember && identity.memberId
    ? await resolveHouseholdEmails(identity.memberId)
    : [emailLower];
  if (!contactEmails.includes(emailLower)) contactEmails.push(emailLower);

  const existing = await prisma.eventItemRegistration.findFirst({
    where: { eventId, contactEmail: { in: contactEmails }, registrationStatus: { not: 'cancelled' } },
    orderBy: { createdAt: 'desc' },
  });

  let existingRegistration: ItemsRegistrantLookup['existingRegistration'] = null;
  if (existing) {
    const [record, participants, itemSelections] = await Promise.all([
      eventItemRegistrationRepository.findById(existing.id),
      eventRegistrationParticipantRepository.findByRegistrationId(existing.id),
      eventRegistrationItemSelectionRepository.findByRegistrationId(existing.id),
    ]);
    existingRegistration = { ...(record as Record<string, unknown>), participants, itemSelections };
  }

  const familyMembers: { name: string; age: string }[] = [];
  if (isMember) {
    // When the signed-in email matched a spouse row rather than the primary
    // Member row, the primary member is itself the "other" household adult
    // to offer — the loop below only ever walks MemberSpouse rows, so
    // without this the primary member's own name would never appear as a
    // pullable family member from the spouse's side of the login.
    if (identity.primaryMemberName && identity.primaryMemberName !== identity.memberName) {
      familyMembers.push({ name: identity.primaryMemberName, age: '' });
    }
    for (const sp of spouses) {
      // Skip the spouse if they're the one signing in — don't offer someone
      // their own name as a "family member" to pull in.
      if ((sp.email || '').toLowerCase().trim() === emailLower) continue;
      const name = `${sp.firstName || ''} ${sp.lastName || ''}`.trim();
      if (name) familyMembers.push({ name, age: '' });
    }
    for (const child of children) {
      if (child.name) familyMembers.push({ name: child.name, age: child.age || '' });
    }
  }

  return {
    isMember,
    memberId: identity.memberId || undefined,
    memberName: identity.memberName,
    allowGuests: catalog.allowGuests,
    existingRegistration,
    familyMembers,
    requiresRenewal: isMember && !isMemberActive(identity.membershipStatus),
    currentMembershipLevel: identity.currentMembershipLevel,
  };
}

/**
 * Whether an email belongs to a member or a member's spouse — used by
 * sendItemsOtpCode (src/lib/items-otp.ts) to decide whether the
 * guest-only allowGuests/email-domain gate applies at all; members are
 * never subject to it.
 */
export async function checkMemberOrSpouseIdentity(email: string): Promise<{ isMemberOrSpouse: boolean }> {
  const identity = await resolveIdentity(email);
  return { isMemberOrSpouse: identity.kind !== 'guest' };
}

// ========================================
// Checkout
// ========================================

// A named performer/attendee on one Activity entry — `fields` holds answers
// to that entry type's configured participantFields, keyed by field id.
interface EntryParticipantInput {
  name: string;
  fields?: Record<string, string>;
}

export interface ItemSelectionInput {
  itemId: string;
  quantity: number;
  customFieldResponses?: Record<string, unknown>;
  // Only meaningful for isActivity items — which EntryTypeConfig this row
  // represents, and the named participants on this specific entry.
  entryTypeKey?: string;
  participants?: EntryParticipantInput[];
}

interface ResolvedSelection {
  item: ItemConfig;
  quantity: number;
  price: number;
  displayName: string;
  customFieldResponses?: Record<string, unknown>;
  entryTypeKey?: string;
  participants?: EntryParticipantInput[];
}

// A renewal payment bundled into the same submission as a create/update/
// check-in call for an expired member (see MembershipRenewalRequiredError).
// amount/paymentMethod/transactionId describe the renewal's OWN capture —
// kept separate from the registration's own paymentMethod/transactionId
// fields so each can be logged as its own FinRawTransaction row.
export interface MembershipRenewalInput {
  membershipType: string;
  amount: string;
  paymentMethod: string;
  transactionId: string;
}

// Covers the registration's own outstanding balance at check-in — distinct
// from MembershipRenewalInput, which covers an expired member's renewal fee.
export interface CheckinPaymentInput {
  paymentStatus: string;
  paymentMethod: string;
  transactionId: string;
}

interface CreateItemsRegistrationInput {
  memberId?: string;
  guestId?: string;
  registrantType?: string;
  attendeeCount: number;
  contactName: string;
  contactEmail: string;
  contactPhone?: string;
  customFieldResponses?: Record<string, unknown>;
  participants: { name: string; age?: string; isParticipant?: boolean }[];
  itemSelections: ItemSelectionInput[];
  paymentStatus?: string;
  paymentMethod?: string;
  transactionId?: string;
  emailConsent?: string;
  mediaConsent?: string;
  membershipRenewal?: MembershipRenewalInput;
  // Set only when an admin is manually recording a registration to
  // reconcile a payment that was captured but never made it into this
  // table (e.g. the create request dropped after a successful PayPal/Square
  // charge) — see /api/events/[eventId]/unmatched-payments. Attributes the
  // audit-log entry to the admin instead of the registrant, and makes the
  // reconciliation reason explicit in the description, so it's never
  // confused with the registrant's own self-service submission.
  manualEntry?: { recordedByEmail: string; reason?: string };
  // Set only by createWalkInRegistration, which always selects just General
  // Attendance regardless of what Activities the event has — a front-desk
  // walk-in is a deliberate staff choice, not a registrant skipping a real
  // Activity, so it must not trip assertActivitySelected. Never settable via
  // the public API (absent from itemsRegistrationCreateSchema).
  skipActivityRequirement?: boolean;
}

function resolveEntryType(item: ItemConfig, entryTypeKey?: string): EntryTypeConfig | undefined {
  return item.entryTypes?.find((et) => et.key === entryTypeKey);
}

/**
 * Names out of a stored EventRegistrationItemSelection.participantNames
 * value — the repository layer hands this back as a JSON string (array of
 * `{name, fields}`), not the parsed object, since it's outside
 * JSON_FIELDS in event-registration-item-selection.repository.ts.
 */
function parseSelectionParticipantNames(json: string | undefined): string[] {
  if (!json) return [];
  try {
    const parsed = JSON.parse(json);
    if (!Array.isArray(parsed)) return [];
    return parsed.map((p: { name?: string }) => p.name || '').filter(Boolean);
  } catch {
    return [];
  }
}

/**
 * Notify the event category's contact (same recipient resolution the legacy
 * model's "new registration" alert already uses) that a registration was
 * created/updated/cancelled — separate from the registrant's own
 * confirmation email above and from notifyTreasurer (refunds.service.ts),
 * which only fires on refund trouble. Never throws — a notification failure
 * must not block the action that triggered it.
 */
async function sendAdminAlert(opts: {
  action: 'created' | 'updated' | 'cancelled' | 'item_cancelled';
  eventCategory: string;
  eventName: string;
  eventDate: string;
  contactName: string;
  contactEmail: string;
  contactPhone?: string;
  registrationStatus: string;
  attendeeCount: number;
  items: ItemsEmailLineItem[];
  totalPrice: number;
  paymentStatus: string;
  paymentMethod?: string;
  refundMessage?: { message: string; tone: 'success' | 'warning' | 'error' };
  registrationId: string;
}): Promise<void> {
  try {
    const catEmail = await getCategoryEmail(opts.eventCategory);
    if (!catEmail) return;
    const subjectVerb = { created: 'New Registration', updated: 'Registration Updated', cancelled: 'Registration Cancelled', item_cancelled: 'Item Cancelled' }[opts.action];
    const emailHtml = buildItemsRegistrationAdminAlertEmail(opts);
    await sendEmail([catEmail], `${subjectVerb}: ${opts.contactName} for ${opts.eventName}`, emailHtml, 'system');
  } catch (err) {
    Sentry.captureException(err, { extra: { context: 'Items registration admin alert email failed', registrationId: opts.registrationId, action: opts.action, eventCategory: opts.eventCategory } });
  }
}

function computeSelectionPrice(item: ItemConfig, quantity: number, isMember: boolean, entryType?: EntryTypeConfig): number {
  if (item.isActivity) {
    if (!entryType) return 0;
    const unitPrice = isMember ? entryType.memberPrice : entryType.guestPrice;
    return entryType.pricingMode === 'flat' ? unitPrice : unitPrice * quantity;
  }
  const unitPrice = isMember ? item.memberPrice : item.guestPrice;
  return item.pricingMode === 'flat' ? unitPrice : unitPrice * quantity;
}

/**
 * Resolve a client's raw itemSelections into priced, item-attached rows.
 * Non-activity items are deduped to one selection per itemId (defensive —
 * mirrors the old Map-based behavior). Activity items are NOT deduped: the
 * whole point of isActivity is that the same item can appear multiple times
 * in one cart, once per entry, each with its own entryTypeKey/participants.
 * Unknown/disabled items and activity selections with an unresolvable entry
 * type are silently dropped, same defensive posture as an unknown itemId.
 *
 * `rosterParticipants` is the registration's General Attendance roster —
 * an Activity entry's named participant is only honored here if their
 * (trimmed, case-insensitive) name matches a roster entry flagged
 * isParticipant. This is what makes the registration UI's "no free text,
 * pick from the flagged roster" picker an actual guarantee rather than a
 * client-side nicety: a direct API call naming someone who was never
 * declared (or never flagged) on the roster is silently dropped, same as
 * an unknown itemId — which in turn keeps applyGeneralAttendanceWaiver
 * below from ever waiving General Attendance for a name nobody declared.
 */
function resolveSelections(
  selections: ItemSelectionInput[],
  itemsById: Map<string, ItemConfig>,
  isMember: boolean,
  rosterParticipants: { name: string; isParticipant?: boolean }[],
): ResolvedSelection[] {
  const eligibleParticipantNames = new Set(
    rosterParticipants.filter((p) => p.isParticipant && p.name?.trim()).map((p) => p.name.trim().toLowerCase()),
  );
  const resolved: ResolvedSelection[] = [];
  const seenStandardItemIds = new Set<string>();
  for (const sel of selections) {
    const item = itemsById.get(sel.itemId);
    if (!item || !item.enabled) continue;
    // Re-validate member/guest visibility server-side — the register UI
    // already hides an item from the identity it's not configured for, but
    // a selection for it must still be silently dropped here (same as a
    // disabled item above) in case a client sends it directly.
    if (isMember ? item.visibleToMembers === false : item.visibleToGuests === false) continue;

    if (item.isActivity) {
      const entryType = resolveEntryType(item, sel.entryTypeKey);
      if (!entryType) continue;
      const participants = (sel.participants || [])
        .filter((p) => p.name?.trim() && eligibleParticipantNames.has(p.name.trim().toLowerCase()));
      const quantity = Math.max(1, participants.length || 1);
      const price = computeSelectionPrice(item, quantity, isMember, entryType);
      resolved.push({
        item,
        quantity,
        price,
        displayName: `${item.name} (${entryType.label})`,
        customFieldResponses: sel.customFieldResponses,
        entryTypeKey: entryType.key,
        participants,
      });
      continue;
    }

    if (seenStandardItemIds.has(item.id)) continue;
    seenStandardItemIds.add(item.id);
    const quantity = item.pricingMode === 'flat' ? 1 : Math.max(1, sel.quantity || 1);
    const price = computeSelectionPrice(item, quantity, isMember);
    resolved.push({ item, quantity, price, displayName: item.name, customFieldResponses: sel.customFieldResponses });
  }
  return resolved;
}

/**
 * Reduce the General Attendance selection's PRICE (never its quantity — see
 * below) by however many distinct roster names ended up named on an Activity
 * entry whose item is marked waivesGeneralAttendance — e.g. a $20
 * "Participant" entry that already covers the $10 General Attendance fee for
 * whoever is on it, so they pay $20 total, not $30. Quantity is left
 * untouched because it drives capacity/headcount checks, which must still
 * count every attendee regardless of who's waived; only the charge changes.
 * A flat-priced (non per_participant) General Attendance item has no
 * per-head charge to reduce, so this is a no-op for it.
 */
function applyGeneralAttendanceWaiver(
  resolvedSelections: ResolvedSelection[],
  rosterParticipants: { name: string; age?: string; isParticipant?: boolean }[],
  isMember: boolean,
): ResolvedSelection[] {
  const gaIndex = resolvedSelections.findIndex((s) => s.item.isGeneralAttendance);
  if (gaIndex === -1) return resolvedSelections;
  const gaSelection = resolvedSelections[gaIndex];
  if (gaSelection.item.pricingMode !== 'per_participant') return resolvedSelections;

  const waivedNames = collectGeneralAttendanceWaivedNames(resolvedSelections.map((sel) => ({
    isActivity: sel.item.isActivity,
    waivesGeneralAttendance: sel.item.waivesGeneralAttendance,
    participantNames: (sel.participants || []).map((p) => p.name || ''),
  })));
  if (waivedNames.size === 0 && gaSelection.item.chargeAboveAge === undefined) return resolvedSelections;

  const chargeableCount = countUnwaivedRosterNames(rosterParticipants, waivedNames, gaSelection.item.chargeAboveAge);

  const updated = [...resolvedSelections];
  updated[gaIndex] = { ...gaSelection, price: computeSelectionPrice(gaSelection.item, chargeableCount, isMember) };
  return updated;
}

// Explicit per-event opt-in (catalog.activitySelectionRequired, admin toggle
// on the items-config page) — NOT inferred from "does this event have
// Activity items," since several events use Activity items as an optional
// add-on rather than the reason to register (e.g. an event GA alone is a
// complete, valid registration for). Only once an admin opts an event in
// does General Attendance alone (always auto-included, see
// selectedItems/isSelected client-side) stop being enough to complete
// registration — see ActivitySelectionRequiredError.
function assertActivitySelected(
  catalog: Pick<ReturnType<typeof parseItemCatalog>, 'items' | 'activitySelectionRequired'>,
  resolvedSelections: ResolvedSelection[],
  isMember: boolean,
): void {
  if (!catalog.activitySelectionRequired) return;
  // Same visibility re-check resolveSelections applies above — an Activity
  // item that's enabled but not configured for this identity (e.g.
  // members-only) is not actually selectable by them, so it must not count
  // toward "an Activity exists to require." Otherwise a registrant whose
  // client correctly saw nothing to select (ItemsRegisterClient's own
  // hasEnabledActivityItem applies the same filter) would be permanently
  // blocked here with no selectable Activity to satisfy the error.
  const hasEnabledActivityItem = catalog.items.some(
    (it) => it.isActivity && it.enabled && (isMember ? it.visibleToMembers !== false : it.visibleToGuests !== false),
  );
  if (!hasEnabledActivityItem) return;
  const hasActivitySelection = resolvedSelections.some((s) => s.item.isActivity);
  if (!hasActivitySelection) throw new ActivitySelectionRequiredError();
}

/**
 * Same "at least one Activity selected" rule as assertActivitySelected
 * above, but evaluated at check-in time against a registration's already-
 * stored item selections instead of a fresh submission's resolved ones —
 * catches a registration that predates this toggle (or was otherwise saved
 * without a required Activity, e.g. a GA-only $0 registration) before it
 * gets checked in, rather than letting the gap ride silently forever. No
 * bypass for staff, same as the payment check right below this one — the
 * fix is to add the missing Activity via Edit, not to check in anyway.
 */
function assertActivitySelectedAtCheckin(
  catalog: Pick<ReturnType<typeof parseItemCatalog>, 'items' | 'activitySelectionRequired'>,
  activeSelections: Record<string, string>[],
  isMember: boolean,
): void {
  if (!catalog.activitySelectionRequired) return;
  const hasEnabledActivityItem = catalog.items.some(
    (it) => it.isActivity && it.enabled && (isMember ? it.visibleToMembers !== false : it.visibleToGuests !== false),
  );
  if (!hasEnabledActivityItem) return;
  const itemsById = new Map(catalog.items.map((it) => [it.id, it]));
  const hasActivitySelection = activeSelections.some((sel) => itemsById.get(sel.itemId)?.isActivity);
  if (!hasActivitySelection) {
    throw new ActivitySelectionRequiredError('This registration is missing a required activity — add one via Edit before checking in.');
  }
}

/**
 * Capacity checks for a resolved selection set: an overall per-item ceiling
 * (item.capacity, summed across all its entry types/quantities) plus a
 * per-entry-type ceiling (entryType.capacity, counting entries/rows, not
 * participant headcount — a 2-person Group entry still uses one slot).
 * `excludeRegistrationId` lets an edit re-save its own existing rows without
 * self-blocking. Not wrapped in a transaction — see the note in
 * createItemsRegistration for why (Neon HTTP adapter).
 */
async function checkCapacity(
  eventId: string,
  maxTotalActivitySlots: number | undefined,
  resolvedSelections: ResolvedSelection[],
  excludeRegistrationId?: string,
): Promise<void> {
  const itemQuantityTotals = new Map<string, number>();
  for (const sel of resolvedSelections) {
    itemQuantityTotals.set(sel.item.id, (itemQuantityTotals.get(sel.item.id) || 0) + sel.quantity);
  }
  for (const [itemId, addedQuantity] of Array.from(itemQuantityTotals.entries())) {
    const item = resolvedSelections.find((s) => s.item.id === itemId)!.item;
    // 0 means "no capacity available" (sold out), distinct from
    // undefined/blank which means unlimited — must check `== null`, not
    // truthiness, or a 0 would skip enforcement entirely.
    if (item.capacity == null) continue;
    const active = await prisma.eventRegistrationItemSelection.findMany({
      where: {
        itemId,
        status: { not: 'cancelled' },
        ...(excludeRegistrationId ? { registrationId: { not: excludeRegistrationId } } : {}),
      },
      select: { quantity: true },
    });
    const used = active.reduce((sum, s) => sum + s.quantity, 0);
    if (used + addedQuantity > item.capacity) throw new ItemSoldOutError(item.name);
  }

  const entryTypeCounts = new Map<string, { item: ItemConfig; entryType: EntryTypeConfig; added: number }>();
  for (const sel of resolvedSelections) {
    if (!sel.item.isActivity || !sel.entryTypeKey) continue;
    const entryType = resolveEntryType(sel.item, sel.entryTypeKey);
    if (!entryType) continue;
    const key = `${sel.item.id}::${sel.entryTypeKey}`;
    const existing = entryTypeCounts.get(key);
    if (existing) existing.added += 1;
    else entryTypeCounts.set(key, { item: sel.item, entryType, added: 1 });
  }
  for (const { item, entryType, added } of Array.from(entryTypeCounts.values())) {
    if (entryType.capacity == null) continue;
    const active = await prisma.eventRegistrationItemSelection.count({
      where: {
        itemId: item.id,
        entryTypeKey: entryType.key,
        status: { not: 'cancelled' },
        ...(excludeRegistrationId ? { registrationId: { not: excludeRegistrationId } } : {}),
      },
    });
    if (active + added > entryType.capacity) throw new ItemSoldOutError(`${item.name} (${entryType.label})`);
  }

  // Event-wide ceiling across every Activity item's entries combined —
  // checked independently of (in addition to) each entry type's own
  // capacity above. addedTotalSlots counts every Activity entry in this
  // submission regardless of which item/entry type it belongs to.
  if (maxTotalActivitySlots) {
    const addedTotalSlots = resolvedSelections.filter((s) => s.item.isActivity && s.entryTypeKey).length;
    if (addedTotalSlots > 0) {
      const activeTotalSlots = await prisma.eventRegistrationItemSelection.count({
        where: {
          entryTypeKey: { not: '' },
          status: { not: 'cancelled' },
          registration: { eventId },
          ...(excludeRegistrationId ? { registrationId: { not: excludeRegistrationId } } : {}),
        },
      });
      if (activeTotalSlots + addedTotalSlots > maxTotalActivitySlots) throw new EventSlotsFullError();
    }
  }
}

export async function createItemsRegistration(eventId: string, input: CreateItemsRegistrationInput) {
  const event = await requireItemsEvent(eventId);
  const catalog = parseItemCatalog(event.items);
  const itemsById = new Map(catalog.items.map((it) => [it.id, it]));

  // isMember is only ever true when the caller explicitly passed a memberId
  // (e.g. a future member-lookup step, or an admin registering a known
  // member) — never auto-detected by email match. The client computes and
  // charges the exact price shown to the registrant before payment; if the
  // server silently applied a different (member) price here based on an
  // email match the client couldn't have known about, the amount actually
  // charged via Square/PayPal would no longer match this registration's
  // recorded totalPrice, and refunds computed off that total would be wrong.
  // The route already confirmed the caller verified contactEmail via OTP
  // (hasValidGuestSession) — but that only proves control of contactEmail,
  // not that a claimed memberId actually belongs to it. Re-check that here
  // so a verified guest can't just pass an arbitrary memberId to buy their
  // way into member pricing.
  const candidateMember = input.memberId ? await prisma.member.findUnique({ where: { id: input.memberId } }) : null;
  const contactEmailLower = input.contactEmail.toLowerCase().trim();
  // Bound to the claimed memberId's own household emails (member + loginEmail
  // + every spouse email, see resolveHouseholdEmails) — this only recognizes
  // contactEmail as belonging to *that* member's household, not an arbitrary
  // email, preserving the anti-spoofing check described above.
  const member = candidateMember && (await resolveHouseholdEmails(candidateMember.id)).includes(contactEmailLower)
    ? candidateMember
    : null;
  const isMember = !!member;

  // An expired member is never a guest — block (or apply a bundled renewal
  // payment) before anything else, regardless of this event's guest policy.
  await ensureMemberActiveOrRenew(member, input.membershipRenewal, { name: input.contactName, email: input.contactEmail }, event.name);

  // A retried POST after a successful payment (e.g. the client never saw
  // the response because a mobile connection dropped) would otherwise
  // create a second registration row and re-send the confirmation email —
  // unlike the classic (non-items) registration flow, this path has no
  // existing-registration guard at all. transactionId is only ever
  // non-empty once a real charge has gone through, so it's a safe,
  // schema-free idempotency key: a matching transactionId means the first
  // attempt already succeeded, so hand back that record unchanged.
  const trimmedTransactionId = input.transactionId?.trim();
  if (trimmedTransactionId) {
    const existing = await prisma.eventItemRegistration.findFirst({
      where: { eventId, contactEmail: contactEmailLower, transactionId: trimmedTransactionId, registrationStatus: { not: 'cancelled' } },
    });
    if (existing) return eventItemRegistrationRepository.findById(existing.id);
  }

  if (!catalog.allowGuests && !isMember) throw new GuestsNotAllowedError();
  if (!isMember && catalog.allowedGuestEmailDomains?.length && !isAllowedGuestEmail(contactEmailLower, catalog.allowedGuestEmailDomains)) {
    throw new GuestEmailDomainNotAllowedError(catalog.allowedGuestEmailDomains);
  }

  // Merge in any required items the client didn't already include — required
  // items are auto-included and can't be left out, regardless of what the
  // client submitted. (Activity items can never be `required` — the admin UI
  // enforces that, since there's no valid entry type/participants to
  // auto-include.)
  const providedItemIds = new Set(input.itemSelections.map((s) => s.itemId));
  const selections: ItemSelectionInput[] = [...input.itemSelections];
  for (const item of catalog.items) {
    if (item.required && item.enabled && !providedItemIds.has(item.id)) {
      selections.push({ itemId: item.id, quantity: 1 });
    }
  }

  const resolvedSelections = applyGeneralAttendanceWaiver(
    resolveSelections(selections, itemsById, isMember, input.participants),
    input.participants,
    isMember,
  );

  // Skipped for manual entries — that path records a historical payment a
  // staffer is reconciling (see manualEntry above), not a live choice to
  // gate, and it may legitimately have been GA-only in reality. Also
  // skipped for walk-in check-ins (see skipActivityRequirement above).
  if (!input.manualEntry && !input.skipActivityRequirement) assertActivitySelected(catalog, resolvedSelections, isMember);

  const pricingInputs: ItemPriceInput[] = resolvedSelections.map((s) => ({
    itemId: s.item.id,
    itemName: s.displayName,
    pricingMode: s.item.isActivity ? (resolveEntryType(s.item, s.entryTypeKey)?.pricingMode ?? 'flat') : s.item.pricingMode,
    unitPrice: s.item.isActivity
      ? (isMember ? resolveEntryType(s.item, s.entryTypeKey)?.memberPrice ?? 0 : resolveEntryType(s.item, s.entryTypeKey)?.guestPrice ?? 0)
      : (isMember ? s.item.memberPrice : s.item.guestPrice),
    quantity: s.quantity,
    amount: s.price,
    isGeneralAttendance: s.item.isGeneralAttendance,
    entryTypeKey: s.item.isActivity ? s.entryTypeKey : undefined,
    participantNames: s.item.isActivity ? (s.participants || []).map((p) => p.name).filter((n) => n.trim()) : undefined,
  }));
  const priceBreakdown = calculateItemsPrice(pricingInputs, catalog);
  const totalPrice = priceBreakdown.total;

  const now = new Date().toISOString();
  const paymentStatus = totalPrice <= 0 ? 'paid' : (input.paymentStatus || '');
  const paymentMethod = totalPrice <= 0 ? 'free' : (input.paymentMethod || '');
  const transactionId = totalPrice <= 0 ? '' : (input.transactionId || '');

  // NOT wrapped in prisma.$transaction — this app's Prisma client runs on
  // Neon's stateless HTTP driver (PrismaNeonHttp, src/lib/db.ts), which does
  // not support interactive transactions at all ("Transactions are not
  // supported in HTTP mode"). That's why nothing else in this codebase uses
  // $transaction either (confirmed zero usage in events.service.ts). Capacity
  // is therefore a best-effort read-then-write check, same race window as
  // the legacy capacity checks in events.service.ts — not the airtight
  // guarantee a Serializable transaction would give, which isn't available
  // on this connection layer without switching the whole app off the HTTP
  // adapter (a bigger, separate change).
  await checkCapacity(eventId, catalog.maxTotalActivitySlots, resolvedSelections);

  let registrationStatus = 'confirmed';
  if (event.capacity && parseInt(event.capacity, 10) > 0) {
    const capacityLimit = parseInt(event.capacity, 10);
    // Family-type events register one row per family — capacity counts rows.
    // Individual (adult/kids) events register a headcount per row — capacity
    // must count attendeeCount, or one 6-person "individual" registration
    // would only ever occupy a single slot against event.capacity.
    const isFamilyEvent = catalog.registrantTypes.includes('family');
    const existingUsed = isFamilyEvent
      ? await prisma.eventItemRegistration.count({ where: { eventId, registrationStatus: { not: 'cancelled' } } })
      : (await prisma.eventItemRegistration.aggregate({
          where: { eventId, registrationStatus: { not: 'cancelled' } },
          _sum: { attendeeCount: true },
        }))._sum.attendeeCount || 0;
    const addedUsed = isFamilyEvent ? 1 : input.attendeeCount;
    if (existingUsed + addedUsed > capacityLimit) registrationStatus = 'waitlist';
  }

  const registration = await prisma.eventItemRegistration.create({
    data: {
      eventId,
      memberId: member?.id || null,
      guestId: input.guestId || null,
      registrantType: input.registrantType || registrantTypeLabel(catalog.registrantTypes),
      attendeeCount: input.attendeeCount,
      contactName: input.contactName,
      contactEmail: input.contactEmail.toLowerCase().trim(),
      contactPhone: input.contactPhone || '',
      customFieldResponses: (input.customFieldResponses ?? {}) as Prisma.InputJsonValue,
      totalPrice: String(totalPrice),
      priceBreakdown: priceBreakdown as unknown as Prisma.InputJsonValue,
      paymentStatus,
      paymentMethod,
      transactionId,
      registrationStatus,
      emailConsent: input.emailConsent ?? 'true',
      mediaConsent: input.mediaConsent ?? '',
      createdAt: now,
      updatedAt: now,
    },
  });

  // Individual creates, not createMany — createMany also runs as an internal
  // transaction under this Prisma version, unsupported by the Neon HTTP
  // adapter (see the note above createItemsRegistration's capacity checks).
  for (const p of input.participants) {
    await prisma.eventRegistrationParticipant.create({
      data: { registrationId: registration.id, name: p.name, age: p.age || '', isParticipant: p.isParticipant ?? false },
    });
  }

  for (const sel of resolvedSelections) {
    await prisma.eventRegistrationItemSelection.create({
      data: {
        registrationId: registration.id,
        itemId: sel.item.id,
        itemName: sel.item.name,
        quantity: sel.quantity,
        priceCharged: String(sel.price),
        customFieldResponses: (sel.customFieldResponses ?? {}) as Prisma.InputJsonValue,
        entryTypeKey: sel.entryTypeKey || '',
        participantNames: (sel.participants ?? undefined) as Prisma.InputJsonValue | undefined,
      },
    });
  }

  await registrationLedgerRepository.create({
    eventId,
    participantId: registration.id,
    email: registration.contactEmail,
    type: 'registered',
    snapshot: { attendeeCount: input.attendeeCount, totalPrice: String(totalPrice), items: resolvedSelections.map((s) => ({ itemId: s.item.id, itemName: s.displayName, quantity: s.quantity, price: s.price })) },
  });
  if (paymentStatus === 'paid' && totalPrice > 0) {
    await registrationLedgerRepository.create({
      eventId,
      participantId: registration.id,
      email: registration.contactEmail,
      type: 'charge',
      amount: String(totalPrice),
      method: paymentMethod,
      transactionId,
    });
  }

  logActivity({
    userEmail: input.manualEntry?.recordedByEmail || registration.contactEmail,
    action: 'create',
    entityType: 'ItemsRegistration',
    entityId: registration.id,
    entityLabel: registration.contactName,
    description: input.manualEntry
      ? `Manually recorded by ${input.manualEntry.recordedByEmail} (${resolvedSelections.length} item${resolvedSelections.length === 1 ? '' : 's'})${input.manualEntry.reason ? ` — ${input.manualEntry.reason}` : ''}`
      : `Registered for event (${resolvedSelections.length} item${resolvedSelections.length === 1 ? '' : 's'})`,
  });

  // A $0 General Attendance selection is just noise in the email (same
  // reasoning as the live cart preview in calculateItemsPrice) — the
  // attendee roster above already lists who's attending, so a bare "$0.00"
  // row under the item's raw field label adds nothing.
  const emailItems: ItemsEmailLineItem[] = resolvedSelections
    .filter((sel) => !(sel.item.isGeneralAttendance && sel.price === 0))
    .map((sel) => {
      const entryType = sel.item.isActivity ? resolveEntryType(sel.item, sel.entryTypeKey) : undefined;
      const label = entryType ? `${sel.item.name} (${entryType.label})` : itemLabelWithQuantity(sel.item.name, sel.quantity, sel.item.pricingMode);
      const participants = sel.item.isActivity
        ? (sel.participants || []).filter((p) => p.name?.trim()).map((p) => {
            // Skip the first field — it doubles as this participant's name.
            const answers = (entryType?.participantFields || []).slice(1)
              .map((f) => (p.fields?.[f.id] ? `${f.label}: ${p.fields[f.id]}` : null))
              .filter(Boolean);
            return answers.length > 0 ? `${p.name} (${answers.join(', ')})` : p.name;
          })
        : undefined;
      return { label, amount: sel.price, participants };
    });

  // Confirmation email — never blocks the registration itself; a send
  // failure (missing SMTP config, provider outage) is logged to Sentry only,
  // same as the legacy (non-items) registration flow's equivalent block.
  try {
    const formConfig = parseFormConfig(event.formConfig);
    const regAnswers = (input.customFieldResponses ?? {}) as Record<string, string>;

    const { eventSponsors, generalSponsors } = await getPublicSponsors({ eventId, year: event.date?.slice(0, 4) });

    const emailHtml = buildItemsRegistrationEmail({
      type: 'created',
      eventName: event.name,
      eventDate: event.date,
      contactName: registration.contactName,
      registrationStatus,
      attendeeCount: input.attendeeCount,
      generalAttendanceRoster: input.participants.filter((p) => p.name?.trim()).map((p) => `${p.name}${p.age ? ` (${p.age})` : ''}`),
      items: emailItems,
      priceBreakdown,
      paymentStatus,
      paymentMethod,
      additionalInfo: formConfig.filter((f) => regAnswers[f.id]).map((f) => ({ label: f.label, value: regAnswers[f.id] })),
      eventHomeUrl: `${getAppUrl()}/events/${eventId}/home`,
      eventDescription: event.description || '',
      customEmailMessage: event.customEmailMessage ? formatCustomMessage(event.customEmailMessage) : '',
      eventSponsors,
      generalSponsors,
    });

    const emailSubject = registrationStatus === 'waitlist' ? `Waitlisted: ${event.name}` : `Registration Confirmed: ${event.name}`;
    await sendEmail([registration.contactEmail], emailSubject, emailHtml, 'system');
  } catch (err) {
    Sentry.captureException(err, { extra: { context: 'Items registration confirmation email failed', registrationId: registration.id } });
  }

  await sendAdminAlert({
    action: 'created',
    eventCategory: event.category || '',
    eventName: event.name,
    eventDate: event.date,
    contactName: registration.contactName,
    contactEmail: registration.contactEmail,
    contactPhone: registration.contactPhone,
    registrationStatus,
    attendeeCount: input.attendeeCount,
    items: emailItems,
    totalPrice,
    paymentStatus,
    paymentMethod,
    registrationId: registration.id,
  });

  return eventItemRegistrationRepository.findById(registration.id);
}

interface UpdateItemsRegistrationInput {
  contactName: string;
  contactPhone?: string;
  attendeeCount: number;
  customFieldResponses?: Record<string, unknown>;
  participants: { name: string; age?: string; isParticipant?: boolean }[];
  itemSelections: ItemSelectionInput[];
  paymentStatus?: string;
  paymentMethod?: string;
  transactionId?: string;
  emailConsent?: string;
  mediaConsent?: string;
  membershipRenewal?: MembershipRenewalInput;
}

/**
 * Self-service (or admin) edit of an existing items registration — replaces
 * its item selections and attendee list wholesale, then charges or refunds
 * only the price difference (mirrors legacy's updateRegistration in
 * events.service.ts). Not wrapped in a DB transaction — see the capacity-
 * check comment in createItemsRegistration for why (Neon HTTP adapter).
 */
export async function updateItemsRegistration(
  registrationId: string,
  input: UpdateItemsRegistrationInput,
  opts: { isAdminOrCommittee?: boolean } = {},
) {
  const registration = await eventItemRegistrationRepository.findById(registrationId);
  if (!registration) throw new NotFoundError('Registration');
  if (registration.registrationStatus === 'cancelled') throw new RegistrationCancelledError();

  const event = await eventRepository.findById(registration.eventId);
  if (!event) throw new NotFoundError('Event');

  const registrationFeatures = resolveRegistrationFeatures(event);
  if (!opts.isAdminOrCommittee && !registrationFeatures.selfServiceEditEnabled) {
    throw new SelfServiceEditDisabledError();
  }

  if (!opts.isAdminOrCommittee) {
    const existingParticipants = await eventRegistrationParticipantRepository.findByRegistrationId(registrationId);
    if (isRegistrationFullyCheckedIn(existingParticipants)) {
      throw new AlreadyCheckedInError();
    }
  }

  const catalog = parseItemCatalog(event.items);
  const itemsById = new Map(catalog.items.map((it) => [it.id, it]));
  // The registration's memberId was already verified (against contactEmail)
  // at creation time — editing doesn't re-derive membership, it's fixed for
  // the life of the registration.
  const isMember = !!registration.memberId;

  // Membership can lapse between the original registration and an edit
  // (e.g. a session left open across the year boundary) — re-derive the
  // member's current status here rather than trusting isMember's "was a
  // member at creation time" snapshot.
  const member = registration.memberId ? await prisma.member.findUnique({ where: { id: registration.memberId } }) : null;
  await ensureMemberActiveOrRenew(member, input.membershipRenewal, { name: input.contactName, email: registration.contactEmail }, event.name);

  if (!catalog.allowGuests && !isMember) throw new GuestsNotAllowedError();

  const providedItemIds = new Set(input.itemSelections.map((s) => s.itemId));
  const selections: ItemSelectionInput[] = [...input.itemSelections];
  for (const item of catalog.items) {
    if (item.required && item.enabled && !providedItemIds.has(item.id)) {
      selections.push({ itemId: item.id, quantity: 1 });
    }
  }

  const resolvedSelections = applyGeneralAttendanceWaiver(
    resolveSelections(selections, itemsById, isMember, input.participants),
    input.participants,
    isMember,
  );

  // Staff/admin edits (this same endpoint also serves the admin dashboard,
  // see isAdminOrCommittee above) can legitimately need to save a GA-only
  // state — e.g. correcting a typo on a registration that predates an
  // Activity being added to the event, or one created via
  // createWalkInRegistration. This check exists to stop a *registrant* from
  // skipping a real Activity, not to constrain staff corrections.
  if (!opts.isAdminOrCommittee) assertActivitySelected(catalog, resolvedSelections, isMember);

  // Capacity check for increased quantities — exclude this registration's
  // own existing selections so re-saving the same items doesn't self-block.
  await checkCapacity(registration.eventId, catalog.maxTotalActivitySlots, resolvedSelections, registrationId);

  const pricingInputs: ItemPriceInput[] = resolvedSelections.map((s) => ({
    itemId: s.item.id,
    itemName: s.displayName,
    pricingMode: s.item.isActivity ? (resolveEntryType(s.item, s.entryTypeKey)?.pricingMode ?? 'flat') : s.item.pricingMode,
    unitPrice: s.item.isActivity
      ? (isMember ? resolveEntryType(s.item, s.entryTypeKey)?.memberPrice ?? 0 : resolveEntryType(s.item, s.entryTypeKey)?.guestPrice ?? 0)
      : (isMember ? s.item.memberPrice : s.item.guestPrice),
    quantity: s.quantity,
    amount: s.price,
    isGeneralAttendance: s.item.isGeneralAttendance,
    entryTypeKey: s.item.isActivity ? s.entryTypeKey : undefined,
    participantNames: s.item.isActivity ? (s.participants || []).map((p) => p.name).filter((n) => n.trim()) : undefined,
  }));
  const priceBreakdown = calculateItemsPrice(pricingInputs, catalog);
  const newTotal = priceBreakdown.total;
  const oldPaidAmount = registration.paymentStatus === 'paid' ? parseAmount(registration.totalPrice) : 0;
  const now = new Date().toISOString();

  // Replace item selections: cancel the old active ones, create fresh rows
  // for the new set. The aggregate price delta (charged/refunded below)
  // covers what per-item cancellation would otherwise book individually, so
  // these cancelled rows carry no refundedAmount of their own.
  const oldActiveSelections = (await eventRegistrationItemSelectionRepository.findByRegistrationId(registrationId))
    .filter((s) => s.status !== 'cancelled');
  for (const sel of oldActiveSelections) {
    await eventRegistrationItemSelectionRepository.update(sel.id, { status: 'cancelled', cancelledAt: now });
  }
  for (const sel of resolvedSelections) {
    await eventRegistrationItemSelectionRepository.create({
      registrationId,
      itemId: sel.item.id,
      itemName: sel.item.name,
      quantity: sel.quantity,
      priceCharged: String(sel.price),
      customFieldResponses: (sel.customFieldResponses ?? {}) as Prisma.InputJsonValue,
      entryTypeKey: sel.entryTypeKey || '',
      participantNames: sel.participants ?? undefined,
    });
  }

  // Replace participants wholesale — editing doesn't try to preserve
  // check-in state across a full attendee-list swap.
  await prisma.eventRegistrationParticipant.deleteMany({ where: { registrationId } });
  for (const p of input.participants) {
    await prisma.eventRegistrationParticipant.create({
      data: { registrationId, name: p.name, age: p.age || '', isParticipant: p.isParticipant ?? false },
    });
  }

  const updateData: Record<string, unknown> = {
    contactName: input.contactName,
    contactPhone: input.contactPhone || '',
    attendeeCount: input.attendeeCount,
    customFieldResponses: (input.customFieldResponses ?? {}) as Prisma.InputJsonValue,
    totalPrice: String(newTotal),
    priceBreakdown: priceBreakdown as unknown as Prisma.InputJsonValue,
    emailConsent: input.emailConsent ?? 'true',
    mediaConsent: input.mediaConsent ?? '',
    updatedAt: now,
  };

  let refundOutcome: RefundOutcome | undefined;
  if (input.paymentStatus && newTotal > oldPaidAmount) {
    // Client already collected payment for the (newTotal - oldPaidAmount)
    // difference via PaymentForm before calling this — record it as its own
    // charge entry, not a rewrite of the original transactionId, so a later
    // refund can still find and refund the original capture too.
    updateData.paymentStatus = input.paymentStatus;
    updateData.paymentMethod = input.paymentMethod || '';
    updateData.transactionId = input.transactionId || '';
    await registrationLedgerRepository.create({
      eventId: registration.eventId,
      participantId: registrationId,
      email: registration.contactEmail,
      type: 'charge',
      amount: String(newTotal - oldPaidAmount),
      method: input.paymentMethod || '',
      transactionId: input.transactionId || '',
      note: 'Additional payment from registration edit',
    });
  } else if (registration.paymentStatus === 'paid' && newTotal < oldPaidAmount) {
    refundOutcome = await refundRegistrationPayment({
      participantId: registrationId,
      eventId: registration.eventId,
      eventName: event.name,
      participantName: input.contactName || registration.contactName,
      participantEmail: registration.contactEmail,
      amount: String(oldPaidAmount - newTotal),
      reason: `Registration updated: ${event.name}`,
      autoRefundEnabled: registrationFeatures.cancelRefundEnabled,
      fallbackMethod: registration.paymentMethod,
      fallbackTransactionId: registration.transactionId,
      fallbackAmount: registration.totalPrice,
    });
  }

  await registrationLedgerRepository.create({
    eventId: registration.eventId,
    participantId: registrationId,
    email: registration.contactEmail,
    type: 'edited',
    snapshot: {
      totalPrice: String(newTotal),
      items: resolvedSelections.map((s) => ({ itemId: s.item.id, itemName: s.displayName, quantity: s.quantity, price: s.price })),
    },
  });

  const updated = await eventItemRegistrationRepository.update(registrationId, updateData);

  logActivity({
    userEmail: registration.contactEmail,
    action: 'update',
    entityType: 'ItemsRegistration',
    entityId: registrationId,
    entityLabel: input.contactName || registration.contactName,
    description: 'Registration edited',
  });

  // A $0 General Attendance selection is just noise in the email (same
  // reasoning as the live cart preview in calculateItemsPrice) — the
  // attendee roster above already lists who's attending, so a bare "$0.00"
  // row under the item's raw field label adds nothing.
  const emailItems: ItemsEmailLineItem[] = resolvedSelections
    .filter((sel) => !(sel.item.isGeneralAttendance && sel.price === 0))
    .map((sel) => {
      const entryType = sel.item.isActivity ? resolveEntryType(sel.item, sel.entryTypeKey) : undefined;
      const label = entryType ? `${sel.item.name} (${entryType.label})` : itemLabelWithQuantity(sel.item.name, sel.quantity, sel.item.pricingMode);
      const participants = sel.item.isActivity
        ? (sel.participants || []).filter((p) => p.name?.trim()).map((p) => {
            // Skip the first field — it doubles as this participant's name.
            const answers = (entryType?.participantFields || []).slice(1)
              .map((f) => (p.fields?.[f.id] ? `${f.label}: ${p.fields[f.id]}` : null))
              .filter(Boolean);
            return answers.length > 0 ? `${p.name} (${answers.join(', ')})` : p.name;
          })
        : undefined;
      return { label, amount: sel.price, participants };
    });
  const updateRefundMessage = refundOutcome ? describeRefundOutcome(refundOutcome, 'Your registration', 'updated') : undefined;

  // Confirmation email — never blocks the edit itself; see createItemsRegistration's identical rationale.
  try {
    const formConfig = parseFormConfig(event.formConfig);
    const regAnswers = (input.customFieldResponses ?? {}) as Record<string, string>;

    const { eventSponsors, generalSponsors } = await getPublicSponsors({ eventId: registration.eventId, year: event.date?.slice(0, 4) });

    const emailHtml = buildItemsRegistrationEmail({
      type: 'updated',
      eventName: event.name,
      eventDate: event.date,
      contactName: input.contactName || registration.contactName,
      registrationStatus: updated.registrationStatus,
      attendeeCount: input.attendeeCount,
      generalAttendanceRoster: input.participants.filter((p) => p.name?.trim()).map((p) => `${p.name}${p.age ? ` (${p.age})` : ''}`),
      items: emailItems,
      priceBreakdown,
      paymentStatus: updated.paymentStatus,
      paymentMethod: updated.paymentMethod,
      refundMessage: updateRefundMessage,
      additionalInfo: formConfig.filter((f) => regAnswers[f.id]).map((f) => ({ label: f.label, value: regAnswers[f.id] })),
      eventHomeUrl: `${getAppUrl()}/events/${registration.eventId}/home`,
      eventDescription: event.description || '',
      customEmailMessage: event.customEmailMessage ? formatCustomMessage(event.customEmailMessage) : '',
      eventSponsors,
      generalSponsors,
    });
    await sendEmail([registration.contactEmail], `Registration Updated: ${event.name}`, emailHtml, 'system');
  } catch (err) {
    Sentry.captureException(err, { extra: { context: 'Items registration update email failed', registrationId } });
  }

  await sendAdminAlert({
    action: 'updated',
    eventCategory: event.category || '',
    eventName: event.name,
    eventDate: event.date,
    contactName: input.contactName || registration.contactName,
    contactEmail: registration.contactEmail,
    contactPhone: input.contactPhone || registration.contactPhone,
    registrationStatus: updated.registrationStatus,
    attendeeCount: input.attendeeCount,
    items: emailItems,
    totalPrice: newTotal,
    paymentStatus: updated.paymentStatus,
    paymentMethod: updated.paymentMethod,
    refundMessage: updateRefundMessage,
    registrationId,
  });

  return { registration: updated, refundOutcome };
}

/**
 * Admin/committee-only direct edit of a registration's status + payment
 * fields, without touching its item selections or participants — the
 * items-model counterpart to the legacy admin dashboard's "Edit
 * Registration" modal (status dropdown + payment fields), which items-model
 * registrations had no lightweight equivalent of until now (only the full
 * item-selection-recompute path in updateItemsRegistration above, or the
 * refund-aware cancelItemsRegistrationWithRefund). 'cancelled' is
 * deliberately not a valid registrationStatus value here — that goes
 * through cancelItemsRegistrationWithRefund instead, since it needs to
 * trigger a refund. No capacity re-check when promoting off the waitlist,
 * same trust level as the legacy admin's equivalent action. Does not create
 * a FinRawTransaction/income row when marking paid — items-model payments
 * reconcile against Square/PayPal separately (see
 * getUnmatchedPaymentsForEvent below), unlike the legacy flow's
 * createIncomeFromPayment.
 */
export async function adminUpdateItemsRegistration(
  registrationId: string,
  input: { registrationStatus: 'confirmed' | 'waitlist'; paymentStatus: string; paymentMethod: string; transactionId: string; totalPrice?: string },
) {
  const registration = await eventItemRegistrationRepository.findById(registrationId);
  if (!registration) throw new NotFoundError('Registration');
  if (registration.registrationStatus === 'cancelled') throw new RegistrationCancelledError();

  const updateData: Record<string, unknown> = {
    registrationStatus: input.registrationStatus,
    paymentStatus: input.paymentStatus,
    paymentMethod: input.paymentMethod,
    transactionId: input.transactionId,
    updatedAt: new Date().toISOString(),
  };
  if (input.totalPrice !== undefined) updateData.totalPrice = input.totalPrice;

  const updated = await eventItemRegistrationRepository.update(registrationId, updateData);

  // Book a ledger 'charge' entry only on the unpaid -> paid transition —
  // matches the entry already written at registration-creation time
  // (see createItemsRegistration above), so payment history reads the same
  // regardless of whether "paid" was set at creation or via a later admin edit.
  if (input.paymentStatus === 'paid' && registration.paymentStatus !== 'paid') {
    await registrationLedgerRepository.create({
      eventId: registration.eventId,
      participantId: registrationId,
      email: registration.contactEmail,
      type: 'charge',
      amount: input.totalPrice ?? registration.totalPrice,
      method: input.paymentMethod,
      transactionId: input.transactionId,
      note: 'Marked paid by admin',
    });
  }

  logActivity({
    userEmail: registration.contactEmail,
    action: 'update',
    entityType: 'ItemsRegistration',
    entityId: registrationId,
    entityLabel: registration.contactName,
    description: `Admin updated registration: status=${input.registrationStatus}, payment=${input.paymentStatus || 'unpaid'}${input.paymentMethod ? ` via ${input.paymentMethod}` : ''}`,
  });

  return updated;
}

export async function getItemsRegistrationsForEvent(eventId: string) {
  await requireItemsEvent(eventId);
  const registrations = await eventItemRegistrationRepository.findByEventId(eventId);
  return Promise.all(registrations.map(async (r) => {
    const participants = await eventRegistrationParticipantRepository.findByRegistrationId(r.id);
    const itemSelections = await eventRegistrationItemSelectionRepository.findByRegistrationId(r.id);
    // Object.assign (rather than object-spread) preserves r's index signature
    // in the inferred type, so callers can read arbitrary registration
    // columns (registrationStatus, memberId, ...) alongside the joined rows.
    return Object.assign({}, r, { participants, itemSelections });
  }));
}

/**
 * FinRawTransaction income rows for this event with no matching
 * EventItemRegistration — the "payment captured but registration never got
 * recorded" gap. Used to power the admin's manual reconciliation entry
 * point. A transaction with no externalId at all (e.g. a hand-entered
 * accounting row) is always included — it can never be conclusively
 * matched, so it's left for a human to decide rather than silently hidden.
 *
 * Matched two ways, since a registration can have more than one payment
 * (e.g. the base registration plus an activity added and paid separately)
 * but only ever stores one `transactionId`:
 *  - by transactionId <-> externalId, for the one payment a registration
 *    does store, and
 *  - by payer email against the registration's contactEmail, which catches
 *    every OTHER payment the same registrant made that the single
 *    transactionId field can't reference.
 * Without the email match, every split-payment registrant's second (or
 * third) transaction would permanently show up here as "unreconciled" even
 * though they're already fully registered and paid — risking an admin
 * creating a duplicate registration for someone who already has one.
 */
export async function getUnmatchedPaymentsForEvent(eventId: string) {
  await requireItemsEvent(eventId);

  const [transactions, registrations] = await Promise.all([
    prisma.finRawTransaction.findMany({
      where: { eventId, type: 'income', excluded: false },
      orderBy: { transactionDate: 'desc' },
    }),
    // No registrationStatus filter — a payment tied to a cancelled
    // registration is still explained by that existing record, not an
    // unreconciled gap to fix by creating a brand-new one.
    prisma.eventItemRegistration.findMany({
      where: { eventId },
      select: { transactionId: true, contactEmail: true },
    }),
  ]);

  const usedTransactionIds = new Set(registrations.filter((r) => r.transactionId).map((r) => r.transactionId));
  const registeredEmails = new Set(registrations.map((r) => r.contactEmail.toLowerCase().trim()).filter(Boolean));

  return transactions
    .filter((t) => {
      if (t.externalId && usedTransactionIds.has(t.externalId)) return false;
      if (t.payerEmail && registeredEmails.has(t.payerEmail.toLowerCase().trim())) return false;
      return true;
    })
    .map((t) => ({
      id: t.id,
      provider: t.provider,
      externalId: t.externalId || '',
      grossAmount: t.grossAmount.toString(),
      payerName: t.payerName || '',
      payerEmail: t.payerEmail || '',
      description: t.description || '',
      transactionDate: t.transactionDate.toISOString(),
      status: t.status,
    }));
}

// ========================================
// Check-in
// ========================================

// Fetches the registration and runs the membership gate — shared by both
// the single and batch check-in paths so the gate only ever runs once per
// request regardless of how many participants are being checked in.
async function resolveRegistrationForCheckin(
  registrationId: string,
  opts: { membershipRenewal?: MembershipRenewalInput; skipMembershipCheck?: boolean },
): Promise<Record<string, string>> {
  const registration = await eventItemRegistrationRepository.findById(registrationId);
  if (!registration) throw new NotFoundError('Registration');

  // skipMembershipCheck is set only by createWalkInRegistration, whose
  // createItemsRegistration call just above already ran this same gate for
  // the member it just registered — re-running it here would wrongly
  // demand a second renewal payment for the same lapsed membership.
  if (!opts.skipMembershipCheck) {
    const [event, member] = await Promise.all([
      eventRepository.findById(registration.eventId),
      registration.memberId ? prisma.member.findUnique({ where: { id: registration.memberId } }) : Promise.resolve(null),
    ]);
    await ensureMemberActiveOrRenew(member, opts.membershipRenewal, { name: registration.contactName, email: registration.contactEmail }, event?.name || '');
  }
  return registration;
}

// recordAttendance (event-engagement/points bookkeeping, keyed by the
// registrant's own email — not per named participant) and logActivity (the
// audit log) never gate the check-in itself; nothing downstream needs
// either to finish before the response goes out, so both run fire-and-forget
// instead of adding to the request's blocking round-trip chain.
function recordAttendanceInBackground(eventId: string, contactEmail: string, memberId: string | null, checkedInAt: string, context: string) {
  recordAttendance(eventId, contactEmail, memberId, checkedInAt).catch((err) => {
    Sentry.captureException(err, { extra: { context, eventId, contactEmail } });
  });
}

// Fire-and-forget, called only for participants newly checked in this
// request (never for an idempotent re-check-in) — sends nothing at all if
// the event has no portal-visible participant fields, or none of them have
// a value set for anyone in this batch, so events that don't use this
// feature see zero change in email volume.
function sendCheckinFieldsEmailInBackground(registration: Record<string, string>, newlyCheckedIn: Record<string, string>[]) {
  (async () => {
    const event = await eventRepository.findById(registration.eventId);
    if (!event) return;
    const portalFields = parseParticipantFields(event.participantFields).filter((f) => f.visibleOnPortal);
    if (portalFields.length === 0) return;

    // Every newly-checked-in participant gets listed with every configured
    // field (blank ones render as "Not available" — see
    // buildItemsCheckinFieldsEmail), but the email as a whole is only worth
    // sending if at least one field somewhere in the batch actually has a
    // value; otherwise it'd be a wall of "Not available" boxes.
    const participants = newlyCheckedIn.map((p) => {
      let parsed: Record<string, unknown> = {};
      if (p.assignedFields) {
        try { parsed = JSON.parse(p.assignedFields); } catch { /* ignore malformed */ }
      }
      const fields = portalFields.map((f) => {
        const v = parsed[f.key];
        return { label: f.label, value: v !== '' && v != null ? String(v) : null };
      });
      return { name: p.name, age: p.age || undefined, fields };
    });

    const hasAnyValue = participants.some((p) => p.fields.some((f) => f.value != null));
    if (!hasAnyValue) return;

    const html = buildItemsCheckinFieldsEmail({ eventName: event.name, contactName: registration.contactName, participants });
    await sendEmail([registration.contactEmail], `Checked In: ${event.name}`, html, 'system');
  })().catch((err) => {
    Sentry.captureException(err, { extra: { context: 'sendCheckinFieldsEmail failed', registrationId: registration.id } });
  });
}

export async function checkinItemsParticipant(
  registrationId: string,
  participantId: string,
  opts: { membershipRenewal?: MembershipRenewalInput; skipMembershipCheck?: boolean } = {},
) {
  // Independent of each other — no reason to wait on the registration/
  // membership gate before even looking up the participant.
  const [registration, participant] = await Promise.all([
    resolveRegistrationForCheckin(registrationId, opts),
    eventRegistrationParticipantRepository.findById(participantId),
  ]);
  if (!participant || participant.registrationId !== registrationId) throw new NotFoundError('Participant');

  if (participant.checkedInAt) return participant; // idempotent

  const checkedInAt = new Date().toISOString();
  const updated = await eventRegistrationParticipantRepository.update(participantId, { checkedInAt });

  recordAttendanceInBackground(registration.eventId, registration.contactEmail, registration.memberId || null, checkedInAt, 'recordAttendance failed after check-in');
  sendCheckinFieldsEmailInBackground(registration, [updated]);

  logActivity({
    userEmail: registration.contactEmail,
    action: 'update',
    entityType: 'Check-in',
    entityId: participantId,
    entityLabel: participant.name || registration.contactName,
    description: 'Checked in for event',
  });

  return updated;
}

// Staff-only, freeform per-student data (room number, bus number, ...) —
// deliberately not validated against any fixed shape, so a new field for a
// different event never needs a code change here, just a new JSON key from
// the admin UI.
export async function updateItemsParticipantAssignedFields(
  eventId: string,
  registrationId: string,
  participantId: string,
  assignedFields: Record<string, unknown>,
) {
  const registration = await eventItemRegistrationRepository.findById(registrationId);
  if (!registration || registration.eventId !== eventId) throw new NotFoundError('Registration');

  const participant = await eventRegistrationParticipantRepository.findById(participantId);
  if (!participant || participant.registrationId !== registrationId) throw new NotFoundError('Participant');

  return eventRegistrationParticipantRepository.update(participantId, { assignedFields });
}

// Bulk variant for the Assigned Fields Sheet upload — one request for the
// whole sheet instead of one PATCH per row, since a sizable event's roster
// would otherwise fire enough requests in a few seconds to trip the per-IP
// rate limiter in middleware.ts. Per-row failures (bad id, wrong event)
// don't abort the rest of the sheet — collected and reported back instead.
export async function bulkUpdateItemsParticipantAssignedFields(
  eventId: string,
  updates: { participantId: string; assignedFields: Record<string, unknown> }[],
): Promise<{ updated: number; errors: { participantId: string; error: string }[] }> {
  let updated = 0;
  const errors: { participantId: string; error: string }[] = [];
  for (const u of updates) {
    const participant = await eventRegistrationParticipantRepository.findById(u.participantId);
    if (!participant) { errors.push({ participantId: u.participantId, error: 'Participant not found' }); continue; }
    const registration = await eventItemRegistrationRepository.findById(participant.registrationId);
    if (!registration || registration.eventId !== eventId) { errors.push({ participantId: u.participantId, error: 'Participant not found' }); continue; }
    await eventRegistrationParticipantRepository.update(u.participantId, { assignedFields: u.assignedFields });
    updated++;
  }
  return { updated, errors };
}

/**
 * Check in several attendees on the same registration in one call — the
 * front-desk UI selects everyone present (local state only, no DB writes)
 * and fires this once on "Complete Check-In" instead of one request per
 * person. The registration fetch and membership gate run exactly once
 * regardless of how many participantIds are passed, and the per-participant
 * work runs concurrently (Promise.allSettled, not a loop of awaits) so one
 * bad id can't block or fail the rest of the batch.
 */
export async function checkinItemsParticipants(
  registrationId: string,
  participantIds: string[],
  opts: { membershipRenewal?: MembershipRenewalInput; skipMembershipCheck?: boolean; payment?: CheckinPaymentInput } = {},
): Promise<{ checkedIn: Record<string, string>[]; failed: { participantId: string; error: string }[] }> {
  if (participantIds.length === 0) return { checkedIn: [], failed: [] };

  let registration = await resolveRegistrationForCheckin(registrationId, opts);

  // A pre-registered party that never paid (or underpaid — e.g. items were
  // added after the fact) owes a balance regardless of member/guest type —
  // same PaymentRequiredError/client-supplies-it-or-gets-blocked shape as
  // the membership renewal gate just above, one check-in step later. Hard
  // stop for staff too, no bypass — an admin who needs to let someone in
  // must mark the registration Paid first (adminUpdateItemsRegistration),
  // not wave them through here. totalPrice already nets out Free (GA-only,
  // no paid Activity) registrations to 0, so this never blocks a
  // legitimately free registration regardless of paymentStatus.
  const owed = registration.paymentStatus !== 'paid' && parseAmount(registration.totalPrice) > 0;
  if (owed) {
    if (!opts.payment) throw new PaymentRequiredError();
    registration = await eventItemRegistrationRepository.update(registrationId, {
      paymentStatus: opts.payment.paymentStatus,
      paymentMethod: opts.payment.paymentMethod,
      transactionId: opts.payment.transactionId,
    });
    if (opts.payment.paymentStatus === 'paid') {
      await registrationLedgerRepository.create({
        eventId: registration.eventId,
        participantId: registration.id,
        email: registration.contactEmail,
        type: 'charge',
        amount: registration.totalPrice,
        method: opts.payment.paymentMethod,
        transactionId: opts.payment.transactionId,
      });
    }
  }

  // Same hard stop as payment above, for the opt-in "must pick a real
  // Activity" toggle (Event.items.activitySelectionRequired) — catches a
  // registration that slipped through GA-only (e.g. created before the
  // toggle was turned on) before it gets checked in. No staff bypass; the
  // fix is to add the missing Activity via Edit, not to wave them through.
  const event = await eventRepository.findById(registration.eventId);
  if (event) {
    const catalog = parseItemCatalog(event.items);
    const activeSelections = (await eventRegistrationItemSelectionRepository.findByRegistrationId(registrationId))
      .filter((s) => s.status !== 'cancelled');
    assertActivitySelectedAtCheckin(catalog, activeSelections, !!registration.memberId);
  }

  const checkedInAt = new Date().toISOString();

  const settled = await Promise.allSettled(participantIds.map(async (participantId) => {
    const participant = await eventRegistrationParticipantRepository.findById(participantId);
    if (!participant || participant.registrationId !== registrationId) throw new NotFoundError('Participant');
    if (participant.checkedInAt) return { participant, justCheckedIn: false };

    const updated = await eventRegistrationParticipantRepository.update(participantId, { checkedInAt });

    logActivity({
      userEmail: registration.contactEmail,
      action: 'update',
      entityType: 'Check-in',
      entityId: participantId,
      entityLabel: participant.name || registration.contactName,
      description: 'Checked in for event',
    });

    return { participant: updated, justCheckedIn: true };
  }));

  const checkedIn: Record<string, string>[] = [];
  // Only participants newly checked in by this call — excludes idempotent
  // re-check-ins, so re-submitting the same batch never re-sends the fields
  // email (see sendCheckinFieldsEmailInBackground).
  const newlyCheckedIn: Record<string, string>[] = [];
  const failed: { participantId: string; error: string }[] = [];
  settled.forEach((result, i) => {
    if (result.status === 'fulfilled') {
      checkedIn.push(result.value.participant);
      if (result.value.justCheckedIn) newlyCheckedIn.push(result.value.participant);
    } else {
      failed.push({ participantId: participantIds[i], error: result.reason instanceof Error ? result.reason.message : 'Failed to check in' });
    }
  });

  if (checkedIn.length > 0) {
    recordAttendanceInBackground(registration.eventId, registration.contactEmail, registration.memberId || null, checkedInAt, 'recordAttendance failed after batch check-in');
  }
  if (newlyCheckedIn.length > 0) {
    sendCheckinFieldsEmailInBackground(registration, newlyCheckedIn);
  }

  return { checkedIn, failed };
}

// ========================================
// Check-out
// ========================================

/**
 * Parent/guardian checking out one or more already-checked-in kids on the
 * same registration, from the event portal — only offered when
 * Event.checkoutEnabled. No membership/payment gates here (those are
 * check-in-time concerns); checking out is just recording that this
 * specific attendee was picked up. A participant who was never checked in
 * can't be checked out (nothing to pick up), and checking out twice is a
 * no-op (idempotent), same convention as checkinItemsParticipants.
 */
export async function checkoutItemsParticipants(
  eventId: string,
  registrationId: string,
  participantIds: string[],
): Promise<{ checkedOut: Record<string, string>[]; failed: { participantId: string; error: string }[] }> {
  if (participantIds.length === 0) return { checkedOut: [], failed: [] };

  const [event, registration] = await Promise.all([
    eventRepository.findById(eventId),
    eventItemRegistrationRepository.findById(registrationId),
  ]);
  if (!registration || registration.eventId !== eventId) throw new NotFoundError('Registration');
  if (!event || event.checkoutEnabled !== 'true') throw new CheckoutNotEnabledError();

  const checkedOutAt = new Date().toISOString();

  const settled = await Promise.allSettled(participantIds.map(async (participantId) => {
    const participant = await eventRegistrationParticipantRepository.findById(participantId);
    if (!participant || participant.registrationId !== registrationId) throw new NotFoundError('Participant');
    if (!participant.checkedInAt) throw new Error('Not checked in yet');
    if (participant.checkedOutAt) return participant; // idempotent

    const updated = await eventRegistrationParticipantRepository.update(participantId, { checkedOutAt });

    logActivity({
      userEmail: registration.contactEmail,
      action: 'update',
      entityType: 'Check-out',
      entityId: participantId,
      entityLabel: participant.name || registration.contactName,
      description: 'Checked out of event',
    });

    return updated;
  }));

  const checkedOut: Record<string, string>[] = [];
  const failed: { participantId: string; error: string }[] = [];
  settled.forEach((result, i) => {
    if (result.status === 'fulfilled') checkedOut.push(result.value);
    else failed.push({ participantId: participantIds[i], error: result.reason instanceof Error ? result.reason.message : 'Failed to check out' });
  });

  return { checkedOut, failed };
}

/**
 * "Add walk-in attendee" at check-in — grows the General Attendance headcount
 * for an existing registration (e.g. an extra kid who showed up unannounced),
 * mirroring what's already possible during registration-time editing. Does
 * NOT attempt a live PayPal/Zelle charge for any resulting balance — if the
 * event's General Attendance item is priced per-participant, the marginal
 * amount is added to totalPrice and logged (type 'edited', an existing
 * ledger type) for the front desk to collect offline and reconcile manually,
 * same as any other cash/check payment this app already tracks that way.
 */
export async function addWalkInAttendee(
  registrationId: string,
  input: { name: string; age?: string; isParticipant?: boolean; membershipRenewal?: MembershipRenewalInput },
) {
  const registration = await eventItemRegistrationRepository.findById(registrationId);
  if (!registration) throw new NotFoundError('Registration');
  if (registration.registrationStatus === 'cancelled') throw new RegistrationCancelledError();

  const event = await eventRepository.findById(registration.eventId);
  if (!event) throw new NotFoundError('Event');
  const catalog = parseItemCatalog(event.items);
  const isMember = !!registration.memberId;

  const member = registration.memberId ? await prisma.member.findUnique({ where: { id: registration.memberId } }) : null;
  await ensureMemberActiveOrRenew(member, input.membershipRenewal, { name: registration.contactName, email: registration.contactEmail }, event.name);

  const participant = await eventRegistrationParticipantRepository.create({
    registrationId,
    name: input.name || '',
    age: input.age || '',
    isParticipant: input.isParticipant ?? false,
  });

  const gaItem = catalog.items.find((it) => it.isGeneralAttendance && it.enabled);
  let addedAmount = 0;
  if (gaItem) {
    const activeSelections = (await eventRegistrationItemSelectionRepository.findByRegistrationId(registrationId))
      .filter((s) => s.status !== 'cancelled');
    const existing = activeSelections.find((s) => s.itemId === gaItem.id);

    // Full current roster (including the walk-in just created above) so the
    // recomputed price reflects reality — never trust a stale stored
    // quantity counter when the authoritative roster is one query away.
    const roster = await eventRegistrationParticipantRepository.findByRegistrationId(registrationId);
    const newQuantity = roster.filter((p) => p.name.trim()).length;

    let chargeableCount = newQuantity;
    if (gaItem.pricingMode === 'per_participant') {
      const itemsById = new Map(catalog.items.map((it) => [it.id, it]));
      const waivedNames = collectGeneralAttendanceWaivedNames(
        activeSelections
          .map((s) => ({ catalogItem: itemsById.get(s.itemId), participantNames: s.participantNames }))
          .filter((s) => s.catalogItem?.isActivity && s.catalogItem.waivesGeneralAttendance)
          .map((s) => ({
            isActivity: true,
            waivesGeneralAttendance: true,
            participantNames: parseSelectionParticipantNames(s.participantNames),
          })),
      );
      chargeableCount = countUnwaivedRosterNames(roster.map((p) => ({ name: p.name, age: p.age })), waivedNames, gaItem.chargeAboveAge);
    }
    const newPrice = computeSelectionPrice(gaItem, chargeableCount, isMember);

    if (existing) {
      addedAmount = Math.max(0, newPrice - parseAmount(existing.priceCharged));
      await eventRegistrationItemSelectionRepository.update(existing.id, {
        quantity: newQuantity,
        priceCharged: String(newPrice),
      });
    } else {
      addedAmount = newPrice;
      await eventRegistrationItemSelectionRepository.create({
        registrationId,
        itemId: gaItem.id,
        itemName: gaItem.name,
        quantity: newQuantity,
        priceCharged: String(newPrice),
      });
    }
  }

  let updatedRegistration = registration;
  if (addedAmount > 0) {
    const newTotal = parseAmount(registration.totalPrice) + addedAmount;
    updatedRegistration = await eventItemRegistrationRepository.update(registrationId, { totalPrice: String(newTotal) });
    await registrationLedgerRepository.create({
      eventId: registration.eventId,
      participantId: registrationId,
      email: registration.contactEmail,
      type: 'edited',
      amount: String(addedAmount),
      note: `Walk-in attendee added at check-in${input.name ? ` (${input.name})` : ''} — $${addedAmount.toFixed(2)} due, collect offline`,
    });
  }

  logActivity({
    userEmail: registration.contactEmail,
    action: 'update',
    entityType: 'Check-in',
    entityId: registrationId,
    entityLabel: input.name || registration.contactName,
    description: 'Walk-in attendee added at check-in',
  });

  return { participant, registration: updatedRegistration };
}

/**
 * "Check in as a walk-in" — for someone with NO prior registration at all,
 * as opposed to addWalkInAttendee (which grows an existing one). Attendees
 * showing up unannounced are allowed; this creates a real registration on
 * the spot via the normal createItemsRegistration path — so it gets the
 * same pricing/capacity/ledger treatment as any other registration — then
 * immediately checks its one participant in, since the whole point of this
 * flow IS their check-in. If the event charges for General Attendance, the
 * registration is left unpaid (same offline-reconciliation approach as
 * addWalkInAttendee) for the front desk to settle and reconcile later.
 */
export async function createWalkInRegistration(eventId: string, input: {
  email: string;
  memberId?: string;
  participants: { name: string; age?: string; isParticipant?: boolean }[];
  // Activity entries (e.g. a walk-in competing in "Maths") a staff member
  // or the registrant chose at the door — optional, same shape the full
  // register flow sends. Each entry's participants must already appear in
  // `participants` above flagged isParticipant: true (see resolveSelections'
  // eligibleParticipantNames), same rule the register flow enforces.
  itemSelections?: ItemSelectionInput[];
  // Answers to the General Attendance item's own custom fields — kept
  // separate from itemSelections because the GA row's quantity below is
  // always server-derived from participants.length, never client-supplied.
  gaCustomFieldResponses?: Record<string, unknown>;
  paymentStatus?: string;
  paymentMethod?: string;
  transactionId?: string;
  membershipRenewal?: MembershipRenewalInput;
}) {
  const event = await requireItemsEvent(eventId);
  if (event.allowWalkInCheckin === 'false') throw new WalkInNotAllowedError();
  const catalog = parseItemCatalog(event.items);
  const gaItem = catalog.items.find((it) => it.isGeneralAttendance && it.enabled);
  const contactName = input.participants[0]?.name || '';

  const registration = await createItemsRegistration(eventId, {
    memberId: input.memberId || '',
    registrantType: 'Walk-in',
    attendeeCount: input.participants.length,
    contactName,
    contactEmail: input.email,
    participants: input.participants,
    // Quantity mirrors the register flow's GA tile: one unit per named
    // attendee — pricing (member vs guest, per-person vs flat) is computed
    // server-side in createItemsRegistration, same as a normal registration.
    // Any Activity entries the walk-in also picked ride alongside it.
    itemSelections: [
      ...(gaItem ? [{ itemId: gaItem.id, quantity: input.participants.length, customFieldResponses: input.gaCustomFieldResponses }] : []),
      ...(input.itemSelections || []),
    ],
    paymentStatus: input.paymentStatus || '',
    paymentMethod: input.paymentMethod || '',
    transactionId: input.transactionId || '',
    membershipRenewal: input.membershipRenewal,
    // Still never REQUIRED for a walk-in (see function doc above) even when
    // one was voluntarily picked — must not be blocked by
    // assertActivitySelected when the event has Activities but this walk-in
    // chose none.
    skipActivityRequirement: true,
  });
  if (!registration) throw new NotFoundError('Registration');

  // Check every named attendee in immediately — a walk-in is, by
  // definition, checking in right now, not just registering. The renewal
  // gate (if any) was already satisfied by createItemsRegistration above —
  // skip re-running it here to avoid demanding a second renewal payment.
  const participants = await eventRegistrationParticipantRepository.findByRegistrationId(registration.id);
  for (const participant of participants) {
    await checkinItemsParticipant(registration.id, participant.id, { skipMembershipCheck: true });
  }

  const record = await eventItemRegistrationRepository.findById(registration.id);
  return record ? { ...record, participants: await eventRegistrationParticipantRepository.findByRegistrationId(registration.id) } : record;
}

// ========================================
// Activity-entry participant assigned fields
// ========================================

// Staff-only, freeform per-participant data scoped to ONE Activity entry
// (competition room, score/percentile, ...) — see ItemConfig.participantFieldDefs.
// Distinct from updateItemsParticipantAssignedFields (the General Attendance
// roster's event-wide fields): an Activity participant has no stable DB row
// of their own (they're a {name, fields} object inside this selection's
// participantNames JSON array), so values live alongside that object
// instead, keyed by array position.
export async function updateItemSelectionParticipantAssignedFields(
  eventId: string,
  registrationId: string,
  itemSelectionId: string,
  participantIndex: number,
  assignedFields: Record<string, unknown>,
): Promise<Record<string, string>> {
  const registration = await eventItemRegistrationRepository.findById(registrationId);
  if (!registration || registration.eventId !== eventId) throw new NotFoundError('Registration');

  const selection = await eventRegistrationItemSelectionRepository.findById(itemSelectionId);
  if (!selection || selection.registrationId !== registrationId) throw new NotFoundError('Item selection');

  let participants: { name: string; fields?: Record<string, string>; assignedFields?: Record<string, unknown> }[] = [];
  try { participants = selection.participantNames ? JSON.parse(selection.participantNames) : []; } catch { /* ignore malformed */ }
  if (participantIndex < 0 || participantIndex >= participants.length) throw new NotFoundError('Participant');

  participants[participantIndex] = { ...participants[participantIndex], assignedFields };

  return eventRegistrationItemSelectionRepository.update(itemSelectionId, { participantNames: participants });
}

// Bulk variant for the Activity Fields Sheet upload — one request for the
// whole sheet instead of one PATCH per row, same reasoning as
// bulkUpdateItemsParticipantAssignedFields (the GA-roster equivalent): a
// sizable event's Activity rosters would otherwise fire enough requests in
// a few seconds to trip the per-IP rate limiter in middleware.ts. Per-row
// failures don't abort the rest of the sheet — collected and reported back.
export async function bulkUpdateItemSelectionParticipantAssignedFields(
  eventId: string,
  updates: { registrationId: string; itemSelectionId: string; participantIndex: number; assignedFields: Record<string, unknown> }[],
): Promise<{ updated: number; errors: { itemSelectionId: string; participantIndex: number; error: string }[] }> {
  let updated = 0;
  const errors: { itemSelectionId: string; participantIndex: number; error: string }[] = [];
  for (const u of updates) {
    try {
      await updateItemSelectionParticipantAssignedFields(eventId, u.registrationId, u.itemSelectionId, u.participantIndex, u.assignedFields);
      updated++;
    } catch (e) {
      errors.push({ itemSelectionId: u.itemSelectionId, participantIndex: u.participantIndex, error: e instanceof Error ? e.message : 'Failed to update' });
    }
  }
  return { updated, errors };
}

// ========================================
// Cancellation & refunds
// ========================================

export async function cancelItemSelection(registrationId: string, itemSelectionId: string, opts: { reason?: string; sendEmail?: boolean }): Promise<{ selection: Record<string, string>; outcome: RefundOutcome }> {
  const registration = await eventItemRegistrationRepository.findById(registrationId);
  if (!registration) throw new NotFoundError('Registration');
  const selection = await eventRegistrationItemSelectionRepository.findById(itemSelectionId);
  if (!selection || selection.registrationId !== registrationId) throw new NotFoundError('Item selection');
  if (selection.status === 'cancelled') return { selection, outcome: { status: 'none' } };

  const event = await eventRepository.findById(registration.eventId);
  const amount = parseAmount(selection.priceCharged);
  const registrationFeatures = resolveRegistrationFeatures(event || {});
  const reason = opts.reason || `Item cancelled: ${selection.itemName}`;
  // Same entry-type suffix + named participants formatting the other
  // registration emails use, instead of the bare stored itemName.
  const catalog = event ? parseItemCatalog(event.items) : null;
  const catalogItem = catalog?.items.find((it) => it.id === selection.itemId);
  const entryType = catalogItem?.isActivity ? resolveEntryType(catalogItem, selection.entryTypeKey) : undefined;
  const cancelledItemLabel = entryType ? `${selection.itemName} (${entryType.label})` : selection.itemName;
  let cancelledItemParticipants: string[] | undefined;
  if (catalogItem?.isActivity && selection.participantNames) {
    try {
      const parsed: { name: string }[] = JSON.parse(selection.participantNames);
      cancelledItemParticipants = parsed.filter((p) => p.name?.trim()).map((p) => p.name);
    } catch { /* malformed participantNames JSON — omit the sub-list, label still shows */ }
  }

  const outcome = await refundRegistrationPayment({
    participantId: registrationId,
    eventId: registration.eventId,
    eventName: event?.name || '',
    participantName: registration.contactName,
    participantEmail: registration.contactEmail,
    amount: String(amount),
    reason,
    autoRefundEnabled: registrationFeatures.cancelRefundEnabled,
    fallbackMethod: registration.paymentMethod,
    fallbackTransactionId: registration.transactionId,
    fallbackAmount: registration.totalPrice,
  });

  const refundedAmount = outcome.status === 'refunded' ? outcome.refundedAmount : outcome.status === 'partial' ? outcome.refundedAmount : 0;

  const updated = await eventRegistrationItemSelectionRepository.update(itemSelectionId, {
    status: 'cancelled',
    cancelledAt: new Date().toISOString(),
    refundedAmount: String(refundedAmount),
  });

  const newTotal = Math.max(0, parseAmount(registration.totalPrice) - amount);
  await eventItemRegistrationRepository.update(registrationId, { totalPrice: String(newTotal) });

  logActivity({
    userEmail: registration.contactEmail,
    action: 'update',
    entityType: 'ItemsRegistration',
    entityId: registrationId,
    entityLabel: registration.contactName,
    description: `Cancelled item "${selection.itemName}" ($${amount.toFixed(2)})`,
  });

  if (opts.sendEmail !== false && event) {
    const itemRefundMessage = amount > 0 ? describeRefundOutcome(outcome, 'This item') : undefined;
    try {
      const emailHtml = buildItemsRegistrationEmail({
        type: 'item_cancelled',
        eventName: event.name,
        eventDate: event.date,
        contactName: registration.contactName,
        registrationStatus: registration.registrationStatus,
        attendeeCount: parseInt(registration.attendeeCount || '1', 10),
        items: [{ label: cancelledItemLabel, amount, participants: cancelledItemParticipants }],
        priceBreakdown: { lineItems: [], discounts: [], total: 0 },
        paymentStatus: registration.paymentStatus,
        paymentMethod: registration.paymentMethod,
        refundMessage: itemRefundMessage,
        eventHomeUrl: `${getAppUrl()}/events/${registration.eventId}/home`,
      });
      await sendEmail([registration.contactEmail], `Item Cancelled: ${event.name}`, emailHtml, 'system');
    } catch (err) {
      Sentry.captureException(err, { extra: { context: 'Item cancellation email failed', registrationId, itemSelectionId } });
    }

    await sendAdminAlert({
      action: 'item_cancelled',
      eventCategory: event.category || '',
      eventName: event.name,
      eventDate: event.date,
      contactName: registration.contactName,
      contactEmail: registration.contactEmail,
      contactPhone: registration.contactPhone,
      registrationStatus: registration.registrationStatus,
      attendeeCount: parseInt(registration.attendeeCount || '1', 10),
      items: [{ label: cancelledItemLabel, amount, participants: cancelledItemParticipants }],
      totalPrice: newTotal,
      paymentStatus: registration.paymentStatus,
      paymentMethod: registration.paymentMethod,
      refundMessage: itemRefundMessage,
      registrationId,
    });
  }

  return { selection: updated, outcome };
}

export async function cancelItemsRegistrationWithRefund(registrationId: string, opts: { reason?: string; isAdminOrCommittee?: boolean }) {
  const registration = await eventItemRegistrationRepository.findById(registrationId);
  if (!registration) throw new NotFoundError('Registration');

  // "Can Cancel" — never restricts admin/committee-initiated cancellation,
  // only a registrant cancelling their own registration (see cancelItemSelection,
  // which stays admin-only at the route level and is never reached by a
  // self-service caller directly).
  const event = await eventRepository.findById(registration.eventId);
  if (!opts.isAdminOrCommittee && !resolveRegistrationFeatures(event || {}).selfServiceCancelEnabled) {
    throw new SelfServiceCancelDisabledError();
  }

  if (!opts.isAdminOrCommittee) {
    const existingParticipants = await eventRegistrationParticipantRepository.findByRegistrationId(registrationId);
    if (isRegistrationFullyCheckedIn(existingParticipants)) {
      throw new AlreadyCheckedInError();
    }
  }

  const activeSelections = (await eventRegistrationItemSelectionRepository.findByRegistrationId(registrationId))
    .filter((s) => s.status !== 'cancelled');
  const catalog = event ? parseItemCatalog(event.items) : null;

  // Refund what was actually charged — registration.totalPrice, which is
  // already net of any registration-level discount (sibling/multi-event/
  // early-bird) — rather than summing each selection's own priceCharged.
  // Those are each pre-discount, so summing them overstates what's owed by
  // exactly the discount amount; that phantom remainder had nothing to
  // refund it against and was wrongly reported as needing a manual refund
  // from the treasurer.
  const paidAmount = registration.paymentStatus === 'paid' ? parseAmount(registration.totalPrice) : 0;
  const now = new Date().toISOString();
  let outcome: RefundOutcome = { status: 'none' };
  if (paidAmount > 0) {
    outcome = await refundRegistrationPayment({
      participantId: registrationId,
      eventId: registration.eventId,
      eventName: event?.name || '',
      participantName: registration.contactName,
      participantEmail: registration.contactEmail,
      amount: String(paidAmount),
      reason: opts.reason || 'Registration cancelled',
      autoRefundEnabled: resolveRegistrationFeatures(event || {}).cancelRefundEnabled,
      fallbackMethod: registration.paymentMethod,
      fallbackTransactionId: registration.transactionId,
      fallbackAmount: registration.totalPrice,
    });
  }
  const refundedTotal = outcome.status === 'refunded' || outcome.status === 'partial' ? outcome.refundedAmount : 0;
  // totalPriceCharged (pre-discount) is only used to split the one combined
  // refund back across each selection's own refundedAmount, proportional to
  // its share of the cart — informational per-row bookkeeping, not what's
  // actually requested from the provider above.
  const totalPriceCharged = activeSelections.reduce((sum, s) => sum + parseAmount(s.priceCharged), 0);

  const cancelledItems: ItemsEmailLineItem[] = [];
  for (const sel of activeSelections) {
    const selAmount = parseAmount(sel.priceCharged);
    const share = totalPriceCharged > 0 ? refundedTotal * (selAmount / totalPriceCharged) : 0;
    await eventRegistrationItemSelectionRepository.update(sel.id, {
      status: 'cancelled',
      cancelledAt: now,
      refundedAmount: String(share),
    });
    // Match the label/participants formatting used by the create/update
    // emails (entry-type suffix + named participants) instead of the bare
    // stored itemName — a raw "science"/"science" pair with no indication
    // of who each $25 belongs to reads as a mystery duplicate line.
    const item = catalog?.items.find((it) => it.id === sel.itemId);
    // A $0 General Attendance row is noise here too (see createItemsRegistration) —
    // who attended is already covered by the "Attendees" section above it.
    if (item?.isGeneralAttendance && selAmount === 0) continue;
    const entryType = item?.isActivity ? resolveEntryType(item, sel.entryTypeKey) : undefined;
    const label = entryType ? `${sel.itemName} (${entryType.label})` : sel.itemName;
    let participants: string[] | undefined;
    if (item?.isActivity && sel.participantNames) {
      try {
        const parsed: { name: string }[] = JSON.parse(sel.participantNames);
        participants = parsed.filter((p) => p.name?.trim()).map((p) => p.name);
      } catch { /* malformed participantNames JSON — omit the sub-list, label still shows */ }
    }
    cancelledItems.push({ label, amount: selAmount, participants });
  }
  // The breakdown as it stood right before cancellation (subtotal, sibling/
  // multi-event/early-bird discounts) — stored on the registration by the
  // last create/edit — so the cancellation email can show how the refunded
  // total was actually arrived at, same as the create/update emails do.
  let cancelledPriceBreakdown: ItemsEmailPriceBreakdown = { lineItems: [], discounts: [], total: 0 };
  try {
    const parsed = registration.priceBreakdown ? JSON.parse(registration.priceBreakdown) : null;
    if (parsed && Array.isArray(parsed.discounts) && parsed.discounts.length > 0) {
      cancelledPriceBreakdown = { lineItems: [], discounts: parsed.discounts, total: paidAmount };
    }
  } catch { /* malformed/missing priceBreakdown snapshot — fall back to no discount detail */ }

  const updated = await eventItemRegistrationRepository.update(registrationId, {
    registrationStatus: 'cancelled',
    totalPrice: '0',
  });

  logActivity({
    userEmail: registration.contactEmail,
    action: 'update',
    entityType: 'ItemsRegistration',
    entityId: registrationId,
    entityLabel: registration.contactName,
    description: 'Cancelled entire registration',
  });

  if (event) {
    const cancelRefundMessage = paidAmount > 0 ? describeRefundOutcome(outcome, 'Your registration') : undefined;
    try {
      const emailHtml = buildItemsRegistrationEmail({
        type: 'cancelled',
        eventName: event.name,
        eventDate: event.date,
        contactName: registration.contactName,
        registrationStatus: 'cancelled',
        attendeeCount: parseInt(registration.attendeeCount || '1', 10),
        items: cancelledItems,
        priceBreakdown: cancelledPriceBreakdown,
        paymentStatus: registration.paymentStatus,
        paymentMethod: registration.paymentMethod,
        refundMessage: cancelRefundMessage,
        eventHomeUrl: `${getAppUrl()}/events/${registration.eventId}/home`,
      });
      await sendEmail([registration.contactEmail], `Registration Cancelled: ${event.name}`, emailHtml, 'system');
    } catch (err) {
      Sentry.captureException(err, { extra: { context: 'Registration cancellation email failed', registrationId } });
    }

    await sendAdminAlert({
      action: 'cancelled',
      eventCategory: event.category || '',
      eventName: event.name,
      eventDate: event.date,
      contactName: registration.contactName,
      contactEmail: registration.contactEmail,
      contactPhone: registration.contactPhone,
      registrationStatus: 'cancelled',
      attendeeCount: parseInt(registration.attendeeCount || '1', 10),
      items: cancelledItems,
      totalPrice: paidAmount,
      paymentStatus: registration.paymentStatus,
      paymentMethod: registration.paymentMethod,
      refundMessage: cancelRefundMessage,
      registrationId,
    });
  }

  return { registration: updated, outcomes: [outcome] };
}

export const eventItemsService = {
  getItemsEventPublicDetail,
  createItemsRegistration,
  updateItemsRegistration,
  getItemsRegistrationsForEvent,
  checkinItemsParticipant,
  addWalkInAttendee,
  createWalkInRegistration,
  cancelItemSelection,
  cancelItemsRegistrationWithRefund,
};
