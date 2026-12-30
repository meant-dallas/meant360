import { z } from 'zod';

// ========================================
// Zod Validation Schemas
// ========================================

// --- Reusable Primitives ---

export const nonEmptyString = z.string().min(1, 'Required');
export const optionalString = z.string().optional().default('');
export const email = z.string().email('Invalid email').toLowerCase().trim();
export const optionalEmail = z.string().email('Invalid email').toLowerCase().trim().optional().or(z.literal(''));
export const phone = z.string().optional().default('');
export const amount = z.coerce.number().min(0, 'Amount must be non-negative');
export const dateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD format').optional().default('');
export const id = z.string().min(1, 'ID is required');

// --- Income ---

export const incomeCreateSchema = z.object({
  incomeType: z.enum(['Membership', 'Guest Fee', 'Event Entry', 'Donation', 'Sponsorship', 'Previous Committee', 'Refund', 'Other']).default('Other'),
  eventName: z.string().default(''),
  amount: z.coerce.number({ invalid_type_error: 'Amount is required' }),
  date: z.string().default(''),
  paymentMethod: z.string().default(''),
  payerName: z.string().default(''),
  notes: z.string().default(''),
});

export const incomeUpdateSchema = z.object({
  id: id,
}).passthrough();

// --- Expense ---

export const expenseCreateSchema = z.object({
  expenseType: z.enum(['General', 'Event']).default('General'),
  eventName: z.string().default(''),
  category: z.enum([
    'Admin', 'Venue', 'Catering', 'Decorations', 'Sound & Lighting',
    'Transportation', 'Marketing', 'Insurance', 'Supplies', 'Miscellaneous',
  ]).default('Miscellaneous'),
  description: z.string().default(''),
  amount: amount,
  date: z.string().default(''),
  paidBy: z.string().default('Organization'),
  receiptUrl: z.string().default(''),
  receiptFileId: z.string().default(''),
  notes: z.string().default(''),
  needsReimbursement: z.string().default(''),
});

export const expenseUpdateSchema = z.object({
  id: id,
  reimbStatus: z.enum(['Pending', 'Approved', 'Reimbursed', 'Rejected']).optional(),
  reimbMethod: z.string().optional(),
  reimbAmount: z.coerce.number().optional(),
  approvedBy: z.string().optional(),
  reimbursedDate: z.string().optional(),
}).passthrough();

// --- Member ---

export const memberAddressSchema = z.object({
  street: z.string().default(''),
  street2: z.string().default(''),
  city: z.string().default(''),
  state: z.string().default(''),
  zipCode: z.string().default(''),
  country: z.string().default(''),
});

export const memberSpouseSchema = z.object({
  firstName: z.string().default(''),
  middleName: z.string().default(''),
  lastName: z.string().default(''),
  email: z.string().default(''),
  phone: z.string().default(''),
  nativePlace: z.string().default(''),
  company: z.string().default(''),
  college: z.string().default(''),
  qualifyingDegree: z.string().default(''),
});

export const memberChildSchema = z.object({
  name: z.string().default(''),
  age: z.string().default(''),
  sex: z.string().default(''),
  grade: z.string().default(''),
  dateOfBirth: z.string().default(''),
});

export const memberCreateSchema = z.object({
  firstName: nonEmptyString,
  middleName: z.string().default(''),
  lastName: nonEmptyString,
  email: z.string().default(''),
  phone: z.string().default(''),
  homePhone: z.string().default(''),
  cellPhone: z.string().default(''),
  qualifyingDegree: z.string().default(''),
  nativePlace: z.string().default(''),
  college: z.string().default(''),
  jobTitle: z.string().default(''),
  employer: z.string().default(''),
  specialInterests: z.string().default(''),
  membershipType: z.enum(['Life Member', 'Yearly']).default('Yearly'),
  membershipLevel: z.enum(['Family', 'Individual', 'Student', '']).default(''),
  registrationDate: z.string().default(''),
  renewalDate: z.string().default(''),
  status: z.enum(['Active', 'Not Renewed', 'Expired']).default('Active'),
  notes: z.string().default(''),
  // Nested objects for related data
  address: memberAddressSchema.optional(),
  spouse: memberSpouseSchema.optional(),
  children: z.array(memberChildSchema).optional().default([]),
  membershipYears: z.array(z.object({
    year: z.string(),
    status: z.string().default('Active'),
  })).optional().default([]),
  payments: z.array(z.object({
    product: z.string().default(''),
    amount: z.string().default(''),
    payerName: z.string().default(''),
    payerEmail: z.string().default(''),
    transactionId: z.string().default(''),
  })).optional().default([]),
  sponsor: z.object({
    name: z.string().default(''),
    email: z.string().default(''),
    phone: z.string().default(''),
  }).optional(),
});

