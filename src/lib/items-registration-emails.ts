import { emailLayout, detailsTable, sectionCard, highlightBox, actionButton, sponsorsSection, formatCustomMessage } from './email-templates';
import type { PublicSponsor } from '@/types';

// Confirmation/update email for the generic Items registration model —
// distinct from buildRegistrationLifecycleEmail (legacy adults/kids/single
// "activities" shape) since items-model registrations carry a flat cart of
// items/entries with their own participants and per-entry-type questions.

export interface ItemsEmailLineItem {
  label: string; // e.g. "Room 101" or "Participation Details (Singing)"
  amount: number;
  participants?: string[]; // pre-formatted "Name (Field: value, ...)" strings — Activity entries only
}

export interface ItemsEmailPriceBreakdown {
  lineItems: { label: string; amount: number }[];
  discounts: { label: string; amount: number }[];
  total: number;
}

function money(n: number): string {
  return `$${n.toFixed(2)}`;
}

// Table-based layout throughout (not flexbox) — many email clients,
// notably Outlook desktop, don't support flexbox at all.
function itemsSection(heading: string, items: ItemsEmailLineItem[]): string {
  if (items.length === 0) return '';
  const rows = items.map((it) => `
    <tr>
      <td style="padding:8px 0;border-bottom:1px solid #f1f5f9;font-size:13px;color:#1e293b;font-weight:600;vertical-align:top;">
        ${it.label}
        ${(it.participants && it.participants.length > 0) ? `
          <ul style="margin:6px 0 0;padding-left:18px;font-weight:400;">
            ${it.participants.map((p) => `<li style="font-size:12px;color:#64748b;">${p}</li>`).join('')}
          </ul>
        ` : ''}
      </td>
      <td style="padding:8px 0;border-bottom:1px solid #f1f5f9;font-size:13px;color:#1e293b;font-family:monospace;text-align:right;vertical-align:top;white-space:nowrap;">${money(it.amount)}</td>
    </tr>
  `).join('');
  return sectionCard(heading, `<table style="width:100%;border-collapse:collapse;">${rows}</table>`);
}

function priceBreakdownSection(pb: ItemsEmailPriceBreakdown): string {
  const discountRows = pb.discounts.map((d) => `
    <tr>
      <td style="padding:4px 0;font-size:13px;color:#059669;">${d.label}</td>
      <td style="padding:4px 0;font-size:13px;color:#059669;font-family:monospace;text-align:right;">-${money(Math.abs(d.amount))}</td>
    </tr>
  `).join('');
  return sectionCard('Total', `
    <table style="width:100%;border-collapse:collapse;">
      ${discountRows}
      <tr>
        <td style="padding-top:8px;${pb.discounts.length > 0 ? 'border-top:1px solid #e2e8f0;' : ''}font-size:16px;font-weight:700;color:#1e293b;">Total</td>
        <td style="padding-top:8px;${pb.discounts.length > 0 ? 'border-top:1px solid #e2e8f0;' : ''}font-size:16px;font-weight:700;color:#1e293b;font-family:monospace;text-align:right;">${money(pb.total)}</td>
      </tr>
    </table>
  `);
}

