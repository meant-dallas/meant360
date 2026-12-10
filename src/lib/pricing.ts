import type { PricingRules, DiscountRules, MemberPricingModel, PriceBreakdown, PriceLineItem, ActivityConfig, ActivityPricingMode, ActivityRegistration, ItemPricingMode } from '@/types';

export const DEFAULT_PRICING_RULES: PricingRules = {
  enabled: false,
  memberPricingModel: 'family',
  memberFamilyPrice: 0,
  memberAdultPrice: 0,
  memberKidPrice: 0,
  memberKidFreeUnderAge: 5,
  memberKidMaxAge: 17,
  guestAdultPrice: 0,
  guestKidPrice: 0,
  guestKidFreeUnderAge: 5,
  guestKidMaxAge: 17,
  siblingDiscount: { enabled: false, type: 'flat', value: 0 },
  multiEventDiscount: { enabled: false, minEvents: 2, type: 'flat', value: 0 },
  earlyBirdDiscount: { enabled: false, type: 'flat', value: 0, endDate: '' },
};

export function parsePricingRules(json: string): PricingRules {
  if (!json) return { ...DEFAULT_PRICING_RULES };
  try {
    const parsed = JSON.parse(json);

    // Backward-compatible migration from old format
    if ('model' in parsed || 'memberPrice' in parsed || 'guestPrice' in parsed) {
      const oldModel: string = parsed.model || 'per_family';
      const memberPricingModel: MemberPricingModel =
        oldModel === 'per_family' ? 'family' : 'individual';

      const memberPrice = parsed.memberPrice ?? 0;
      const guestPrice = parsed.guestPrice ?? 0;
      const kidPrice = parsed.kidPrice ?? 0;
      const kidsFreeUnderAge = parsed.kidsFreeUnderAge ?? 5;

      const migrated: PricingRules = {
        enabled: parsed.enabled ?? false,
        memberPricingModel,
        memberFamilyPrice: memberPrice,
        memberAdultPrice: memberPrice,
        memberKidPrice: kidPrice,
        memberKidFreeUnderAge: kidsFreeUnderAge,
        memberKidMaxAge: 17,
        guestAdultPrice: guestPrice,
        guestKidPrice: kidPrice,
        guestKidFreeUnderAge: kidsFreeUnderAge,
        guestKidMaxAge: 17,
        siblingDiscount: parsed.siblingDiscount
          ? { enabled: parsed.siblingDiscount.enabled, type: parsed.siblingDiscount.type, value: parsed.siblingDiscount.value }
          : DEFAULT_PRICING_RULES.siblingDiscount,
        multiEventDiscount: parsed.multiEventDiscount ?? DEFAULT_PRICING_RULES.multiEventDiscount,
        earlyBirdDiscount: parsed.earlyBirdDiscount ?? DEFAULT_PRICING_RULES.earlyBirdDiscount,
      };

      // If old model was 'free', disable pricing
      if (oldModel === 'free') {
        migrated.enabled = false;
      }

      return migrated;
    }

    // New format — merge with defaults
    return {
      ...DEFAULT_PRICING_RULES,
      ...parsed,
      siblingDiscount: parsed.siblingDiscount ?? DEFAULT_PRICING_RULES.siblingDiscount,
      multiEventDiscount: parsed.multiEventDiscount ?? DEFAULT_PRICING_RULES.multiEventDiscount,
      earlyBirdDiscount: parsed.earlyBirdDiscount ?? DEFAULT_PRICING_RULES.earlyBirdDiscount,
    };
  } catch {
    return { ...DEFAULT_PRICING_RULES };
  }
}

interface CalculatePriceInput {
  pricingRules: PricingRules;
  type: 'Member' | 'Guest';
  adults: number;
  freeKids: number;
  paidKids: number;
  otherSubEventCount: number;
  registrationDate?: string; // ISO date (YYYY-MM-DD) for early bird check
}

export function applyDiscount(base: number, type: 'flat' | 'percent', value: number): number {
  if (type === 'percent') {
    return base * (value / 100);
  }
  return value;
}