export const memberUpdateSchema = z.object({
  id: id,
}).passthrough();

// --- Guest ---

export const guestCreateSchema = z.object({
  name: nonEmptyString,
  email: z.string().default(''),
  phone: z.string().default(''),
  city: z.string().default(''),
  referredBy: z.string().default(''),
  eventsAttended: z.coerce.number().default(0),
  lastEventDate: z.string().default(''),
});

export const guestUpdateSchema = z.object({
  id: id,
}).passthrough();

// --- Sponsor ---

export const sponsorCreateSchema = z.object({
  name: nonEmptyString,
  email: z.string().default(''),
  phone: z.string().default(''),
  type: z.enum(['Annual', 'Event']).default('Annual'),
  amount: amount,
  eventName: z.string().default(''),
  eventId: z.string().default(''),
  year: z.string().default(''),
  paymentMethod: z.string().default(''),
  paymentDate: z.string().default(''),
  status: z.enum(['Paid', 'Pending']).default('Pending'),
  notes: z.string().default(''),
  tier: z.enum(['Platinum', 'Gold', 'Silver', 'Bronze', '']).default(''),
  website: z.string().default(''),
  address: z.string().default(''),
  contactName: z.string().default(''),
  logoUrl: z.string().default(''),
});

export const sponsorUpdateSchema = z.object({
  id: id,
}).passthrough();

// --- Event ---

export const formFieldConfigSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  type: z.enum(['text', 'email', 'phone', 'number', 'select', 'checkbox', 'textarea']),
  required: z.boolean().default(false),
  placeholder: z.string().optional(),
  options: z.array(z.string()).optional(),
  linkText: z.string().optional(),
  linkUrl: z.string().optional(),
});

export const activityConfigSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  description: z.string().optional(),
  maxParticipants: z.coerce.number().optional(),
  price: z.coerce.number().optional(),
  additionalParticipantPrice: z.coerce.number().optional(),
});

export const activityRegistrationSchema = z.object({
  activityId: z.string().min(1),
  participantName: z.string().min(1),
  slotId: z.string().min(1),
  chestNumber: z.number().optional(),
});

export const guestPolicySchema = z.object({
  allowGuests: z.boolean().default(true),
  guestAction: z.enum(['pay_fee', 'become_member', 'blocked']).default('pay_fee'),
  guestMessage: z.string().optional(),
});

export const eventPaymentConfigSchema = z.object({
  paypalEnabled: z.boolean().default(true),
  zelleEnabled: z.boolean().default(false),
  paypalFeePercent: z.coerce.number().min(0).optional(),
  paypalFeeFixed: z.coerce.number().min(0).optional(),
});

export const eventCreateSchema = z.object({
  name: nonEmptyString,
  date: z.string().default(''),
  description: z.string().default(''),
  status: z.enum(['Upcoming', 'Completed', 'Cancelled']).default('Upcoming'),
  category: z.string().default(''),
  pricingRules: z.string().default(''),
  formConfig: z.string().default(''),
  participantFields: z.string().default(''),
  activities: z.string().default(''),
  activityPricingMode: z.string().default(''),
  guestPolicy: z.string().default(''),
  registrationOpen: z.string().default('true'),
  capacity: z.coerce.number().min(0).default(0),
  capacityMode: z.string().refine(
    (v) => ['per_registration', 'per_adult', 'per_kid', 'per_adult,per_kid', 'per_kid,per_adult'].includes(v),
    { message: "Invalid capacityMode" }
  ).default('per_registration'),
  showOnPortal: z.string().default('true'),
  customEmailMessage: z.string().default(''),
  selfServiceEditEnabled: z.string().default('false'),
  selfServiceCancelEnabled: z.string().default('false'),
  cancelRefundEnabled: z.string().default('false'),
  checkoutEnabled: z.string().default('false'),
  allowWalkInCheckin: z.string().default('true'),
  registrationModel: z.enum(['legacy', 'items']).default('legacy'),
  items: z.string().default(''),
});