export function buildItemsRegistrationEmail(opts: {
  type: 'created' | 'updated' | 'cancelled' | 'item_cancelled';
  eventName: string;
  eventDate: string;
  contactName: string;
  registrationStatus: string; // confirmed | waitlist | cancelled
  attendeeCount: number;
  generalAttendanceRoster?: string[]; // pre-formatted "Name (Age)" strings
  items: ItemsEmailLineItem[];
  priceBreakdown: ItemsEmailPriceBreakdown;
  paymentStatus: string;
  paymentMethod?: string;
  // Accurate refund status for a cancellation — never overstates a refund
  // that didn't actually happen (see src/lib/refund-outcome.ts). Rendered
  // as its own callout with a tone-matched color.
  refundMessage?: { message: string; tone: 'success' | 'warning' | 'error' };
  additionalInfo?: { label: string; value: string }[];
  eventHomeUrl?: string;
  eventDescription?: string;
  // Pre-formatted HTML (see formatCustomMessage) — an admin-authored note
  // shown only on the registrant-facing created/updated confirmation, same
  // as the legacy (non-items) registration email. Cancellations never show it.
  customEmailMessage?: string;
  eventSponsors?: PublicSponsor[];
  generalSponsors?: PublicSponsor[];
}): string {
  const isWaitlist = opts.registrationStatus === 'waitlist';
  const isCancelled = opts.type === 'cancelled';
  const isItemCancelled = opts.type === 'item_cancelled';

  const headerTitle = isCancelled
    ? 'Registration Cancelled'
    : isItemCancelled
      ? 'Item Cancelled'
      : isWaitlist
        ? "You're on the Waitlist"
        : opts.type === 'updated'
          ? 'Registration Updated'
          : 'Registration Confirmed';

  const headerColor = isCancelled || isItemCancelled
    ? 'linear-gradient(135deg,#64748b,#475569)'
    : isWaitlist
      ? 'linear-gradient(135deg,#b45309,#d97706)'
      : 'linear-gradient(135deg,#1e40af,#2563eb)';

  const greeting = isCancelled
    ? `<p style="margin:0;font-size:14px;color:#334155;">Hi ${opts.contactName}, your registration for <strong>${opts.eventName}</strong> has been cancelled.</p>`
    : isItemCancelled
      ? `<p style="margin:0;font-size:14px;color:#334155;">Hi ${opts.contactName}, an item on your registration for <strong>${opts.eventName}</strong> has been cancelled. The rest of your registration is unchanged.</p>`
      : isWaitlist
        ? `<p style="margin:0;font-size:14px;color:#92400e;">Hi ${opts.contactName}, ${opts.eventName} is currently full. You've been added to the waitlist and we'll reach out if a spot opens up.</p>`
        : `<p style="margin:0;font-size:14px;color:#1e40af;">Hi ${opts.contactName}, ${opts.type === 'updated' ? 'your registration has been updated' : "you're all set"} for <strong>${opts.eventName}</strong>.</p>`;

  const paymentLabel = opts.paymentStatus === 'paid'
    ? `Paid${opts.paymentMethod ? ` via ${opts.paymentMethod}` : ''}`
    : opts.paymentStatus === 'pending_zelle'
      ? 'Pending — Zelle payment being confirmed'
      : opts.priceBreakdown.total > 0 ? 'Unpaid' : 'Free';

  const detailRows = detailsTable([
    ['Event', opts.eventName],
    ['Date', opts.eventDate],
    !isItemCancelled ? ['Status', isCancelled ? 'Cancelled' : isWaitlist ? 'Waitlisted' : 'Confirmed'] : null,
    !isItemCancelled ? ['Attendees', String(opts.attendeeCount)] : null,
    (!isCancelled && !isItemCancelled && (opts.priceBreakdown.total > 0 || opts.paymentStatus)) ? ['Payment', paymentLabel] : null,
  ]);

  const gaSection = opts.generalAttendanceRoster && opts.generalAttendanceRoster.length > 0
    ? sectionCard('Attendees', `<ul style="margin:0;padding-left:18px;">${opts.generalAttendanceRoster.map((n) => `<li style="font-size:13px;color:#1e293b;">${n}</li>`).join('')}</ul>`)
    : '';

  const additionalInfoSection = opts.additionalInfo && opts.additionalInfo.length > 0
    ? sectionCard('Additional Information', detailsTable(opts.additionalInfo.map((a) => [a.label, a.value] as [string, string])))
    : '';

  const refundBox = opts.refundMessage
    ? highlightBox(`<p style="margin:0;font-size:14px;">${opts.refundMessage.message}</p>`, opts.refundMessage.tone === 'success' ? 'green' : opts.refundMessage.tone === 'error' ? 'amber' : 'amber')
    : '';

  // Only on the registrant-facing created/updated confirmation — a
  // cancellation isn't the place for e.g. a "bring your ticket" reminder.
  const customMessageBox = (opts.customEmailMessage && !isCancelled && !isItemCancelled)
    ? sectionCard('📌 Important Information', `<div style="font-size:13px;color:#374151;line-height:1.65;">${opts.customEmailMessage}</div>`)
    : '';

  const body = `
    ${highlightBox(greeting, isCancelled || isItemCancelled ? 'blue' : isWaitlist ? 'amber' : 'blue')}
    ${detailRows ? sectionCard('Details', detailRows) : ''}
    ${gaSection}
    ${itemsSection(isItemCancelled ? 'Cancelled Item' : 'Items', opts.items)}
    ${refundBox}
    ${(opts.priceBreakdown.lineItems.length > 0 || opts.priceBreakdown.discounts.length > 0) ? priceBreakdownSection(opts.priceBreakdown) : ''}
    ${additionalInfoSection}
    ${customMessageBox}
    ${opts.eventHomeUrl ? actionButton('View Event Page', opts.eventHomeUrl) : ''}
    ${sponsorsSection(opts.eventSponsors || [], opts.generalSponsors || [])}
  `;

  return emailLayout({ headerTitle, headerSubtitle: opts.eventName, headerColor, body });
}

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export interface ItemsCheckinFieldEntry {
  label: string;
  // null/'' renders as "Not available" rather than being omitted — a
  // participant whose Mark isn't in yet still shows a Mark box, so a parent
  // sees everything that's tracked for every checked-in child, not just
  // whichever fields happen to be filled in.
  value: string | null;
}