export function calculatePrice(input: CalculatePriceInput): PriceBreakdown {
  const { pricingRules, type, adults, freeKids, paidKids, otherSubEventCount, registrationDate } = input;

  // If pricing is disabled globally, guests can still have pricing via guest policy
  if (!pricingRules.enabled) {
    if (type === 'Guest' && (pricingRules.guestAdultPrice > 0 || pricingRules.guestKidPrice > 0)) {
      // Fall through to calculate guest pricing
    } else {
      return { lineItems: [], subtotal: 0, discounts: [], total: 0 };
    }
  }

  const lineItems: PriceLineItem[] = [];
  const discounts: PriceLineItem[] = [];

  if (type === 'Member' && pricingRules.memberPricingModel === 'family') {
    // Member family: one flat price
    lineItems.push({ label: 'Family', amount: pricingRules.memberFamilyPrice });
    if (freeKids > 0) {
      lineItems.push({ label: `Kids free (${freeKids})`, amount: 0 });
    }
  } else if (type === 'Member') {
    // Member individual
    if (adults > 0) {
      lineItems.push({ label: `Adults (${adults})`, amount: pricingRules.memberAdultPrice * adults });
    }
    if (paidKids > 0) {
      lineItems.push({ label: `Kids (${paidKids})`, amount: pricingRules.memberKidPrice * paidKids });
    }
    if (freeKids > 0) {
      lineItems.push({ label: `Kids free (${freeKids})`, amount: 0 });
    }
  } else {
    // Guest — always individual
    if (adults > 0) {
      lineItems.push({ label: `Adults (${adults})`, amount: pricingRules.guestAdultPrice * adults });
    }
    if (paidKids > 0) {
      lineItems.push({ label: `Kids (${paidKids})`, amount: pricingRules.guestKidPrice * paidKids });
    }
    if (freeKids > 0) {
      lineItems.push({ label: `Kids free (${freeKids})`, amount: 0 });
    }
  }

  const subtotal = lineItems.reduce((sum, item) => sum + item.amount, 0);

  // Sibling discount: applied to paidKids - 1, not for family model
  const sd = pricingRules.siblingDiscount;
  const isFamilyMember = type === 'Member' && pricingRules.memberPricingModel === 'family';
  if (sd.enabled && !isFamilyMember && paidKids >= 2) {
    const kidPrice = type === 'Member' ? pricingRules.memberKidPrice : pricingRules.guestKidPrice;
    const perKidDiscount = applyDiscount(kidPrice, sd.type, sd.value);
    const additionalKids = paidKids - 1;
    const discount = perKidDiscount * additionalKids;
    discounts.push({
      label: `Sibling discount (${additionalKids} extra kid${additionalKids > 1 ? 's' : ''})`,
      amount: -discount,
    });
  }

  // Multi-event discount: applied to running total (subtotal + sibling discount)
  const med = pricingRules.multiEventDiscount;
  if (med.enabled && otherSubEventCount + 1 >= med.minEvents) {
    const runningTotal = subtotal + discounts.reduce((sum, d) => sum + d.amount, 0);
    const discount = applyDiscount(runningTotal, med.type, med.value);
    discounts.push({
      label: `Multi-event discount (${otherSubEventCount + 1} events)`,
      amount: -discount,
    });
  }

  // Early bird discount: applied to running total if registration is before end date
  const ebd = pricingRules.earlyBirdDiscount;
  if (ebd?.enabled && ebd.endDate) {
    const regDate = registrationDate || new Date().toLocaleDateString('en-CA', { timeZone: 'America/Chicago' });
    if (regDate <= ebd.endDate) {
      const runningTotal = subtotal + discounts.reduce((sum, d) => sum + d.amount, 0);
      const discount = applyDiscount(runningTotal, ebd.type, ebd.value);
      discounts.push({
        label: `Early bird discount (before ${ebd.endDate})`,
        amount: -discount,
      });
    }
  }

  const totalDiscounts = discounts.reduce((sum, d) => sum + d.amount, 0);
  const total = Math.max(0, subtotal + totalDiscounts);

  return { lineItems, subtotal, discounts, total };
}