export const eventUpdateSchema = z.object({
  id: id,
}).passthrough();

// --- Event Participant (unified registration + check-in) ---

export const participantCreateSchema = z.object({
  type: z.enum(['Member', 'Guest']),
  memberId: z.string().default(''),
  guestId: z.string().default(''),
  name: nonEmptyString,
  email: z.string().min(1, 'Email is required').toLowerCase().trim(),
  phone: z.string().default(''),
  adults: z.coerce.number().min(0).default(0),
  kids: z.coerce.number().min(0).default(0),
  totalPrice: z.string().default('0'),
  priceBreakdown: z.string().default(''),
  paymentStatus: z.string().default(''),
  paymentMethod: z.string().default(''),
  transactionId: z.string().default(''),
  selectedActivities: z.string().default(''),
  customFields: z.string().default(''),
  city: z.string().optional(),
  referredBy: z.string().optional(),
  profileUpdate: z.string().optional().default(''),
  membershipRenewal: z.string().optional().default(''),
  attendeeNames: z.string().optional().default(''),
  emailConsent: z.string().optional().default('true'),
  mediaConsent: z.string().optional().default('true'),
  // Check-in specific fields
  isCheckin: z.boolean().optional().default(false),
  actualAdults: z.coerce.number().min(0).optional(),
  actualKids: z.coerce.number().min(0).optional(),
});

// --- Items Registration (generic Item-catalog checkout, check-in, cancellation) ---

export const registrationParticipantInputSchema = z.object({
  name: z.string().default(''),
  age: z.string().default(''),
  // Eligible to be picked (via a closed dropdown, never free text) as a
  // named participant on an Activity elsewhere in this registration — see
  // ItemConfig.waivesGeneralAttendance.
  isParticipant: z.boolean().default(false),
});

// A named performer/attendee on one Activity entry — answers to that entry
// type's configured participantFields, keyed by field id. Distinct from
// registrationParticipantInputSchema (General Attendance's fixed name/age
// roster), since an Activity's per-participant questions are admin-defined.
export const entryParticipantInputSchema = z.object({
  name: z.string().default(''),
  fields: z.record(z.string(), z.string()).default({}),
});

export const itemSelectionInputSchema = z.object({
  itemId: z.string().min(1),
  quantity: z.coerce.number().min(1).default(1),
  customFieldResponses: z.record(z.string(), z.any()).optional(),
  // Only meaningful for isActivity items — which EntryTypeConfig this
  // selection row represents, and the named participants on this entry.
  entryTypeKey: z.string().optional(),
  participants: z.array(entryParticipantInputSchema).optional(),
});

// A renewal payment bundled into the same request as a create/update/
// check-in/walk-in call for an expired member (see MembershipRenewalInput
// in event-items.service.ts). amount/paymentMethod/transactionId describe
// the renewal's OWN capture, kept separate from the registration's own
// paymentMethod/transactionId so each gets its own FinRawTransaction row.
export const itemsMembershipRenewalSchema = z.object({
  membershipType: nonEmptyString,
  // Kept as a string (matches MembershipRenewalInput/renewMembershipOnly),
  // not coerced to a number like the shared `amount` validator — the
  // registration/payment layers around it pass this straight through.
  amount: nonEmptyString,
  paymentMethod: z.string().default(''),
  transactionId: z.string().default(''),
});