export interface ItemsCheckinParticipantFields {
  name: string;
  age?: string;
  fields: ItemsCheckinFieldEntry[];
}

function metricBox(label: string, value: string | null): string {
  if (value == null || value === '') {
    return `
      <td width="50%" valign="top" style="padding:10px 12px;background:#f8fafc;border:1px dashed #d8e0ea;border-radius:9px;">
        <div style="font-size:10px;line-height:15px;font-weight:700;letter-spacing:1px;color:#718096;">${esc(label.toUpperCase())}</div>
        <div style="padding-top:7px;font-size:14px;line-height:20px;font-weight:600;color:#718096;">Not available</div>
      </td>`;
  }
  return `
    <td width="50%" valign="top" style="padding:10px 12px;background:#f0faf5;border-radius:9px;">
      <div style="font-size:10px;line-height:15px;font-weight:700;letter-spacing:1px;color:#087a59;">${esc(label.toUpperCase())}</div>
      <div class="metric-value" style="padding-top:3px;font-size:28px;line-height:34px;font-weight:700;color:#075c43;">${esc(value)}</div>
    </td>`;
}

// Two boxes per row, same as the design — however many fields an event has
// configured (not fixed at 2), chunked into pairs; a trailing odd field
// gets an empty cell next to it rather than stretching full-width, which
// degrades fine visually and avoids colspan quirks across email clients.
function metricRows(fields: ItemsCheckinFieldEntry[]): string {
  const rows: string[] = [];
  for (let i = 0; i < fields.length; i += 2) {
    const a = fields[i];
    const b = fields[i + 1];
    rows.push(`
      <tr>
        ${metricBox(a.label, a.value)}
        <td width="10"></td>
        ${b ? metricBox(b.label, b.value) : '<td width="50%"></td>'}
      </tr>`);
  }
  return rows.join('');
}

function participantCard(p: ItemsCheckinParticipantFields): string {
  return `
    <tr>
      <td class="pad" style="padding:8px 28px;">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="border:1px solid #d8e8e1;border-radius:13px;">
          <tr>
            <td style="padding:17px 18px 13px;">
              <div class="participant-name" style="font-size:18px;line-height:24px;font-weight:700;color:#172b50;">${esc(p.name)}</div>
              ${p.age ? `<div style="padding-top:3px;font-size:12px;line-height:18px;color:#718096;">Age ${esc(p.age)}</div>` : ''}
            </td>
          </tr>
          <tr>
            <td style="padding:0 18px 17px;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
                ${metricRows(p.fields)}
              </table>
            </td>
          </tr>
        </table>
      </td>
    </tr>`;
}