/**
 * Reconstruct the free/paid kids split from a stored attendeeNames JSON array
 * (format: "Name (age N)" for kid entries appended after the adult entries),
 * classifying each kid against the free-under-age threshold. Used to recompute
 * a registration's canonical price without a separate stored free/paid split.
 *
 * Returns null when the split can't be reliably determined (missing/malformed
 * data, or the number of parsed kid entries doesn't match kidsCount) — callers
 * should treat that as "can't validate" rather than guessing, since a wrong
 * guess here would produce a false-positive price mismatch.
 */
export function deriveKidsSplitFromAttendeeNames(
  attendeeNamesJson: string,
  adultsCount: number,
  kidsCount: number,
  kidFreeAge: number,
): { freeKids: number; paidKids: number } | null {
  if (kidsCount <= 0) return { freeKids: 0, paidKids: 0 };
  if (!attendeeNamesJson) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(attendeeNamesJson);
  } catch {
    return null;
  }
  if (!Array.isArray(parsed)) return null;

  const kidEntries = parsed.slice(adultsCount);
  if (kidEntries.length !== kidsCount) return null;

  let freeKids = 0;
  let paidKids = 0;
  for (const entry of kidEntries) {
    const match = String(entry).match(/\(age\s*(\d+)\)\s*$/);
    if (!match) return null;
    const age = parseInt(match[1], 10);
    if (age <= kidFreeAge) freeKids++;
    else paidKids++;
  }
  return { freeKids, paidKids };
}

export function formatPricingSummary(rules: PricingRules): string {
  if (!rules.enabled) return 'Free';
  if (rules.memberPricingModel === 'family') return `$${rules.memberFamilyPrice}/family`;
  return `$${rules.memberAdultPrice}/adult`;
}

/**
 * Calculate additional activity pricing and merge with base price breakdown.
 * Accepts both old format (string[] of activity IDs) and new format (ActivityRegistration[]).
 * When activityPricingMode is 'per_activity', applies multi-event discount based on
 * the number of priced activities selected.
 */
export function calculateActivityPrice(
  baseBreakdown: PriceBreakdown,
  activities: ActivityConfig[],
  selectedActivities: string[] | ActivityRegistration[],
  activityPricingMode: ActivityPricingMode,
  pricingRules?: PricingRules,
): PriceBreakdown {
  if (activityPricingMode !== 'per_activity' || selectedActivities.length === 0) {
    return baseBreakdown;
  }

  const activityItems: PriceLineItem[] = [];

  // Detect format
  const isNewFormat = typeof selectedActivities[0] === 'object';

  if (isNewFormat) {
    // Group registrations by slotId — each slot is an independent performance registration.
    // Within a slot: first participant pays activity.price, additional pay additionalParticipantPrice.
    const slotEntries = new Map<string, { activity: ActivityConfig; participants: string[] }>();
    const slotOrder: string[] = [];
    for (const reg of selectedActivities as ActivityRegistration[]) {
      const activity = activities.find((a) => a.id === reg.activityId);
      if (!activity || !activity.price || activity.price <= 0) continue;
      const slotKey = reg.slotId || reg.activityId; // fallback for legacy data without slotId
      if (!slotEntries.has(slotKey)) {
        slotEntries.set(slotKey, { activity, participants: [] });
        slotOrder.push(slotKey);
      }
      slotEntries.get(slotKey)!.participants.push(reg.participantName);
    }
    for (const slotKey of slotOrder) {
      const { activity, participants } = slotEntries.get(slotKey)!;
      const basePrice = activity.price!;
      const addlPrice = activity.additionalParticipantPrice ?? basePrice;
      participants.forEach((name, i) => {
        const label = name ? `${activity.name} (${name})` : activity.name;
        activityItems.push({ label, amount: i === 0 ? basePrice : addlPrice });
      });
    }
  } else {
    for (const actId of selectedActivities as string[]) {
      const activity = activities.find((a) => a.id === actId);
      if (activity && activity.price && activity.price > 0) {
        activityItems.push({ label: activity.name, amount: activity.price });
      }
    }
  }

  if (activityItems.length === 0) return baseBreakdown;

  const activityTotal = activityItems.reduce((sum, item) => sum + item.amount, 0);
  const combinedSubtotal = baseBreakdown.subtotal + activityTotal;
  const discounts = [...baseBreakdown.discounts];

  // Multi-activity discount: treat each priced activity as an "event" for multi-event discount
  const pricedActivityCount = activityItems.length;
  const med = pricingRules?.multiEventDiscount;
  if (med?.enabled && pricedActivityCount >= med.minEvents) {
    const runningTotal = combinedSubtotal + discounts.reduce((sum, d) => sum + d.amount, 0);
    const discount = applyDiscount(runningTotal, med.type, med.value);
    discounts.push({
      label: `Multi-activity discount (${pricedActivityCount} activities)`,
      amount: -discount,
    });
  }

  const totalDiscounts = discounts.reduce((sum, d) => sum + d.amount, 0);

  return {
    lineItems: [...baseBreakdown.lineItems, ...activityItems],
    subtotal: combinedSubtotal,
    discounts,
    total: Math.max(0, combinedSubtotal + totalDiscounts),
  };
}