export const itemsRegistrationCreateSchema = z.object({
  memberId: z.string().default(''),
  guestId: z.string().default(''),
  registrantType: z.string().default(''),
  attendeeCount: z.coerce.number().min(1).default(1),
  contactName: nonEmptyString,
  contactEmail: z.string().min(1, 'Email is required').toLowerCase().trim(),
  contactPhone: z.string().default(''),
  customFieldResponses: z.record(z.string(), z.any()).optional(),
  participants: z.array(registrationParticipantInputSchema).default([]),
  // No minimum — a no-items event (e.g. a Survey) legitimately submits an
  // empty cart; its questions live in customFieldResponses instead.
  itemSelections: z.array(itemSelectionInputSchema).default([]),
  paymentStatus: z.string().default(''),
  paymentMethod: z.string().default(''),
  transactionId: z.string().default(''),
  emailConsent: z.string().optional().default('true'),
  mediaConsent: z.string().optional().default(''),
  // Client-signaled intent only — the route re-verifies the caller is
  // admin/committee before honoring this; a guest session can't self-attest
  // its way into a manual entry.
  isManualEntry: z.boolean().optional().default(false),
  manualEntryReason: z.string().optional().default(''),
  membershipRenewal: itemsMembershipRenewalSchema.optional(),
});

export const itemsRegistrationUpdateSchema = z.object({
  contactName: nonEmptyString,
  contactPhone: z.string().default(''),
  attendeeCount: z.coerce.number().min(1).default(1),
  customFieldResponses: z.record(z.string(), z.any()).optional(),
  participants: z.array(registrationParticipantInputSchema).default([]),
  itemSelections: z.array(itemSelectionInputSchema).default([]),
  paymentStatus: z.string().default(''),
  paymentMethod: z.string().default(''),
  transactionId: z.string().default(''),
  emailConsent: z.string().optional().default('true'),
  mediaConsent: z.string().optional().default(''),
  membershipRenewal: itemsMembershipRenewalSchema.optional(),
});

export const itemsCheckinSchema = z.object({
  participantId: z.string().min(1),
  membershipRenewal: itemsMembershipRenewalSchema.optional(),
});

// Freeform — intentionally not a fixed shape, see updateItemsParticipantAssignedFields.
export const itemsParticipantAssignedFieldsSchema = z.object({
  assignedFields: z.record(z.string(), z.unknown()),
});

// One Activity entry's named participant, identified by array position (see
// updateItemSelectionParticipantAssignedFields — an Activity participant has
// no stable DB row of their own to key by id).
export const itemSelectionParticipantAssignedFieldsSchema = z.object({
  participantIndex: z.number().int().min(0),
  assignedFields: z.record(z.string(), z.unknown()),
});

// Bulk variant — the Activity Fields Sheet download/upload round-trip in
// ItemsEventDetail.tsx, same rate-limit reasoning as
// itemsParticipantsAssignedFieldsBulkSchema below. registrationId is
// included per-row (not just itemSelectionId) so the service can verify
// ownership without a lookup roundtrip per update.
export const itemSelectionParticipantsAssignedFieldsBulkSchema = z.object({
  updates: z.array(z.object({
    registrationId: z.string().min(1),
    itemSelectionId: z.string().min(1),
    participantIndex: z.number().int().min(0),
    assignedFields: z.record(z.string(), z.unknown()),
  })).min(1).max(2000),
});

// Bulk variant — the Assigned Fields Sheet download/upload round-trip in
// ItemsEventDetail.tsx re-uploads one row per participant in a single
// request, so a large event's sheet doesn't fire hundreds of individual
// PATCHes (and trip the per-IP rate limiter in middleware.ts).
export const itemsParticipantsAssignedFieldsBulkSchema = z.object({
  updates: z.array(z.object({
    participantId: z.string().min(1),
    assignedFields: z.record(z.string(), z.unknown()),
  })).min(1).max(2000),
});

// Covers a pre-registered-but-unpaid registration's own outstanding balance
// at check-in — distinct from itemsMembershipRenewalSchema, which covers an
// expired member's renewal fee. See CheckinPaymentInput/PaymentRequiredError
// in event-items.service.ts.
export const itemsCheckinPaymentSchema = z.object({
  paymentStatus: z.string().default(''),
  paymentMethod: z.string().default(''),
  transactionId: z.string().default(''),
});