// Sent on check-in, but only when at least one admin-assigned, portal-
// visible participant field (room number, bus number, mark, ...) has a real
// value somewhere in this check-in batch — deliberately conditional, not a
// general check-in receipt, so this doesn't reintroduce the per-check-in
// email volume that was previously removed for tripping the shared
// mailbox's hourly send limit (see git history: "stop sending check-in
// confirmation emails"). Once that bar is cleared, every newly-checked-in
// participant is listed with every configured field (missing ones shown as
// "Not available" rather than silently dropped) — matches
// meant-checkin-email-sample.html, generalized to any number of fields
// rather than a fixed room+mark pair.
export function buildItemsCheckinFieldsEmail(opts: {
  eventName: string;
  contactName: string;
  participants: ItemsCheckinParticipantFields[];
}): string {
  const count = opts.participants.length;
  const plural = count !== 1;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta name="x-apple-disable-message-reformatting">
<title>Checked In | ${esc(opts.eventName)}</title>
<style>
  @media only screen and (max-width: 620px) {
    .outer { padding: 12px 6px !important; }
    .email { width: 100% !important; }
    .pad { padding-left: 20px !important; padding-right: 20px !important; }
    .participant-name { font-size: 16px !important; }
    .metric-value { font-size: 23px !important; }
  }
</style>
</head>
<body style="margin:0;padding:0;background:#f1f5f9;font-family:Arial,Helvetica,sans-serif;color:#15233b;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">
    Check-in is complete for ${esc(opts.eventName)}. See participant details below.
  </div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:#f1f5f9;">
    <tr>
      <td class="outer" align="center" style="padding:32px 14px;">
        <table role="presentation" class="email" width="620" cellspacing="0" cellpadding="0" border="0" style="width:620px;max-width:620px;background:#ffffff;border-radius:18px;overflow:hidden;box-shadow:0 8px 28px rgba(20,40,70,.08);">

          <!-- Brand -->
          <tr>
            <td class="pad" style="padding:22px 34px;background:#ffffff;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
                <tr>
                  <td valign="middle" style="font-size:25px;line-height:30px;font-weight:800;letter-spacing:-.5px;color:#10264c;">
                    <span style="display:inline-block;width:34px;height:34px;line-height:34px;text-align:center;border-radius:50%;background:#e0f5eb;color:#087a59;font-size:20px;vertical-align:middle;">M</span>
                    <span style="vertical-align:middle;"> MEANT</span>
                  </td>
                  <td valign="middle" align="right" style="font-size:12px;line-height:18px;color:#64748b;">
                    ${esc(opts.eventName.toUpperCase())}
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Success banner -->
          <tr>
            <td class="pad" style="padding:32px 34px 30px;background:#087a59;background-image:linear-gradient(120deg,#05664d,#10a879);">
              <table role="presentation" cellspacing="0" cellpadding="0" border="0">
                <tr>
                  <td valign="middle" style="padding-right:15px;">
                    <div style="width:46px;height:46px;border:2px solid #ffffff;border-radius:50%;text-align:center;line-height:46px;color:#ffffff;font-size:27px;font-weight:bold;">&#10003;</div>
                  </td>
                  <td valign="middle">
                    <div style="font-size:29px;line-height:35px;font-weight:700;color:#ffffff;">Checked in!</div>
                    <div style="padding-top:5px;font-size:15px;line-height:22px;color:#e4fff4;">${esc(opts.eventName)}</div>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Intro -->
          <tr>
            <td class="pad" style="padding:29px 34px 12px;">
              <div style="font-size:20px;line-height:27px;font-weight:700;color:#142344;">Hello ${esc(opts.contactName)},</div>
              <div style="padding-top:8px;font-size:15px;line-height:24px;color:#52627a;">
                ${plural
                  ? 'Your participants have been successfully checked in. Their individual details are listed below.'
                  : 'Your participant has been successfully checked in. Their details are listed below.'}
              </div>
            </td>
          </tr>

          <!-- Participant heading -->
          <tr>
            <td class="pad" style="padding:22px 34px 8px;">
              <div style="font-size:17px;line-height:23px;font-weight:700;color:#142344;">${plural ? 'Your checked-in participants' : 'Your checked-in participant'}</div>
              <div style="padding-top:4px;font-size:12px;line-height:18px;color:#718096;">${count} participant${plural ? 's' : ''}</div>
            </td>
          </tr>

          ${opts.participants.map(participantCard).join('')}

          <!-- Reminder -->
          <tr>
            <td class="pad" style="padding:20px 28px 28px;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:#eef5ff;border-radius:12px;">
                <tr>
                  <td style="padding:17px 19px;">
                    <div style="font-size:15px;line-height:21px;font-weight:700;color:#17458f;">Please remember</div>
                    <div style="padding-top:5px;font-size:13px;line-height:20px;color:#3c506f;">
                      Follow the directions provided by event volunteers. If any detail above is missing or looks wrong, please check with the registration desk.
                    </div>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td class="pad" style="padding:22px 28px;background:#f8fafc;border-top:1px solid #e8edf4;text-align:center;">
              <div style="font-size:15px;line-height:21px;font-weight:800;color:#172b50;">MEANT</div>
              <div style="padding-top:3px;font-size:12px;line-height:18px;color:#64748b;">Malayalee Engineers' Association of North Texas</div>
              <div style="padding-top:10px;font-size:12px;line-height:20px;">
                <a href="mailto:communications@meant.org" style="color:#087a59;text-decoration:none;">communications@meant.org</a>
                &nbsp;&nbsp;|&nbsp;&nbsp;
                <a href="https://www.meant.org" style="color:#087a59;text-decoration:none;">www.meant.org</a>
              </div>
              <div style="padding-top:11px;font-size:11px;line-height:17px;color:#94a3b8;">Thank you for being part of ${esc(opts.eventName)}.</div>
            </td>
          </tr>

        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

// ========================================
// Admin/committee alert — sent to the event category's contact email
// whenever a registration is created, edited, or cancelled (same recipient
// resolution as the legacy model's "new registration" alert). Distinct from
// the registrant-facing email above: framed in the third person, includes
// contact info for follow-up, and (for cancellations) states the refund
// outcome plainly so the committee knows whether money still needs handling.
// ========================================

export function buildItemsRegistrationAdminAlertEmail(opts: {
  action: 'created' | 'updated' | 'cancelled' | 'item_cancelled';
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
}): string {
  const actionLabel = {
    created: 'New Registration',
    updated: 'Registration Updated',
    cancelled: 'Registration Cancelled',
    item_cancelled: 'Item Cancelled',
  }[opts.action];

  const headerColor = opts.action === 'cancelled' || opts.action === 'item_cancelled'
    ? 'linear-gradient(135deg,#64748b,#475569)'
    : opts.action === 'updated'
      ? 'linear-gradient(135deg,#b45309,#d97706)'
      : 'linear-gradient(135deg,#1e40af,#2563eb)';

  const contactRows = detailsTable([
    ['Name', opts.contactName],
    ['Email', opts.contactEmail],
    opts.contactPhone ? ['Phone', opts.contactPhone] : null,
    ['Event', opts.eventName],
    ['Date', opts.eventDate],
    ['Status', opts.registrationStatus],
    ['Attendees', String(opts.attendeeCount)],
    opts.totalPrice > 0 || opts.paymentStatus ? ['Total', `${money(opts.totalPrice)}${opts.paymentStatus === 'paid' ? ` (Paid${opts.paymentMethod ? ` via ${opts.paymentMethod}` : ''})` : opts.paymentStatus ? ` (${opts.paymentStatus})` : ''}`] : null,
  ]);

  const refundBox = opts.refundMessage
    ? highlightBox(`<p style="margin:0;font-size:14px;">${opts.refundMessage.message}</p>`, opts.refundMessage.tone === 'success' ? 'green' : 'amber')
    : '';

  const body = `
    ${sectionCard('Registrant', contactRows)}
    ${itemsSection(opts.action === 'item_cancelled' ? 'Cancelled Item' : 'Items', opts.items)}
    ${refundBox}
  `;

  return emailLayout({ headerTitle: actionLabel, headerSubtitle: opts.eventName, headerColor, body });
}