export interface ItemPriceInput {
  itemId: string;
  itemName: string;
  pricingMode: ItemPricingMode;
  unitPrice: number; // member or guest price, already resolved by the caller
  quantity: number;
  amount: number; // pre-discount charge for this selection (unitPrice, or unitPrice * quantity for non-flat modes)
  isGeneralAttendance?: boolean;
  /**
   * Which EntryTypeConfig this selection is (Activity items only). Two entry
   * types on the SAME catalog item (e.g. "Olympiad"'s Maths vs Science) are
   * different activities for discount purposes, same as two different
   * catalog items — so sibling/multi-event grouping below keys on
   * itemId+entryTypeKey, not itemId alone.
   */
  entryTypeKey?: string;
  /**
   * Named people this selection charges for (Activity entries only). Drives
   * both discount checks below — omit for Standard items with no roster:
   * they're excluded from sibling/multi-event (we can't tell if N units are
   * N different people or one person buying N), but still ride along in the
   * discounted running total once one of the two discounts applies.
   */
  participantNames?: string[];
}

/**
 * Discount-aware total for the generic Items registration model.
 *
 * Sibling and multi-event discounts are mutually exclusive per registration
 * — whichever computes to the larger dollar amount wins — and both are
 * detected from participant identity rather than raw row/quantity counts:
 * - Sibling: 2+ *different* named people appear anywhere in the registration,
 *   regardless of which item(s) each is on (e.g. Child 1 doing "Maths" and
 *   Child 2 doing "Science" still qualifies). Each person's total is the sum
 *   of their per-person price across every eligible selection they appear
 *   on. The offer is a single discount per registration — it does not grow
 *   with extra siblings — applied once to the 2nd-highest-paying person's
 *   total; the highest payer and any 3rd+ sibling still pay full price.
 * - Multi-event: one named person entered across 2+ *different* catalog
 *   items (e.g. Child 1 doing "Maths" and "Science"). Applies as a percent/
 *   flat cut of the whole running total, same as before.
 * General Attendance never feeds either check (it's plain attendance, not
 * "an activity" to stack against) but remains early-bird eligible.
 * Early bird always stacks on top of whichever of the two (if either) won.
 */
// A flat-priced item is always exactly one unit, so quantity never applies
// to it — only per_unit/per_participant items multiply, and only when more
// than one unit was actually selected. Shared by every place that recaps a
// selection (price breakdown, on-page "what you submitted" summaries, and
// the confirmation email) so they all agree on the same "(xN)" format.
export function itemLabelWithQuantity(itemName: string, quantity: number, pricingMode: ItemPricingMode | string): string {
  return quantity > 1 && pricingMode !== 'flat' ? `${itemName} (x${quantity})` : itemName;
}