// Front desk selects everyone present (local UI state, no DB writes) and
// submits once on "Complete Check-In" — see checkinItemsParticipants.
export const itemsCheckinBatchSchema = z.object({
  participantIds: z.array(z.string().min(1)).min(1, 'At least one attendee is required'),
  membershipRenewal: itemsMembershipRenewalSchema.optional(),
  payment: itemsCheckinPaymentSchema.optional(),
});

// Parent/guardian checking out one or more already-checked-in kids on the
// same registration — see checkoutItemsParticipants. Only offered when
// Event.checkoutEnabled.
export const itemsCheckoutBatchSchema = z.object({
  participantIds: z.array(z.string().min(1)).min(1, 'At least one attendee is required'),
});

// Admin/committee-only direct edit of status + payment fields on an items
// registration, bypassing the item-selection recompute in
// itemsRegistrationUpdateSchema — see adminUpdateItemsRegistration.
// 'cancelled' is deliberately not a valid registrationStatus value here;
// that goes through itemsCancelRegistrationSchema instead since it's
// refund-aware.
export const itemsRegistrationAdminUpdateSchema = z.object({
  registrationStatus: z.enum(['confirmed', 'waitlist']),
  paymentStatus: z.string().default(''),
  paymentMethod: z.string().default(''),
  transactionId: z.string().default(''),
  totalPrice: z.string().optional(),
});

export const itemsCancelSelectionSchema = z.object({
  reason: z.string().default(''),
});

export const itemsCancelRegistrationSchema = z.object({
  reason: z.string().default(''),
});

// Staff/self-service "add walk-in attendee at check-in" — grows the General
// Attendance headcount without going through the full registration flow.
export const itemsAddWalkInSchema = z.object({
  name: z.string().default(''),
  age: z.string().default(''),
  isParticipant: z.boolean().default(false),
  membershipRenewal: itemsMembershipRenewalSchema.optional(),
});

// Self-service "check in with no prior registration at all" — creates a
// brand-new registration on the spot and immediately checks it in. Distinct
// from itemsAddWalkInSchema, which grows an EXISTING registration. Mirrors
// the General Attendance tile's roster + payment shape from the register
// flow (registrationParticipantInputSchema, paymentStatus/Method/txnId) so
// the same server-side pricing/validation in createItemsRegistration
// applies to a walk-in as it does to a normal registration.
export const itemsWalkInRegistrationSchema = z.object({
  email: z.string().min(1, 'Email is required').toLowerCase().trim(),
  memberId: z.string().default(''),
  participants: z.array(registrationParticipantInputSchema).min(1, 'At least one attendee is required'),
  // Activity entries (e.g. Maths/Science) picked at the door alongside the
  // General Attendance roster above — same shape the full register flow
  // submits. See ItemSelectionInput/createWalkInRegistration.
  itemSelections: z.array(itemSelectionInputSchema).default([]),
  // Answers to the General Attendance item's own custom fields (e.g. "How
  // did you hear about this event?") — asked once for the whole walk-in,
  // same as the full register flow's GA tile. Separate from itemSelections
  // since the GA row's quantity is always server-derived from participants,
  // not client-supplied, for this flow.
  gaCustomFieldResponses: z.record(z.string(), z.any()).optional(),
  paymentStatus: z.string().default(''),
  paymentMethod: z.string().default(''),
  transactionId: z.string().default(''),
  membershipRenewal: itemsMembershipRenewalSchema.optional(),
});

// --- Lookup ---

export const lookupSchema = z.object({
  email: z.string().email('Invalid email').toLowerCase().trim(),
});

// --- Search ---

export const searchSchema = z.object({
  query: z.string().min(2, 'Query must be at least 2 characters'),
});

// --- Transaction ---

export const transactionSyncSchema = z.object({
  source: z.enum(['Square', 'PayPal']),
  startDate: nonEmptyString,
  endDate: nonEmptyString,
});

