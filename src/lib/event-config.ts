import type { FormFieldConfig, ActivityConfig, ActivityPricingMode, ActivityMode, GuestPolicy, ActivityRegistration, EventPaymentConfig, ItemConfig, ItemCatalog, ItemsTerminology, RegistrantType, ParticipantFieldConfig } from '@/types';
import { DEFAULT_PRICING_RULES } from '@/lib/pricing';

// ========================================
// Event Configuration JSON Helpers
// ========================================

export const DEFAULT_GUEST_POLICY: GuestPolicy = {
  allowGuests: true,
  guestAction: 'pay_fee',
  guestMessage: '',
  allowGuestActivities: true,
};

export function parseGuestPolicy(json: string): GuestPolicy {
  if (!json) return { ...DEFAULT_GUEST_POLICY };
  try {
    const parsed = JSON.parse(json);
    return { ...DEFAULT_GUEST_POLICY, ...parsed };
  } catch {
    return { ...DEFAULT_GUEST_POLICY };
  }
}

export function parseFormConfig(json: string): FormFieldConfig[] {
  if (!json) return [];
  try {
    const parsed = JSON.parse(json);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function parseParticipantFields(json: string): ParticipantFieldConfig[] {
  if (!json) return [];
  try {
    const parsed = JSON.parse(json);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function parseActivities(json: string): ActivityConfig[] {
  if (!json) return [];
  try {
    const parsed = JSON.parse(json);
    // New wrapper format: { maxSlots?: number, items: ActivityConfig[] }
    if (parsed && !Array.isArray(parsed) && Array.isArray(parsed.items)) return parsed.items;
    // Legacy format: ActivityConfig[]
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/** Extract the event-level max performance slots cap from the activities JSON wrapper. */
export function parseActivityMaxSlots(json: string): number | undefined {
  if (!json) return undefined;
  try {
    const parsed = JSON.parse(json);
    if (parsed && !Array.isArray(parsed) && typeof parsed.maxSlots === 'number' && parsed.maxSlots > 0) {
      return parsed.maxSlots;
    }
    return undefined;
  } catch {
    return undefined;
  }
}

/**
 * Extract the event's activity mode from the activities JSON wrapper.
 * Missing/legacy data (bare array, or wrapper without `mode`) defaults to
 * 'performance' — the pre-existing behavior — so old events are unaffected.
 */
export function parseActivityMode(json: string): ActivityMode {
  if (!json) return 'performance';
  try {
    const parsed = JSON.parse(json);
    if (parsed && !Array.isArray(parsed) && parsed.mode === 'ticketed_event') return 'ticketed_event';
    return 'performance';
  } catch {
    return 'performance';
  }
}

/**
 * Serialize activities array + optional event-level maxSlots/mode into a JSON string.
 * Ticketed events never carry a maxSlots cap — Event Capacity (per-adult/per-kid)
 * is their single source of truth — so any stale value is dropped here regardless
 * of what the caller passes, rather than relying on the UI to always clear it.
 */
export function serializeActivities(items: ActivityConfig[], maxSlots?: number, mode?: ActivityMode): string {
  const effectiveMaxSlots = mode === 'ticketed_event' ? undefined : maxSlots;
  const needsWrapper = !!effectiveMaxSlots || (!!mode && mode !== 'performance');
  if (items.length === 0 && !needsWrapper) return '';
  if (needsWrapper) return JSON.stringify({ mode, maxSlots: effectiveMaxSlots, items });
  return JSON.stringify(items);
}

// ========================================
// Generic Item Catalog (registrationModel = 'items')
// ========================================

export const DEFAULT_ITEM_CATALOG: ItemCatalog = {
  registrantTypes: [],
  maxAttendeesPerRegistration: undefined,
  allowGuests: true,
  items: [],
  maxTotalActivitySlots: undefined,
  siblingDiscount: DEFAULT_PRICING_RULES.siblingDiscount,
  multiEventDiscount: DEFAULT_PRICING_RULES.multiEventDiscount,
  earlyBirdDiscount: DEFAULT_PRICING_RULES.earlyBirdDiscount,
  additionalInfoHeading: 'Additional Information',
  additionalInfoSubheading: '',
  activitySelectionRequired: false,
};

export function parseItemCatalog(json: string | null | undefined): ItemCatalog {
  if (!json) return { ...DEFAULT_ITEM_CATALOG };
  try {
    const parsed = JSON.parse(json);
    if (Array.isArray(parsed)) return { ...DEFAULT_ITEM_CATALOG, items: parsed };
    return {
      ...DEFAULT_ITEM_CATALOG,
      ...parsed,
      registrantTypes: Array.isArray(parsed.registrantTypes) ? parsed.registrantTypes : [],
      allowedGuestEmailDomains: Array.isArray(parsed.allowedGuestEmailDomains) ? parsed.allowedGuestEmailDomains : undefined,
      items: Array.isArray(parsed.items) ? parsed.items : [],
      siblingDiscount: parsed.siblingDiscount ?? DEFAULT_ITEM_CATALOG.siblingDiscount,
      multiEventDiscount: parsed.multiEventDiscount ?? DEFAULT_ITEM_CATALOG.multiEventDiscount,
      earlyBirdDiscount: parsed.earlyBirdDiscount ?? DEFAULT_ITEM_CATALOG.earlyBirdDiscount,
      highlightTags: Array.isArray(parsed.highlightTags) ? parsed.highlightTags : undefined,
    };
  } catch {
    return { ...DEFAULT_ITEM_CATALOG };
  }
}

export function serializeItemCatalog(catalog: ItemCatalog): string {
  const hasDiscounts = catalog.siblingDiscount.enabled || catalog.multiEventDiscount.enabled || catalog.earlyBirdDiscount.enabled;
  const hasCustomSectionText = catalog.additionalInfoHeading !== DEFAULT_ITEM_CATALOG.additionalInfoHeading || !!catalog.additionalInfoSubheading;
  const hasTerminology = !!catalog.terminology && Object.values(catalog.terminology).some((v) => !!v);
  const hasGuestDomainRestriction = !!catalog.allowedGuestEmailDomains && catalog.allowedGuestEmailDomains.length > 0;
  const hasEventDetails = !!catalog.venue || !!catalog.eventTime || (!!catalog.highlightTags && catalog.highlightTags.length > 0);
  if (catalog.items.length === 0 && !catalog.maxAttendeesPerRegistration && catalog.allowGuests && catalog.registrantTypes.length === 0 && !hasDiscounts && !hasCustomSectionText && !hasTerminology && !hasGuestDomainRestriction && !catalog.activitySelectionRequired && !hasEventDetails) return '';
  return JSON.stringify(catalog);
}

/**
 * Whether a guest's email is allowed to register/check in for an event with
 * allowedGuestEmailDomains configured. Subdomain-inclusive: an allowed
 * domain of "utd.edu" also matches "student@cs.utd.edu", not just
 * "student@utd.edu". No restriction configured (empty/absent) => always
 * allowed — this only narrows the existing allowGuests gate, it doesn't
 * replace it. Never applied to members, only to the guest path.
 */
export function isAllowedGuestEmail(email: string, allowedDomains: string[] | undefined): boolean {
  if (!allowedDomains || allowedDomains.length === 0) return true;
  const emailDomain = email.toLowerCase().trim().split('@')[1] || '';
  if (!emailDomain) return false;
  return allowedDomains.some((raw) => {
    const domain = raw.trim().toLowerCase();
    if (!domain) return false;
    return emailDomain === domain || emailDomain.endsWith(`.${domain}`);
  });
}

// ========================================
// Items Model Terminology
// ========================================
// Admin-configurable end-user-facing nouns for the items registration model
// (see ItemsTerminology). Most fields default to today's hardcoded English,
// so an event that never opens the "Labels" admin card renders identically
// to before this feature existed — EXCEPT checkinCta/cancelLinkText/
// manageLinkText, which default to '' (blank) on purpose: not every event
// type has a check-in step or a cancellable registration (e.g. a Survey),
// so those three are opt-in — blank means hidden, not "use English text".

export const DEFAULT_ITEMS_TERMINOLOGY: ItemsTerminology = {
  eventTypeNoun: 'Event',
  registrationNoun: 'Registration',
  itemNoun: 'Item',
  itemNounPlural: 'Items',
  activityNoun: 'Activity',
  activityNounPlural: 'Activities',
  entryNoun: 'Entry',
  entryNounPlural: 'Entries',
  participantNoun: 'Participant',
  participantNounPlural: 'Participants',
  attendeeRoleLabel: 'Attendee',
  participantRoleLabel: 'Participant',
  actionVerb: 'Register',
  registerCta: 'Register',
  checkinCta: '',
  cancelLinkText: '',
  manageLinkText: '',
};

export function getItemsTerminology(catalog: Pick<ItemCatalog, 'terminology'>): ItemsTerminology {
  const overrides = catalog.terminology || {};
  const merged = { ...DEFAULT_ITEMS_TERMINOLOGY };
  for (const key of Object.keys(DEFAULT_ITEMS_TERMINOLOGY) as (keyof ItemsTerminology)[]) {
    const value = overrides[key];
    if (value && value.trim()) merged[key] = value.trim();
  }
  return merged;
}

/**
 * Human-facing label derived from the configured registrant types — 'family'
 * is mutually exclusive with 'adult'/'kids' at config time (see
 * RegistrantType), so this never needs to reconcile family + age-gated types
 * together.
 */
export function registrantTypeLabel(types: RegistrantType[]): string {
  if (types.includes('family')) return 'Family Registration';
  const hasAdult = types.includes('adult');
  const hasKids = types.includes('kids');
  if (hasAdult && hasKids) return 'Adult & Kids Registration';
  if (hasAdult) return 'Adult Registration';
  if (hasKids) return 'Kids Registration';
  return 'Individual Registration';
}

/** Convenience for read-only consumers (public catalog, capacity checks) that only need the Item list. */
export function parseItems(json: string | null | undefined): ItemConfig[] {
  return parseItemCatalog(json).items;
}

// ========================================
// Activity Mode Labels
// ========================================
// Centralizes the user-facing copy that differs between 'performance' (named
// performers, chest numbers, co-performers sharing a slot) and 'ticketed_event'
// (one ticket per attendee, priced by tier, no chest numbers) so every screen
// that renders this copy stays in sync.

export interface ActivityLabels {
  sectionTitle: string;
  itemNoun: string;
  itemNounPlural: string;
  registrationNoun: string;
  registrationNounPlural: string;
  participantNoun: string;
  participantNounPlural: string;
  selectPlaceholder: string;
  registrationsTableTitle: string;
  enrollmentLabel: string;
  addButtonLabel: string;
  maxSlotsLabel: string;
  maxSlotsHelp: string;
  showChestNumbers: boolean;
  allowMultiplePerAttendee: boolean;
}

const PERFORMANCE_LABELS: ActivityLabels = {
  sectionTitle: 'Activities',
  itemNoun: 'Activity',
  itemNounPlural: 'Activities',
  registrationNoun: 'Performance',
  registrationNounPlural: 'Performances',
  participantNoun: 'Performer',
  participantNounPlural: 'Performers',
  selectPlaceholder: 'Select performance...',
  registrationsTableTitle: 'Performance Registrations',
  enrollmentLabel: 'Activity Enrollment',
  addButtonLabel: 'Add Activity',
  maxSlotsLabel: 'Max Registrations (Total Slots)',
  maxSlotsHelp: 'Total chest numbers allowed across all activities. Leave blank for unlimited.',
  showChestNumbers: true,
  allowMultiplePerAttendee: true,
};

const TICKETED_EVENT_LABELS: ActivityLabels = {
  sectionTitle: 'Ticket Tiers',
  itemNoun: 'Ticket Tier',
  itemNounPlural: 'Ticket Tiers',
  registrationNoun: 'Ticket',
  registrationNounPlural: 'Tickets',
  participantNoun: 'Attendee',
  participantNounPlural: 'Attendees',
  selectPlaceholder: 'Select ticket tier...',
  registrationsTableTitle: 'Ticket Registrations',
  enrollmentLabel: 'Ticket Sales',
  addButtonLabel: 'Add Ticket Tier',
  maxSlotsLabel: 'Max Tickets (Total)',
  maxSlotsHelp: 'Total tickets allowed across all tiers. Leave blank for unlimited.',
  showChestNumbers: false,
  allowMultiplePerAttendee: false,
};

export function getActivityLabels(mode: ActivityMode): ActivityLabels {
  return mode === 'ticketed_event' ? TICKETED_EVENT_LABELS : PERFORMANCE_LABELS;
}

export function parseActivityPricingMode(value: string): ActivityPricingMode {
  if (value === 'per_activity') return 'per_activity';
  return 'flat';
}

/**
 * Parse activity registrations JSON with backward compatibility for old string[] format.
 */
export function parseActivityRegistrations(json: string): ActivityRegistration[] {
  if (!json) return [];
  try {
    const parsed = JSON.parse(json);
    if (!Array.isArray(parsed)) return [];
    if (parsed.length === 0) return [];
    // Detect old format: string[] of activity IDs (legacy — each ID gets its own slot)
    if (typeof parsed[0] === 'string') {
      return parsed.map((actId: string, i: number) => ({
        activityId: actId,
        participantName: '',
        slotId: `legacy_${actId}_${i}`,
      }));
    }
    // New format: ActivityRegistration[]
    return parsed;
  } catch {
    return [];
  }
}

// ========================================
// Per-Event Payment Options
// ========================================
// Stored outside the Event table, as a JSON blob in the generic `settings`
// key/value store (key = eventPaymentConfigKey(eventId)) rather than a new
// Prisma column — avoids a migration for a feature with only two fields.

export const DEFAULT_EVENT_PAYMENT_CONFIG: EventPaymentConfig = {
  paypalEnabled: true,
  zelleEnabled: false,
};

export function eventPaymentConfigKey(eventId: string): string {
  return `event_payment_config_${eventId}`;
}

export function parseEventPaymentConfig(json: string | null | undefined): EventPaymentConfig {
  if (!json) return { ...DEFAULT_EVENT_PAYMENT_CONFIG };
  try {
    const parsed = JSON.parse(json);
    return { ...DEFAULT_EVENT_PAYMENT_CONFIG, ...parsed };
  } catch {
    return { ...DEFAULT_EVENT_PAYMENT_CONFIG };
  }
}

export interface RegistrationFeatureFlags {
  selfServiceEditEnabled: boolean;
  // Whether a registrant can self-service cancel their own registration at
  // all — independent of selfServiceEditEnabled. Never restricts
  // admin/committee-initiated cancellation.
  selfServiceCancelEnabled: boolean;
  // Whether a self-service cancellation attempts an automatic provider
  // refund (PayPal/Square) vs. always routing to manual/treasurer handling.
  // Does not gate whether cancellation itself is permitted.
  cancelRefundEnabled: boolean;
  // Whether this event tracks pickup/checkout after check-in — see
  // Event.checkoutEnabled.
  checkoutEnabled: boolean;
  // Whether staff can check in someone with NO prior registration at all
  // ("Check In as Walk-in" on the not_found step) and create+pay for a
  // brand-new registration on the spot. Unlike the other flags here, this
  // one defaults ON (blank/undefined = true) — walk-ins have always been
  // allowed, so only an explicit 'false' turns them off, e.g. for a
  // capacity-sensitive event that requires pre-registration. Does NOT
  // affect "Add walk-in" on an already-found registration — that only
  // grows an existing party's headcount, not creates a new one.
  allowWalkInCheckin: boolean;
}

/**
 * Resolve the self-service edit / cancel / refund / checkout / walk-in
 * feature flags for an event. Plain per-event booleans — off unless the
 * admin form has explicitly saved `'true'` for this event (same pattern as
 * registrationOpen/showOnPortal), except allowWalkInCheckin which is on
 * unless explicitly saved `'false'` (see field doc above).
 */
export function resolveRegistrationFeatures(event: {
  selfServiceEditEnabled?: string;
  selfServiceCancelEnabled?: string;
  cancelRefundEnabled?: string;
  checkoutEnabled?: string;
  allowWalkInCheckin?: string;
}): RegistrationFeatureFlags {
  return {
    selfServiceEditEnabled: event.selfServiceEditEnabled === 'true',
    selfServiceCancelEnabled: event.selfServiceCancelEnabled === 'true',
    cancelRefundEnabled: event.cancelRefundEnabled === 'true',
    checkoutEnabled: event.checkoutEnabled === 'true',
    allowWalkInCheckin: event.allowWalkInCheckin !== 'false',
  };
}

// "Everyone's here" — once every participant on a registration has checked
// in, editing or cancelling it no longer makes sense (there's nothing left
// to adjust before arrival, and cancelling would refund someone already at
// the event). Shared by the self-service register/portal UI and the
// updateItemsRegistration/cancelItemsRegistrationWithRefund server guards so
// the two can't drift — a registration with zero participants is never
// considered "fully checked in".
export function isRegistrationFullyCheckedIn(participants: { checkedInAt?: string | null }[]): boolean {
  return participants.length > 0 && participants.every((p) => !!p.checkedInAt);
}