/**
 * A selection that may waive General Attendance for its named participants
 * — the minimal shape both the client (live cart preview) and the server
 * (authoritative recompute on submit) can build from their own selection
 * types, so the two sides can never drift apart on WHICH names are waived.
 */
export interface GeneralAttendanceWaiverInput {
  isActivity?: boolean;
  waivesGeneralAttendance?: boolean;
  participantNames?: string[];
}

/**
 * Every distinct (trimmed, case-insensitive) name appearing on a selection
 * whose item is an Activity marked waivesGeneralAttendance — these people's
 * Activity fee already covers their attendance, so General Attendance must
 * not also charge for them. Used to reduce a per_participant General
 * Attendance item's chargeable headcount; never its raw quantity (capacity/
 * headcount tracking still needs the true attendee count).
 */
export function collectGeneralAttendanceWaivedNames(selections: GeneralAttendanceWaiverInput[]): Set<string> {
  const waived = new Set<string>();
  for (const sel of selections) {
    if (!sel.isActivity || !sel.waivesGeneralAttendance) continue;
    for (const name of sel.participantNames || []) {
      const trimmed = name.trim().toLowerCase();
      if (trimmed) waived.add(trimmed);
    }
  }
  return waived;
}

export interface RosterChargeInput {
  name: string;
  age?: string;
}

// A blank/unparseable age is always treated as above the threshold
// (chargeable) — age is optional on the roster, so we'd rather bill-then-
// reconcile than silently waive someone who just didn't fill one in.
function isAboveChargeAgeThreshold(age: string | undefined, chargeAboveAge: number | undefined): boolean {
  if (chargeAboveAge === undefined) return true;
  const parsed = parseInt((age || '').trim(), 10);
  return isNaN(parsed) || parsed > chargeAboveAge;
}

/**
 * How many of `roster` are chargeable for a per_participant General
 * Attendance item — not in `waivedNames` (an Activity entry already covers
 * their attendance) AND, if `chargeAboveAge` is set, older than that age.
 * Blank names are never counted (mirrors every other roster-counting site
 * in the app).
 */
export function countUnwaivedRosterNames(roster: RosterChargeInput[], waivedNames: Set<string>, chargeAboveAge?: number): number {
  let count = 0;
  for (const p of roster) {
    const trimmed = p.name.trim().toLowerCase();
    if (!trimmed || waivedNames.has(trimmed)) continue;
    if (isAboveChargeAgeThreshold(p.age, chargeAboveAge)) count++;
  }
  return count;
}