export const transactionUpdateSchema = z.object({
  id: id,
  tag: z.enum(['Membership', 'Guest Fee', 'Sponsorship', 'Event Entry', 'Donation', 'Other', 'Untagged']).optional(),
  eventName: z.string().optional(),
  notes: z.string().optional(),
  flagged: z.string().optional(),
  flagReason: z.string().optional(),
}).passthrough();

// --- Payment ---

const squarePaySchema = z.object({
  action: z.literal('square-pay'),
  sourceId: nonEmptyString,
  amount: amount,
  baseAmount: z.coerce.number().optional(),
  currency: z.string().default('USD'),
  eventId: nonEmptyString,
  eventName: z.string().default(''),
  payerName: z.string().default(''),
  payerEmail: z.string().default(''),
});

// Bundled membership-renewal charge piggybacked onto an event registration
// payment — produces a second, separately-reportable PayPal purchase unit
// alongside the registration amount (see paypal.ts PayPalPurchaseUnitInput)
// rather than folding the renewal cost into a single merged charge.
const membershipRenewalBundleSchema = z.object({
  membershipType: nonEmptyString,
  amount: amount,
});

const paypalCreateSchema = z.object({
  action: z.literal('paypal-create'),
  amount: amount,
  currency: z.string().default('USD'),
  description: z.string().default('Event Payment'),
  eventId: nonEmptyString,
  itemName: z.string().optional(),
  payerName: z.string().optional(),
  payerEmail: z.string().optional(),
  membershipRenewal: membershipRenewalBundleSchema.optional(),
});

const paypalCaptureSchema = z.object({
  action: z.literal('paypal-capture'),
  orderId: nonEmptyString,
  eventId: nonEmptyString,
  eventName: z.string().default(''),
  payerName: z.string().default(''),
  payerEmail: z.string().default(''),
  amount: z.coerce.number().default(0),
  baseAmount: z.coerce.number().optional(),
  membershipRenewal: membershipRenewalBundleSchema.optional(),
});

const squareReaderCheckinSchema = z.object({
  eventName: z.string().default(''),
  type: z.enum(['Member', 'Guest']),
  memberId: z.string().default(''),
  guestId: z.string().default(''),
  name: nonEmptyString,
  email: z.string().min(1, 'Email is required').toLowerCase().trim(),
  phone: z.string().default(''),
  adults: z.coerce.number().min(0).default(0),
  kids: z.coerce.number().min(0).default(0),
  totalPrice: z.string().default('0'),
  priceBreakdown: z.string().default(''),
  selectedActivities: z.string().optional().default(''),
  customFields: z.string().optional().default(''),
  attendeeNames: z.string().optional().default(''),
  emailConsent: z.string().optional().default('true'),
  mediaConsent: z.string().optional().default('true'),
});

const squareReaderCreateSchema = z.object({
  action: z.literal('square-reader-create'),
  eventId: nonEmptyString,
  amount: amount,
  baseAmount: z.coerce.number().optional(),
  currency: z.string().default('USD'),
  checkin: squareReaderCheckinSchema,
});

export const paymentSchema = z.discriminatedUnion('action', [
  squarePaySchema,
  paypalCreateSchema,
  paypalCaptureSchema,
  squareReaderCreateSchema,
]);

// --- Member Profile (portal self-service) ---

export const memberProfileUpdateSchema = z.object({
  phone: z.string().optional(),
  homePhone: z.string().optional(),
  cellPhone: z.string().optional(),
  qualifyingDegree: z.string().optional(),
  nativePlace: z.string().optional(),
  college: z.string().optional(),
  jobTitle: z.string().optional(),
  employer: z.string().optional(),
  specialInterests: z.string().optional(),
  firstName: z.string().optional(),
  middleName: z.string().optional(),
  lastName: z.string().optional(),
  address: memberAddressSchema.optional(),
  spouse: memberSpouseSchema.optional(),
  children: z.array(memberChildSchema).optional(),
});

// --- Email ---

export const emailTemplateSchema = z.object({
  name: z.string().min(1, 'Template name is required'),
  subject: z.string().min(1, 'Subject is required'),
  body: z.string().min(1, 'Body is required'),
});

export const emailTemplateUpdateSchema = z.object({
  id: id,
  name: z.string().min(1).optional(),
  subject: z.string().min(1).optional(),
  body: z.string().min(1).optional(),
});

export const sendEmailSchema = z.object({
  to: z.array(z.string().email()).min(1, 'At least one recipient is required'),
  subject: z.string().min(1, 'Subject is required'),
  body: z.string().min(1, 'Body is required'),
  from: z.string().email().optional(),
});

// --- Settings ---

export const settingsUpdateSchema = z.object({
  settings: z.record(z.string(), z.string()),
});

// --- Membership Rollover ---

export const membershipRolloverSchema = z.object({
  year: z.number().int().min(2000).max(2100),
});

// --- Feedback ---

export const feedbackSubmitSchema = z.object({
  category: z.enum(['Praise', 'Concern', 'Bug', 'Feature Request', 'General']),
  subject: z.string().min(1, 'Subject is required').max(200, 'Subject must be under 200 characters'),
  message: z.string().min(10, 'Message must be at least 10 characters'),
});

export const feedbackUpdateSchema = z.object({
  id: id,
  status: z.enum(['New', 'Reviewed', 'In Progress', 'Resolved', 'Closed']).optional(),
  adminNotes: z.string().optional(),
});

// --- Organization Info ---

export const orgInfoUpdateSchema = z.object({
  legalName: z.string().optional(),
  publicName: z.string().optional(),
  ein: z.string().optional(),
  texasTpNumber: z.string().optional(),
  texasSosNumber: z.string().optional(),
  incorporationState: z.string().optional(),
  incorporationDate: z.string().optional(),
  orgType: z.string().optional(),
  irsDeterminationDate: z.string().optional(),
  irsStatus: z.string().optional(),
  registeredAgentName: z.string().optional(),
  registeredAgentAddress: z.string().optional(),
  registeredAgentAppointment: z.string().optional(),
  registeredAgentEmail: z.string().optional(),
  registeredAgentPhone: z.string().optional(),
  registeredAddress: z.string().optional(),
  mailingAddress: z.string().optional(),
  businessAddress: z.string().optional(),
  franchiseTaxStatus: z.string().optional(),
  sosRegistrationStatus: z.string().optional(),
  lastStatusChecked: z.string().optional(),
  franchiseTaxDueDate: z.string().optional(),
  publicInfoReportDueDate: z.string().optional(),
  irs990DueDate: z.string().optional(),
  fiscalYearEnd: z.string().optional(),
  website: z.string().optional(),
  email: z.string().optional(),
  phone: z.string().optional(),
  purpose: z.string().optional(),
  notes: z.string().optional(),
});

// --- Organization Documents ---

export const orgDocumentCreateSchema = z.object({
  name: nonEmptyString,
  category: z.enum(['Tax', 'Legal', 'Compliance', 'Insurance', 'Financial', 'Governance', 'Other']).default('Other'),
  description: z.string().default(''),
  expiryDate: z.string().default(''),
});

export const orgDocumentUpdateSchema = z.object({
  id: id,
  name: z.string().optional(),
  category: z.string().optional(),
  description: z.string().optional(),
  expiryDate: z.string().optional(),
  status: z.enum(['Active', 'Archived', 'Expired']).optional(),
}).passthrough();

// --- Assets (Organization, Board of Directors only) ---

export const assetCreateSchema = z.object({
  name: nonEmptyString,
  category: z.string().default(''),
  description: z.string().default(''),
  value: z.string().default('0'),
  acquiredDate: z.string().default(''),
  condition: z.string().default(''),
  location: z.string().default(''),
  notes: z.string().default(''),
});

export const assetUpdateSchema = z.object({
  id: id,
  name: z.string().optional(),
  category: z.string().optional(),
  description: z.string().optional(),
  value: z.string().optional(),
  acquiredDate: z.string().optional(),
  condition: z.string().optional(),
  location: z.string().optional(),
  notes: z.string().optional(),
  status: z.enum(['Active', 'Disposed', 'Lost']).optional(),
}).passthrough();