export function calculateItemsPrice(
  selections: ItemPriceInput[],
  discountRules: DiscountRules,
  registrationDate?: string,
): PriceBreakdown {
  const lineItems: PriceLineItem[] = [];
  for (const sel of selections) {
    // A General Attendance line with nothing to charge (free event, or every
    // roster name waived by a paid Activity below) is just noise in the
    // summary — Activity lines and discounts still explain the $0 on their
    // own, so there's nothing this row would add.
    if (sel.isGeneralAttendance && sel.amount === 0) continue;
    const label = itemLabelWithQuantity(sel.itemName, sel.quantity, sel.pricingMode);
    // Named people this selection charges for (Activity entries only) — shown
    // as a sub-list under the label so e.g. a Group entry's row names every
    // performer it covers, not just a bare headcount.
    const participants = (sel.participantNames || []).map((n) => n.trim()).filter(Boolean);
    lineItems.push({ label, amount: sel.amount, ...(participants.length > 0 ? { participants } : {}) });
  }

  const subtotal = lineItems.reduce((sum, item) => sum + item.amount, 0);
  const discounts: PriceLineItem[] = [];

  // Only named, priced, non-GA selections carry enough identity to feed
  // sibling/multi-event detection.
  const eligible = selections.filter(
    (s) => !s.isGeneralAttendance && s.amount > 0 && s.participantNames && s.participantNames.length > 0
  );

  // --- Sibling candidate: 2+ distinct people anywhere in the registration ---
  const sd = discountRules.siblingDiscount;
  let siblingAmount = 0;
  const siblingLines: PriceLineItem[] = [];
  if (sd.enabled) {
    // Each person's total is the sum of their per-person price across every
    // eligible selection they appear on, regardless of item — a sibling
    // doing "Maths" and another sibling doing "Science" both count. Dedupe
    // names within a single selection first (a data-entry slip naming the
    // same person twice on one row isn't a second sibling), but still sum
    // a person's price across *different* selections, since that's just
    // their total cost for the registration.
    const byName = new Map<string, number>();
    for (const sel of eligible) {
      const names = sel.participantNames!;
      const perPersonPrice = names.length > 0 ? sel.amount / names.length : sel.amount;
      const distinctInSel = new Set(names.map((n) => n.trim().toLowerCase()).filter(Boolean));
      for (const key of Array.from(distinctInSel)) {
        byName.set(key, (byName.get(key) ?? 0) + perPersonPrice);
      }
    }
    if (byName.size >= 2) {
      // The offer is one discount per registration, not one per extra
      // sibling — it applies once, to the 2nd-highest-paying person's
      // total, however many siblings beyond that are also entered.
      const amounts = Array.from(byName.values()).sort((a, b) => b - a);
      const amount = applyDiscount(amounts[1], sd.type, sd.value);
      if (amount > 0) {
        siblingAmount = amount;
        siblingLines.push({ label: 'Sibling discount', amount: -amount });
      }
    }
  }

  // --- Multi-event candidate: one person spread across 2+ different items ---
  const med = discountRules.multiEventDiscount;
  let multiEventAmount = 0;
  let multiEventLine: PriceLineItem | null = null;
  if (med.enabled) {
    const itemsByPerson = new Map<string, Set<string>>();
    for (const sel of eligible) {
      for (const name of sel.participantNames!) {
        const key = name.trim().toLowerCase();
        if (!key) continue;
        const groupKey = sel.entryTypeKey ? `${sel.itemId}::${sel.entryTypeKey}` : sel.itemId;
        const set = itemsByPerson.get(key) || new Set<string>();
        set.add(groupKey);
        itemsByPerson.set(key, set);
      }
    }
    const maxEventsForOnePerson = Math.max(0, ...Array.from(itemsByPerson.values()).map((set) => set.size));
    if (maxEventsForOnePerson >= med.minEvents) {
      const discount = applyDiscount(subtotal, med.type, med.value);
      if (discount > 0) {
        multiEventAmount = discount;
        multiEventLine = { label: 'Multi-event discount', amount: -discount };
      }
    }
  }

  // --- Mutually exclusive: whichever discount is bigger wins ---
  if (siblingAmount > 0 && siblingAmount >= multiEventAmount) {
    discounts.push(...siblingLines);
  } else if (multiEventLine) {
    discounts.push(multiEventLine);
  }

  // Early bird discount: applied to running total if registration is before end date.
  // Always independent — stacks on top of whichever (if either) discount above won,
  // and applies even to registrations with no activities at all (General Attendance only).
  const ebd = discountRules.earlyBirdDiscount;
  if (ebd?.enabled && ebd.endDate) {
    const regDate = registrationDate || new Date().toLocaleDateString('en-CA', { timeZone: 'America/Chicago' });
    if (regDate <= ebd.endDate) {
      const runningTotal = subtotal + discounts.reduce((sum, d) => sum + d.amount, 0);
      const discount = applyDiscount(runningTotal, ebd.type, ebd.value);
      discounts.push({
        label: `Early bird discount (before ${ebd.endDate})`,
        amount: -discount,
      });
    }
  }

  const totalDiscounts = discounts.reduce((sum, d) => sum + d.amount, 0);
  const total = Math.max(0, subtotal + totalDiscounts);

  return { lineItems, subtotal, discounts, total };
}
