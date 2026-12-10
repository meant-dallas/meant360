'use client';

import { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import Link from 'next/link';
import PageHeader from '@/components/ui/PageHeader';
import DataTable, { SortIcon, type Column } from '@/components/ui/DataTable';
import StatCard from '@/components/ui/StatCard';
import StatusBadge from '@/components/ui/StatusBadge';
import QRCodeCard from '@/components/ui/QRCodeCard';
import { formatDate, formatCurrency, parseAmount, todayCST, formatTimeCSTShort } from '@/lib/utils';
import { parseItemCatalog, parseFormConfig, parseParticipantFields } from '@/lib/event-config';
import { describeRefundOutcome, combineRefundOutcomes } from '@/lib/refund-outcome';
import AddManualRegistrationModal from '@/components/events/AddManualRegistrationModal';
import type { ItemConfig, FormFieldConfig, ParticipantFieldConfig, RefundOutcome } from '@/types';
import toast from 'react-hot-toast';
import {
  HiOutlineArrowLeft,
  HiOutlineHome,
  HiOutlineClipboardDocumentList,
  HiOutlineCheckCircle,
  HiOutlinePencilSquare,
  HiOutlineUserGroup,
  HiOutlineBanknotes,
  HiOutlineTicket,
  HiOutlineXCircle,
  HiOutlineDocumentArrowDown,
  HiOutlineDocumentArrowUp,
  HiOutlineIdentification,
  HiOutlineArrowTrendingUp,
  HiOutlinePlus,
  HiOutlineFunnel,
  HiOutlineExclamationTriangle,
} from 'react-icons/hi2';

interface ItemSelection {
  id: string;
  itemId: string;
  itemName: string;
  quantity: string;
  priceCharged: string;
  status: string;
  refundedAmount: string;
  customFieldResponses?: string;
  entryTypeKey?: string;
  participantNames?: string;
}

interface EntryParticipantAnswer {
  name: string;
  fields?: Record<string, string>;
  // Staff-assigned, Activity-scoped operational data (competition room,
  // score, ...) — see ItemConfig.participantFieldDefs. Distinct from
  // `fields` above, which the registrant answered at registration time.
  assignedFields?: Record<string, unknown>;
}

interface Participant {
  id: string;
  name: string;
  age: string;
  checkedInAt: string;
  checkedOutAt?: string;
  assignedFields?: string;
}

interface Registration {
  id: string;
  memberId: string;
  contactName: string;
  contactEmail: string;
  contactPhone: string;
  registrantType: string;
  attendeeCount: string;
  totalPrice: string;
  baseRegistrationFee: string;
  paymentStatus: string;
  paymentMethod: string;
  transactionId: string;
  registrationStatus: string;
  createdAt: string;
  customFieldResponses?: string;
  emailConsent?: string;
  mediaConsent?: string;
  participants: Participant[];
  itemSelections: ItemSelection[];
}

interface EventInfo {
  id: string;
  name: string;
  date: string;
  status: string;
  checkoutEnabled?: string;
}

function registrationStatusBadge(status: string) {
  const s = status || 'confirmed';
  if (s === 'cancelled') {
    return <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-gray-100 text-gray-500 dark:bg-gray-800 dark:text-gray-400 line-through">Cancelled</span>;
  }
  if (s === 'waitlist') {
    return <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-300">Waitlist</span>;
  }
  return <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-green-100 text-green-800 dark:bg-green-900/50 dark:text-green-300">Confirmed</span>;
}

// Admin view — labels every value using the event's configured participant
// fields, in configured order, but never silently drops a stored value: a
// key with no matching definition (e.g. the field was since renamed or
// deleted from Items Config) still shows, keyed by its raw JSON key, so
// nothing an admin already entered just disappears.
function describeAssignedFields(json: string | undefined, defs: ParticipantFieldConfig[]): { label: string; value: string }[] {
  if (!json) return [];
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(json);
    if (typeof parsed !== 'object' || parsed === null) return [];
  } catch {
    return [];
  }
  const remaining = { ...parsed };
  const result: { label: string; value: string }[] = [];
  for (const def of defs) {
    const v = remaining[def.key];
    delete remaining[def.key];
    if (v !== '' && v != null) result.push({ label: def.label, value: String(v) });
  }
  for (const [k, v] of Object.entries(remaining)) {
    if (v !== '' && v != null) result.push({ label: k, value: String(v) });
  }
  return result;
}

function formatAssignedFields(json: string | undefined, defs: ParticipantFieldConfig[]): string {
  return describeAssignedFields(json, defs).map((f) => `${f.label}: ${f.value}`).join(' · ');
}

function paymentBadge(r: Registration) {
  if (r.paymentStatus === 'paid') {
    return (
      <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-green-100 text-green-800 dark:bg-green-900/50 dark:text-green-300" title={r.transactionId || ''}>
        Paid{r.paymentMethod ? ` (${r.paymentMethod})` : ''}
      </span>
    );
  }
  return <span className="text-xs text-gray-400 dark:text-gray-500">Unpaid</span>;
}

export default function ItemsEventDetail({ eventId }: { eventId: string }) {
  const [event, setEvent] = useState<EventInfo | null>(null);
  // The Item/EntryType catalog — fetched alongside stats so the detail modal
  // can resolve field ids (itemName/entryTypeKey/participantFields) to their
  // admin-configured labels instead of showing raw JSON keys.
  const [catalogItems, setCatalogItems] = useState<ItemConfig[]>([]);
  // The registration-level "Additional Information" questions (formConfig) —
  // fetched alongside the catalog so the detail modal/CSV can label answers
  // instead of only having them buried in customFieldResponses field ids.
  const [formConfig, setFormConfig] = useState<FormFieldConfig[]>([]);
  // Admin-defined per-participant operational fields (room, bus, result,
  // ...) — see ParticipantFieldConfig. Drives the structured editor below
  // (replacing a raw-JSON textarea) and the Participants table's extra
  // columns.
  const [participantFieldDefs, setParticipantFieldDefs] = useState<ParticipantFieldConfig[]>([]);
  const [registrations, setRegistrations] = useState<Registration[]>([]);
  // getStats computes these off the shared financial ledger (FinRawTransaction),
  // keyed by eventId/eventName — that works the same regardless of
  // registrationModel, unlike its participant-based attendance numbers
  // (which assume the legacy EventParticipant table and don't apply here).
  const [financials, setFinancials] = useState({ totalIncome: 0, totalExpenses: 0, totalRefunds: 0, netBalance: 0 });
  // Google vs Email OTP breakdown of identity confirmations for this event
  // (see getIdentityConfirmationStats, events.service.ts) — rendered in the
  // sidebar below, hidden until there's at least one confirmation to show.
  const [identityConfirmations, setIdentityConfirmations] = useState({ google: 0, emailOtp: 0 });
  const [unmatchedPaymentsCount, setUnmatchedPaymentsCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [detailItem, setDetailItem] = useState<Registration | null>(null);
  // Which attendees are selected for the Manage modal's batch check-in —
  // default to everyone not yet checked in, same convention as the public
  // check-in page, so "Check In Selected" with no changes checks in everyone.
  const [selectedForCheckin, setSelectedForCheckin] = useState<Set<string>>(new Set());
  // Structured editor for a participant's assignedFields, one input per
  // event-configured field (see participantFieldDefs) — editingFieldsId
  // tracks which row's editor is open; fieldsDraft is keyed by field.key.
  const [editingFieldsId, setEditingFieldsId] = useState<string | null>(null);
  const [fieldsDraft, setFieldsDraft] = useState<Record<string, string>>({});
  // Same structured editor, but for an Activity entry's named participant
  // (see ItemConfig.participantFieldDefs) — identified by selection id +
  // array position, since Activity participants have no DB row of their own.
  const [editingEntryFields, setEditingEntryFields] = useState<{ selectionId: string; index: number } | null>(null);
  const [entryFieldsDraft, setEntryFieldsDraft] = useState<Record<string, string>>({});
  const [uploadingParticipantsExcel, setUploadingParticipantsExcel] = useState(false);
  const participantsExcelFileInputRef = useRef<HTMLInputElement>(null);
  const [origin, setOrigin] = useState('');
  const [showAddRegistration, setShowAddRegistration] = useState(false);
  // Admin-only status/payment editor within the Manage modal — see
  // adminUpdateItemsRegistration. Mirrors the legacy admin dashboard's Edit
  // Registration modal (status dropdown + payment fields), ported here since
  // items-model registrations had no lightweight equivalent until now.
  const [editingStatusPayment, setEditingStatusPayment] = useState(false);
  const [statusPaymentDraft, setStatusPaymentDraft] = useState({
    registrationStatus: 'confirmed' as 'confirmed' | 'waitlist',
    paymentStatus: '',
    paymentMethod: '',
    transactionId: '',
    totalPrice: '0',
  });
  const [savingStatusPayment, setSavingStatusPayment] = useState(false);

  useEffect(() => {
    setOrigin(window.location.origin);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [statsRes, regsRes, unmatchedRes] = await Promise.all([
        fetch(`/api/events/${eventId}/stats`),
        fetch(`/api/events/${eventId}/items-registrations`),
        fetch(`/api/events/${eventId}/unmatched-payments`),
      ]);
      const statsJson = await statsRes.json();
      if (statsJson.success && statsJson.data?.event) {
        const e = statsJson.data.event as Record<string, string>;
        setEvent({ id: e.id, name: e.name, date: e.date, status: e.status, checkoutEnabled: e.checkoutEnabled });
        setCatalogItems(parseItemCatalog(e.items).items);
        setFormConfig(parseFormConfig(e.formConfig || ''));
        setParticipantFieldDefs(parseParticipantFields(e.participantFields || ''));
        setFinancials({
          totalIncome: statsJson.data.totalIncome || 0,
          totalExpenses: statsJson.data.totalExpenses || 0,
          totalRefunds: statsJson.data.totalRefunds || 0,
          netBalance: statsJson.data.netBalance || 0,
        });
        setIdentityConfirmations({
          google: statsJson.data.identityConfirmations?.google || 0,
          emailOtp: statsJson.data.identityConfirmations?.emailOtp || 0,
        });
      }
      const regsJson = await regsRes.json();
      if (regsJson.success) setRegistrations(regsJson.data);
      else toast.error(regsJson.error || 'Failed to load registrations');

      const unmatchedJson = await unmatchedRes.json();
      if (unmatchedJson.success) setUnmatchedPaymentsCount(unmatchedJson.data.length);
    } catch {
      toast.error('Failed to load registrations');
    } finally {
      setLoading(false);
    }
  }, [eventId]);

  useEffect(() => { load(); }, [load]);

  // Keep the open detail modal's data fresh after a cancel/check-in action.
  useEffect(() => {
    if (!detailItem) return;
    const fresh = registrations.find((r) => r.id === detailItem.id);
    setDetailItem(fresh || null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [registrations]);

  const active = registrations.filter((r) => r.registrationStatus !== 'cancelled');
  const cancelled = registrations.filter((r) => r.registrationStatus === 'cancelled').length;
  const waitlisted = active.filter((r) => r.registrationStatus === 'waitlist').length;
  const totalAttendees = active.reduce((sum, r) => sum + r.participants.length, 0);
  const totalCheckins = active.reduce((sum, r) => sum + r.participants.filter((p) => p.checkedInAt).length, 0);
  const paidCount = active.filter((r) => r.paymentStatus === 'paid').length;
  const totalUnpaid = active.reduce((sum, r) => sum + (r.paymentStatus === 'paid' ? 0 : parseAmount(r.totalPrice)), 0);

  const showRefundToast = (outcome: RefundOutcome, subjectLabel: string) => {
    const { message, tone } = describeRefundOutcome(outcome, subjectLabel);
    if (tone === 'success') toast.success(message);
    else if (tone === 'error') toast.error(message, { duration: 8000 });
    else toast(message, { icon: '⚠️', duration: 8000 });
  };

  const handleCancelItem = async (registrationId: string, itemSelectionId: string) => {
    if (confirming !== itemSelectionId) { setConfirming(itemSelectionId); return; }
    setConfirming(null);
    setBusy(itemSelectionId);
    try {
      const res = await fetch(`/api/events/${eventId}/items-registrations/${registrationId}/items/${itemSelectionId}/cancel`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: 'Cancelled by admin' }),
      });
      const json = await res.json();
      if (json.success) { showRefundToast(json.data.outcome, 'Item'); await load(); }
      else toast.error(json.error || 'Failed to cancel item');
    } catch {
      toast.error('Failed to cancel item');
    } finally {
      setBusy(null);
    }
  };

  const handleCancelRegistration = async (registrationId: string) => {
    if (confirming !== registrationId) { setConfirming(registrationId); return; }
    setConfirming(null);
    setBusy(registrationId);
    try {
      const res = await fetch(`/api/events/${eventId}/items-registrations/${registrationId}/cancel`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: 'Cancelled by admin' }),
      });
      const json = await res.json();
      if (json.success) { showRefundToast(combineRefundOutcomes(json.data.outcomes || []), 'Registration'); await load(); }
      else toast.error(json.error || 'Failed to cancel registration');
    } catch {
      toast.error('Failed to cancel registration');
    } finally {
      setBusy(null);
    }
  };

  const openDetail = (item: Registration) => {
    setDetailItem(item);
    setSelectedForCheckin(new Set(item.participants.filter((p) => !p.checkedInAt).map((p) => p.id)));
  };

  const closeDetail = () => {
    setDetailItem(null);
    setSelectedForCheckin(new Set());
    setEditingStatusPayment(false);
  };

  const openStatusPaymentEdit = (item: Registration) => {
    setStatusPaymentDraft({
      registrationStatus: item.registrationStatus === 'waitlist' ? 'waitlist' : 'confirmed',
      paymentStatus: item.paymentStatus || '',
      paymentMethod: item.paymentMethod || '',
      transactionId: item.transactionId || '',
      totalPrice: item.totalPrice || '0',
    });
    setEditingStatusPayment(true);
  };

  const handleSaveStatusPayment = async () => {
    if (!detailItem || savingStatusPayment) return;
    setSavingStatusPayment(true);
    try {
      const res = await fetch(`/api/events/${eventId}/items-registrations/${detailItem.id}/admin-update`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(statusPaymentDraft),
      });
      const json = await res.json();
      if (json.success) {
        toast.success('Registration updated');
        setEditingStatusPayment(false);
        await load();
      } else {
        toast.error(json.error || 'Failed to update registration');
      }
    } catch {
      toast.error('Failed to update registration');
    } finally {
      setSavingStatusPayment(false);
    }
  };

  const toggleSelectedForCheckin = (participantId: string) => {
    setSelectedForCheckin((prev) => {
      const next = new Set(prev);
      if (next.has(participantId)) next.delete(participantId);
      else next.add(participantId);
      return next;
    });
  };

  const startEditFields = (p: Participant) => {
    setEditingFieldsId(p.id);
    let parsed: Record<string, unknown> = {};
    if (p.assignedFields) {
      try { parsed = JSON.parse(p.assignedFields); } catch { /* ignore malformed */ }
    }
    const draft: Record<string, string> = {};
    for (const def of participantFieldDefs) draft[def.key] = parsed[def.key] != null ? String(parsed[def.key]) : '';
    setFieldsDraft(draft);
  };

  const saveFields = async (registrationId: string, participantId: string) => {
    // Blank entries are simply omitted rather than stored as '' — keeps the
    // JSON blob limited to fields an admin actually set a value for.
    const assignedFields = Object.fromEntries(
      Object.entries(fieldsDraft).filter(([, v]) => v.trim()),
    );
    setBusy(participantId);
    try {
      const res = await fetch(`/api/events/${eventId}/items-registrations/${registrationId}/participants/${participantId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ assignedFields }),
      });
      const json = await res.json();
      if (json.success) { toast.success('Saved'); setEditingFieldsId(null); load(); }
      else toast.error(json.error || 'Failed to save');
    } catch {
      toast.error('Failed to save');
    } finally {
      setBusy(null);
    }
  };

  const startEditEntryFields = (selectionId: string, index: number, p: EntryParticipantAnswer, defs: ParticipantFieldConfig[]) => {
    setEditingEntryFields({ selectionId, index });
    const draft: Record<string, string> = {};
    for (const def of defs) draft[def.key] = p.assignedFields?.[def.key] != null ? String(p.assignedFields[def.key]) : '';
    setEntryFieldsDraft(draft);
  };

  const saveEntryFields = async (registrationId: string, selectionId: string, index: number) => {
    const assignedFields = Object.fromEntries(
      Object.entries(entryFieldsDraft).filter(([, v]) => v.trim()),
    );
    const busyKey = `${selectionId}:${index}`;
    setBusy(busyKey);
    try {
      const res = await fetch(`/api/events/${eventId}/items-registrations/${registrationId}/items/${selectionId}/assigned-fields`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ participantIndex: index, assignedFields }),
      });
      const json = await res.json();
      if (json.success) { toast.success('Saved'); setEditingEntryFields(null); load(); }
      else toast.error(json.error || 'Failed to save');
    } catch {
      toast.error('Failed to save');
    } finally {
      setBusy(null);
    }
  };

  const handleBatchCheckin = async (registrationId: string) => {
    const participantIds = Array.from(selectedForCheckin);
    if (participantIds.length === 0) return;
    // Prefixed so this doesn't collide with handleCancelRegistration's own
    // busy===registrationId check on the same modal's Cancel button.
    setBusy(`checkin-${registrationId}`);
    try {
      const res = await fetch(`/api/events/${eventId}/items-registrations/${registrationId}/checkin-batch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ participantIds }),
      });
      const json = await res.json();
      if (json.success) {
        const failedCount = json.data.failed?.length || 0;
        if (failedCount > 0) toast.error(`Checked in ${json.data.checkedIn.length}, ${failedCount} failed`);
        else toast.success(`Checked in ${json.data.checkedIn.length}`);
        setSelectedForCheckin(new Set());
        load();
      } else {
        toast.error(json.error || 'Failed to check in');
      }
    } catch {
      toast.error('Failed to check in');
    } finally {
      setBusy(null);
    }
  };

  // Registration-level export only — one row per registration, no per-item
  // or per-participant detail (that lives in exportParticipantsExcel below).
  // Keeping these two grains separate is what makes both files readable:
  // mixing them produced the old single-blob "Performers" column.
  const exportCsv = () => {
    const headers = [
      'Name', 'Email', 'Phone', 'Type', 'Registrant Type', 'Attendees', 'Items',
      'Amount', 'Payment Status', 'Payment Method', 'Status', 'Checked In', 'Registered At', 'Email Consent', 'Media Consent',
      ...formConfig.map((f) => f.label),
    ];
    const rows = registrations.map((r) => {
      const activeSelections = r.itemSelections.filter((s) => s.status !== 'cancelled');
      const itemsSummary = activeSelections.map((s) => `${s.itemName}${parseInt(s.quantity, 10) > 1 ? ` x${s.quantity}` : ''}`).join('; ');
      const attendeeNames = r.participants.map((p) => p.name).filter(Boolean).join('; ');
      const checkedIn = r.participants.filter((p) => p.checkedInAt).length;
      let regAnswers: Record<string, string> = {};
      if (r.customFieldResponses) {
        try { regAnswers = JSON.parse(r.customFieldResponses); } catch { /* ignore */ }
      }
      return [
        `"${(r.contactName || '').replace(/"/g, '""')}"`,
        `"${(r.contactEmail || '').replace(/"/g, '""')}"`,
        `"${(r.contactPhone || '').replace(/"/g, '""')}"`,
        r.memberId ? 'Member' : 'Guest',
        `"${(r.registrantType || '').replace(/"/g, '""')}"`,
        `"${(attendeeNames || r.attendeeCount || '').replace(/"/g, '""')}"`,
        `"${itemsSummary.replace(/"/g, '""')}"`,
        r.totalPrice || '0',
        r.paymentStatus || '',
        r.paymentMethod || '',
        r.registrationStatus || 'confirmed',
        `${checkedIn}/${r.participants.length}`,
        r.createdAt || '',
        r.emailConsent === 'false' ? 'Opted out' : 'Opted in',
        r.mediaConsent === 'true' ? 'Granted' : 'Not granted',
        ...formConfig.map((f) => `"${(regAnswers[f.id] || '').replace(/"/g, '""')}"`),
      ].join(',');
    });
    const csvContent = [headers.join(','), ...rows].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(event?.name || 'event').replace(/[^a-zA-Z0-9]/g, '_')}_registrations.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  type ParticipantBehavior = 'General Attendance' | 'Standard' | 'Activity';

  interface ParticipantRow {
    registrationId: string;
    // Join keys for re-uploading an edited Participants Excel sheet — see
    // handleParticipantsExcelUpload. A General Attendance roster row carries
    // participantId; an Activity entry row carries itemSelectionId +
    // participantIndex + itemId instead, since Activity participants have no
    // DB row of their own. A Standard-item row carries neither — its only
    // "who" is the registration's own contact, which isn't editable here.
    participantId: string;
    itemSelectionId: string;
    participantIndex: number | null;
    itemId: string;
    // First row of a new item selection within a registration — used
    // on-screen to draw a group divider between selections (not just
    // between participants of the same entry).
    isNewSelection: boolean;
    registeredBy: string;
    email: string;
    itemLabel: string;
    entrySubLabel: string; // e.g. "Solo" / "Group" — Activity entry type label only
    behavior: ParticipantBehavior;
    participantName: string;
    // Only set for a Standard item with no named participants and
    // quantity > 1 — e.g. 2 units of a hotel room with a single booking
    // contact. Never set alongside a real named participant.
    quantity: number | null;
    fields: Record<string, string>; // label -> answer, keyed by the union of buildCollectedFieldLabels()/buildEventParticipantFieldLabels()/buildActivityParticipantFieldLabels()
    amount: number | null; // null = not attributable to this row specifically (see notes below)
    status: string;
    registeredAt: string;
  }

  // Union of every distinct question this event asks anywhere — item-level
  // customFields (asked once per selection, previously squashed into one
  // "Item Notes" string) and Activity entry-level participantFields beyond
  // the first/identity field (asked once per named participant) — plus
  // 'Age', which every General Attendance roster entry carries natively.
  // Matched by label (not field id) so two different items/entry types that
  // both ask e.g. "Age" share one column instead of two.
  // Three separate column groups, each with its own header color in the
  // Participants table — kept as distinct label lists (not one merged
  // array) specifically so the table can render three differently-colored
  // <th colSpan> bands instead of one, mirroring how the data is actually
  // sourced (registrant-answered vs. two different admin-assigned scopes).
  const buildCollectedFieldLabels = (): string[] => {
    const labels = ['Age'];
    for (const item of catalogItems) {
      for (const f of item.customFields || []) {
        if (!labels.includes(f.label)) labels.push(f.label);
      }
      if (item.isActivity) {
        for (const et of item.entryTypes || []) {
          for (const f of (et.participantFields || []).slice(1)) {
            if (!labels.includes(f.label)) labels.push(f.label);
          }
        }
      }
    }
    return labels;
  };

  // Admin-assigned operational fields (room, bus, result, ...) — only ever
  // populated on General Attendance roster rows (see buildParticipantRows).
  const buildEventParticipantFieldLabels = (): string[] => {
    const labels: string[] = [];
    for (const def of participantFieldDefs) {
      if (!labels.includes(def.label)) labels.push(def.label);
    }
    return labels;
  };

  // Staff-assigned, Activity-scoped fields (competition room, score, ...) —
  // only ever populated on that item's own Activity rows (see
  // buildParticipantRows). Distinct from the event-wide fields above since
  // the same person entered in two Activities needs a different value in
  // each — see ItemConfig.participantFieldDefs.
  const buildActivityParticipantFieldLabels = (): string[] => {
    const labels: string[] = [];
    for (const item of catalogItems) {
      if (!item.isActivity) continue;
      for (const def of item.participantFieldDefs || []) {
        if (!labels.includes(def.label)) labels.push(def.label);
      }
    }
    return labels;
  };

  const readItemFields = (item: ItemConfig | undefined, customFieldResponses?: string): Record<string, string> => {
    const fields: Record<string, string> = {};
    if (!item || !customFieldResponses) return fields;
    try {
      const cf = JSON.parse(customFieldResponses);
      for (const f of item.customFields) {
        if (cf[f.id]) fields[f.label] = cf[f.id];
      }
    } catch { /* ignore */ }
    return fields;
  };

  // One row per named participant, plus one row per Standard item selection
  // that has no named participants at all (see the isGeneralAttendance/
  // isActivity branches below) — shared by the on-screen table and the
  // Excel export, so both always show exactly the same data.
  const buildParticipantRows = (): ParticipantRow[] => {
    const rows: ParticipantRow[] = [];
    for (const r of registrations) {
      if (r.registrationStatus === 'cancelled') continue;

      // General Attendance roster — one row per named person, sharing the
      // GA item's own item-level answers (previously never shown at all).
      if (r.participants.length > 0) {
        const gaItem = catalogItems.find((it) => it.isGeneralAttendance);
        const gaSelection = gaItem ? r.itemSelections.find((s) => s.itemId === gaItem.id && s.status !== 'cancelled') : undefined;
        const gaFields = readItemFields(gaItem, gaSelection?.customFieldResponses);
        let first = true;
        for (const p of r.participants) {
          if (!p.name.trim()) continue;
          const assignedFieldValues: Record<string, string> = {};
          for (const f of describeAssignedFields(p.assignedFields, participantFieldDefs)) assignedFieldValues[f.label] = f.value;
          rows.push({
            registrationId: r.id,
            participantId: p.id, itemSelectionId: '', participantIndex: null, itemId: gaItem?.id || '',
            isNewSelection: first,
            registeredBy: r.contactName, email: r.contactEmail,
            itemLabel: gaItem?.name || 'General Attendance', entrySubLabel: '',
            behavior: 'General Attendance',
            participantName: p.name, quantity: null,
            fields: { ...gaFields, ...(p.age ? { Age: p.age } : {}), ...assignedFieldValues },
            amount: null,
            status: r.registrationStatus || 'confirmed', registeredAt: r.createdAt,
          });
          first = false;
        }
      }

      for (const sel of r.itemSelections) {
        if (sel.status === 'cancelled') continue;
        const catalogItem = catalogItems.find((it) => it.id === sel.itemId);
        if (catalogItem?.isGeneralAttendance) continue; // already emitted above via the roster
        const entryType = sel.entryTypeKey ? catalogItem?.entryTypes?.find((et) => et.key === sel.entryTypeKey) : undefined;
        const itemFields = readItemFields(catalogItem, sel.customFieldResponses);

        // Standard item: no participant-identity field exists in the schema
        // at all — its only "who" is the registration's own contactName.
        if (!sel.participantNames) {
          const quantity = parseInt(sel.quantity, 10) || 1;
          rows.push({
            registrationId: r.id,
            participantId: '', itemSelectionId: '', participantIndex: null, itemId: '',
            isNewSelection: true,
            registeredBy: r.contactName, email: r.contactEmail,
            itemLabel: sel.itemName, entrySubLabel: '',
            behavior: 'Standard',
            participantName: r.contactName, quantity: quantity > 1 ? quantity : null,
            fields: itemFields,
            amount: parseFloat(sel.priceCharged || '0'),
            status: r.registrationStatus || 'confirmed', registeredAt: r.createdAt,
          });
          continue;
        }

        // Activity entry: named participants live in participantNames.
        // Indexed over the full (unfiltered) array — not the filtered list
        // below — since participantIndex on upload/update must match the
        // position in the stored JSON array (see
        // updateItemSelectionParticipantAssignedFields).
        let answers: EntryParticipantAnswer[] = [];
        try { answers = JSON.parse(sel.participantNames); } catch { continue; }
        let first = true;
        answers.forEach((a, participantIndex) => {
          if (!a.name?.trim()) return;
          const participantFields: Record<string, string> = {};
          for (const f of (entryType?.participantFields || []).slice(1)) {
            if (a.fields?.[f.id]) participantFields[f.label] = a.fields[f.id];
          }
          // Staff-assigned, Activity-scoped fields (competition room,
          // score, ...) — see ItemConfig.participantFieldDefs.
          const assignedFields: Record<string, string> = {};
          for (const def of catalogItem?.participantFieldDefs || []) {
            const v = a.assignedFields?.[def.key];
            if (v !== '' && v != null) assignedFields[def.label] = String(v);
          }
          rows.push({
            registrationId: r.id,
            participantId: '', itemSelectionId: sel.id, participantIndex, itemId: catalogItem?.id || '',
            isNewSelection: first,
            registeredBy: r.contactName, email: r.contactEmail,
            itemLabel: sel.itemName, entrySubLabel: entryType?.label || '',
            behavior: 'Activity',
            participantName: a.name, quantity: null,
            fields: { ...itemFields, ...participantFields, ...assignedFields },
            // An entry's price is charged once for the whole entry (e.g. one
            // $54 charge for a 3-person Group), not per participant — shown
            // on every row of that entry since there's no per-head split to
            // show instead.
            amount: parseFloat(sel.priceCharged || '0'),
            status: r.registrationStatus || 'confirmed', registeredAt: r.createdAt,
          });
          first = false;
        });
      }
    }
    return rows;
  };

  const collectedFieldLabels = useMemo(buildCollectedFieldLabels, [catalogItems]);
  const eventParticipantFieldLabels = useMemo(buildEventParticipantFieldLabels, [participantFieldDefs]);
  const activityParticipantFieldLabels = useMemo(buildActivityParticipantFieldLabels, [catalogItems]);
  // Flat union of all three groups, in display order — only for contexts
  // that don't care about the grouping (the full Participants Excel export,
  // the "No matching participants" colSpan count).
  const allFieldLabels = useMemo(
    () => [...collectedFieldLabels, ...eventParticipantFieldLabels, ...activityParticipantFieldLabels],
    [collectedFieldLabels, eventParticipantFieldLabels, activityParticipantFieldLabels],
  );
  const participantRows = useMemo(buildParticipantRows, [registrations, catalogItems, participantFieldDefs]);

  const [showParticipantFilters, setShowParticipantFilters] = useState(false);
  const [participantFilters, setParticipantFilters] = useState({
    registeredBy: '', email: '', itemLabel: '', behavior: '', participantName: '', status: '',
  });
  // One text filter per dynamic "Collected Fields" column (Age, Grade, Room
  // Number, ...), keyed by field label same as row.fields — separate from
  // participantFilters since the set of columns itself varies per event.
  const [participantFieldFilters, setParticipantFieldFilters] = useState<Record<string, string>>({});
  const setParticipantFilter = (key: keyof typeof participantFilters, value: string) => {
    setParticipantFilters((prev) => ({ ...prev, [key]: value }));
    setParticipantPage(1);
  };
  const setParticipantFieldFilter = (label: string, value: string) => {
    setParticipantFieldFilters((prev) => ({ ...prev, [label]: value }));
    setParticipantPage(1);
  };
  const toggleParticipantFilters = () => {
    if (showParticipantFilters) {
      setParticipantFilters({ registeredBy: '', email: '', itemLabel: '', behavior: '', participantName: '', status: '' });
      setParticipantFieldFilters({});
      setParticipantPage(1);
    }
    setShowParticipantFilters((v) => !v);
  };
  const PARTICIPANT_PAGE_SIZE = 25;
  const [participantPage, setParticipantPage] = useState(1);
  // Dynamic field columns and Qty/Amount/Registered At are sortable by key
  // (e.g. 'field:Room Number'); Item Behavior stays filter-only (its three
  // categorical values have no meaningful order beyond the dropdown filter).
  const [participantSort, setParticipantSort] = useState<{ key: string; dir: 'asc' | 'desc' } | null>(null);
  const toggleParticipantSort = (key: string) => {
    setParticipantSort((prev) => {
      if (!prev || prev.key !== key) return { key, dir: 'asc' };
      if (prev.dir === 'asc') return { key, dir: 'desc' };
      return null;
    });
  };
  // reactKey defaults to sortKey but can be overridden when the same field
  // label appears in two different groups (e.g. an event-level "Room" field
  // and an activity-level "Room" field) — sortKey stays shared (both look up
  // the same row.fields[label]) while reactKey keeps React's list keys
  // unique across the three separately-rendered column groups.
  const participantSortHeader = (label: string, sortKey: string, extraClassName = '', reactKey: string = sortKey) => (
    <th
      key={reactKey}
      className={`px-3 py-2 font-sans text-xs font-semibold text-gray-700 dark:text-gray-300 whitespace-nowrap cursor-pointer select-none hover:text-primary-600 dark:hover:text-primary-400 ${extraClassName}`}
      onClick={() => toggleParticipantSort(sortKey)}
    >
      {label}
      <SortIcon dir={participantSort?.key === sortKey ? participantSort.dir : null} />
    </th>
  );
  const participantStatuses = useMemo(() => Array.from(new Set(participantRows.map((r) => r.status))).sort(), [participantRows]);
  const filteredParticipantRows = useMemo(() => {
    const { registeredBy, email, itemLabel, behavior, participantName, status } = participantFilters;
    const fieldFilterEntries = Object.entries(participantFieldFilters).filter(([, v]) => v);
    if (!registeredBy && !email && !itemLabel && !behavior && !participantName && !status && fieldFilterEntries.length === 0) return participantRows;
    return participantRows.filter((row) =>
      (!registeredBy || row.registeredBy.toLowerCase().includes(registeredBy.toLowerCase())) &&
      (!email || row.email.toLowerCase().includes(email.toLowerCase())) &&
      (!itemLabel || row.itemLabel.toLowerCase().includes(itemLabel.toLowerCase())) &&
      (!behavior || row.behavior === behavior) &&
      (!participantName || row.participantName.toLowerCase().includes(participantName.toLowerCase())) &&
      (!status || row.status === status) &&
      fieldFilterEntries.every(([label, value]) => (row.fields[label] || '').toLowerCase().includes(value.toLowerCase())),
    );
  }, [participantRows, participantFilters, participantFieldFilters]);
  const isParticipantFiltered = Object.values(participantFilters).some(Boolean) || Object.values(participantFieldFilters).some(Boolean);
  const getParticipantSortValue = (row: ParticipantRow, key: string): string | number => {
    if (key.startsWith('field:')) return row.fields[key.slice(6)] || '';
    if (key === 'quantity') return row.quantity ?? -Infinity;
    if (key === 'amount') return row.amount ?? -Infinity;
    if (key === 'registeredAt' || key === 'registeredBy' || key === 'email' || key === 'itemLabel' || key === 'participantName' || key === 'status') return row[key] || '';
    return '';
  };
  const sortedParticipantRows = useMemo(() => {
    if (!participantSort) return filteredParticipantRows;
    const { key, dir } = participantSort;
    return [...filteredParticipantRows].sort((a, b) => {
      const av = getParticipantSortValue(a, key);
      const bv = getParticipantSortValue(b, key);
      const cmp = typeof av === 'number' && typeof bv === 'number'
        ? av - bv
        : String(av).localeCompare(String(bv), undefined, { numeric: true });
      return dir === 'desc' ? -cmp : cmp;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filteredParticipantRows, participantSort]);
  const participantTotalPages = Math.max(1, Math.ceil(filteredParticipantRows.length / PARTICIPANT_PAGE_SIZE));
  const participantEffectivePage = Math.min(Math.max(1, participantPage), participantTotalPages);
  const pagedParticipantRows = sortedParticipantRows.slice(
    (participantEffectivePage - 1) * PARTICIPANT_PAGE_SIZE,
    participantEffectivePage * PARTICIPANT_PAGE_SIZE,
  );

  // Join-key columns come first so handleParticipantsExcelUpload can map an
  // edited row back to its record — looked up by header name, not position,
  // so reordering/adding display columns here never breaks the upload.
  const PARTICIPANT_ID_COLUMNS = ['Registration ID', 'Participant ID', 'Item Selection ID', 'Participant Index', 'Item ID'];
  // Sentinel written into an admin-assigned field's cell when that field
  // doesn't apply to the row at all (an event-level field like Bus Number on
  // an Activity row, or an activity-level field like Room on a General
  // Attendance row, or on a different item's Activity row) — distinct from
  // a blank cell, which means the field applies but hasn't been assigned a
  // value yet. Without this, both look identical in the sheet and it's easy
  // to fill in the wrong row's cell, silently dropped on upload. Treated as
  // blank on re-upload — see hasValue below — so round-tripping an
  // unedited file is a no-op.
  const NOT_APPLICABLE = 'N/A';
  const hasValue = (v: string) => v !== '' && v.toUpperCase() !== NOT_APPLICABLE;
  const exportParticipantsExcel = async () => {
    const { downloadExcel } = await import('@/lib/excel-export');
    const columns = [
      { header: 'Registration ID', value: (row: ParticipantRow) => row.registrationId },
      { header: 'Participant ID', value: (row: ParticipantRow) => row.participantId },
      { header: 'Item Selection ID', value: (row: ParticipantRow) => row.itemSelectionId },
      { header: 'Participant Index', value: (row: ParticipantRow) => row.participantIndex ?? '' },
      { header: 'Item ID', value: (row: ParticipantRow) => row.itemId },
      { header: 'Registered By', value: (row: ParticipantRow) => row.registeredBy },
      { header: 'Email', value: (row: ParticipantRow) => row.email },
      { header: 'Item Label', value: (row: ParticipantRow) => row.itemLabel },
      { header: 'Item Behavior', value: (row: ParticipantRow) => (row.entrySubLabel ? `${row.behavior} — ${row.entrySubLabel}` : row.behavior) },
      { header: 'Participant Name', value: (row: ParticipantRow) => row.participantName },
      { header: 'Qty', value: (row: ParticipantRow) => row.quantity ?? '' },
      ...collectedFieldLabels.map((label) => ({ header: label, value: (row: ParticipantRow) => row.fields[label] || '' })),
      ...eventParticipantFieldLabels.map((label) => ({
        header: label,
        value: (row: ParticipantRow) => (row.behavior === 'General Attendance' ? row.fields[label] || '' : NOT_APPLICABLE),
      })),
      ...activityParticipantFieldLabels.map((label) => ({
        header: label,
        value: (row: ParticipantRow) => {
          const item = catalogItems.find((it) => it.id === row.itemId);
          return row.behavior === 'Activity' && item?.participantFieldDefs?.some((d) => d.label === label)
            ? row.fields[label] || ''
            : NOT_APPLICABLE;
        },
      })),
      { header: 'Amount', value: (row: ParticipantRow) => row.amount ?? '' },
      { header: 'Status', value: (row: ParticipantRow) => row.status },
      { header: 'Registered At', value: (row: ParticipantRow) => (row.registeredAt ? formatDate(row.registeredAt) : '') },
    ];
    // Exports exactly what's on screen — filtered and sorted — not the full
    // roster, so filtering down to a group, editing the sheet, and
    // re-uploading only touches that group (handleParticipantsExcelUpload
    // only ever processes rows actually present in the uploaded file).
    const suffix = isParticipantFiltered ? 'participants_filtered' : 'participants';
    await downloadExcel(`${(event?.name || 'event').replace(/[^a-zA-Z0-9]/g, '_')}_${suffix}.xlsx`, 'Participants', columns, sortedParticipantRows);
  };

  // Re-uploads the sheet exportParticipantsExcel produced, after edits —
  // one combined download/upload round-trip instead of a separate
  // "Participant Info" sheet, per explicit request not to make admins
  // juggle multiple participant-related Excel files. Only the admin-assigned
  // field columns (event-level + activity-level Participant Fields,
  // configured in Items Config) are written back; Qty/Amount/Status/
  // Registered At and the registrant-answered columns are display-only and
  // ignored here. A Participant ID identifies a General Attendance roster
  // row; an Item Selection ID + Participant Index + Item ID identify an
  // Activity entry row instead, since Activity participants have no DB row
  // of their own — a row with neither (a Standard item) is skipped. Both
  // bulk endpoints fire at most once each (batched, not per-row), and their
  // results are combined into one toast. A row with every field column
  // blank is skipped, not cleared.
  const handleParticipantsExcelUpload = async (file: File) => {
    if (eventParticipantFieldLabels.length === 0 && activityParticipantFieldLabels.length === 0) {
      toast('No Participant Fields configured in Items Config — nothing to update', { icon: 'ℹ️' });
      return;
    }
    setUploadingParticipantsExcel(true);
    try {
      const ExcelJS = (await import('exceljs')).default;
      const workbook = new ExcelJS.Workbook();
      // exceljs types this as Buffer but its runtime load() accepts an
      // ArrayBuffer directly (there's no Node Buffer in the browser).
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await workbook.xlsx.load(await file.arrayBuffer() as any);
      const sheet = workbook.worksheets[0];
      if (!sheet) { toast.error('Sheet has no data'); return; }

      const headerIndex: Record<string, number> = {};
      sheet.getRow(1).eachCell((cell, colNumber) => {
        const text = String(cell.value ?? '').trim();
        if (text) headerIndex[text] = colNumber;
      });
      if (PARTICIPANT_ID_COLUMNS.some((h) => !headerIndex[h])) {
        toast.error('This file is missing the ID columns this sheet was exported with — re-download Participants Excel and edit that file directly');
        return;
      }
      const cellText = (row: ReturnType<typeof sheet.getRow>, header: string) => String(row.getCell(headerIndex[header]).value ?? '').trim();

      const eventUpdates: { participantId: string; assignedFields: Record<string, unknown> }[] = [];
      const activityUpdates: { registrationId: string; itemSelectionId: string; participantIndex: number; assignedFields: Record<string, unknown> }[] = [];
      const parseErrors: string[] = [];

      for (let i = 2; i <= sheet.rowCount; i++) {
        const row = sheet.getRow(i);
        const registrationId = cellText(row, 'Registration ID');
        const participantId = cellText(row, 'Participant ID');
        const itemSelectionId = cellText(row, 'Item Selection ID');
        const participantIndex = parseInt(cellText(row, 'Participant Index'), 10);
        const itemId = cellText(row, 'Item ID');
        const name = cellText(row, 'Participant Name');

        if (participantId) {
          const assignedFields: Record<string, string> = {};
          for (const label of eventParticipantFieldLabels) {
            const col = headerIndex[label];
            if (!col) continue;
            const value = String(row.getCell(col).value ?? '').trim();
            const def = participantFieldDefs.find((d) => d.label === label);
            if (hasValue(value) && def) assignedFields[def.key] = value;
          }
          if (Object.keys(assignedFields).length > 0) eventUpdates.push({ participantId, assignedFields });
          // An Activity-only column filled in on a General Attendance row has
          // nowhere to go (it's per-entry, not per-person) — flag it instead
          // of silently dropping it, since the row looks editable either way.
          const strayActivityLabels = activityParticipantFieldLabels.filter((label) => {
            const col = headerIndex[label];
            return col && hasValue(String(row.getCell(col).value ?? '').trim());
          });
          if (strayActivityLabels.length > 0) {
            parseErrors.push(`Row ${i} (${name}): ${strayActivityLabels.join(', ')} only applies to that person's Activity row(s), not General Attendance — ignored here`);
          }
        } else if (itemSelectionId && !isNaN(participantIndex) && itemId) {
          const item = catalogItems.find((it) => it.id === itemId);
          const assignedFields: Record<string, string> = {};
          for (const label of activityParticipantFieldLabels) {
            const col = headerIndex[label];
            if (!col) continue;
            const value = String(row.getCell(col).value ?? '').trim();
            if (!hasValue(value)) continue;
            const def = item?.participantFieldDefs?.find((d) => d.label === label);
            if (def) assignedFields[def.key] = value;
          }
          if (Object.keys(assignedFields).length > 0) activityUpdates.push({ registrationId, itemSelectionId, participantIndex, assignedFields });
          else if (!item) parseErrors.push(`Row ${i} (${name || itemSelectionId}): unknown Item ID`);
          // An event-level column (General Attendance-only) filled in on an
          // Activity row has nowhere to go — same reasoning as above, in
          // reverse. This is the mistake that's easy to make: the column is
          // visible (and blank) on every Activity row for a person who also
          // has a General Attendance row, since the table shares one column
          // set across all three row types.
          const strayEventLabels = eventParticipantFieldLabels.filter((label) => {
            const col = headerIndex[label];
            return col && hasValue(String(row.getCell(col).value ?? '').trim());
          });
          if (strayEventLabels.length > 0) {
            parseErrors.push(`Row ${i} (${name || itemSelectionId}): ${strayEventLabels.join(', ')} only applies to that person's General Attendance row, not this Activity entry — ignored here`);
          }
        }
      }

      let updatedCount = 0;
      if (eventUpdates.length > 0) {
        const res = await fetch(`/api/events/${eventId}/items-registrations/participants/assigned-fields-bulk`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ updates: eventUpdates }),
        });
        const json = await res.json();
        if (json.success) {
          updatedCount += json.data.updated;
          for (const e of json.data.errors || []) parseErrors.push(`${e.participantId}: ${e.error}`);
        } else {
          parseErrors.push(json.error || 'Bulk update failed (event fields)');
        }
      }
      if (activityUpdates.length > 0) {
        const res = await fetch(`/api/events/${eventId}/items-registrations/items/assigned-fields-bulk`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ updates: activityUpdates }),
        });
        const json = await res.json();
        if (json.success) {
          updatedCount += json.data.updated;
          for (const e of json.data.errors || []) parseErrors.push(`${e.itemSelectionId} #${e.participantIndex}: ${e.error}`);
        } else {
          parseErrors.push(json.error || 'Bulk update failed (activity fields)');
        }
      }

      if (updatedCount > 0) {
        toast.success(`Updated ${updatedCount} participant${updatedCount === 1 ? '' : 's'}`);
        await load();
      } else if (parseErrors.length === 0) {
        toast('No rows had fields filled in', { icon: 'ℹ️' });
      }
      if (parseErrors.length > 0) toast.error(`${parseErrors.length} row(s) failed:\n${parseErrors.slice(0, 5).join('\n')}`, { duration: 10000 });
    } catch {
      toast.error('Failed to read the uploaded file');
    } finally {
      setUploadingParticipantsExcel(false);
    }
  };

  const rows = registrations.map((r) => ({ ...r, type: r.memberId ? 'Member' : 'Guest', paymentDisplay: r.paymentStatus === 'paid' ? 'Paid' : 'Unpaid' }));

  const columns: Column<Registration & { type: string; paymentDisplay: string }>[] = [
    { key: 'contactName', header: 'Contact', sortable: true, filterable: true, render: (item) => (
      <div className="flex flex-col">
        <span className="font-medium text-gray-900 dark:text-gray-100">{item.contactName}</span>
        <span className="text-xs text-gray-500 dark:text-gray-400">{item.contactEmail}</span>
        {item.contactPhone && <span className="text-xs text-gray-500 dark:text-gray-400">{item.contactPhone}</span>}
      </div>
    )},
    { key: 'type', header: 'Type', sortable: true, filterable: true, filterOptions: ['Member', 'Guest'], render: (item) => <StatusBadge status={item.type} /> },
    { key: 'participants', header: 'Attendees', sortable: true, sortFn: (a, b) => (a.participants.length || parseInt(a.attendeeCount, 10) || 0) - (b.participants.length || parseInt(b.attendeeCount, 10) || 0), render: (item) => (
      <span className="text-sm text-gray-600 dark:text-gray-400">👥 {item.participants.length || item.attendeeCount}</span>
    )},
    { key: 'totalPrice', header: 'Amount', sortable: true, sortFn: (a, b) => parseAmount(a.totalPrice) - parseAmount(b.totalPrice), render: (item) => {
      const price = parseAmount(item.totalPrice);
      return price > 0 ? <span className="text-sm font-medium">{formatCurrency(price)}</span> : <span className="text-xs text-gray-400 dark:text-gray-500">Free</span>;
    }},
    { key: 'paymentDisplay', header: 'Payment', sortable: true, filterable: true, filterOptions: ['Paid', 'Unpaid'], sortFn: (a, b) => Number(a.paymentStatus === 'paid') - Number(b.paymentStatus === 'paid'), render: (item) => paymentBadge(item) },
    { key: 'registrationStatus', header: 'Status', sortable: true, filterable: true, filterOptions: ['confirmed', 'waitlist', 'cancelled'], render: (item) => registrationStatusBadge(item.registrationStatus) },
    { key: 'checkedIn', header: 'Checked In', sortable: true, sortFn: (a, b) => {
      const ratio = (r: typeof a) => r.participants.length === 0 ? -1 : r.participants.filter((p) => p.checkedInAt).length / r.participants.length;
      return ratio(a) - ratio(b);
    }, render: (item) => {
      const checkedIn = item.participants.filter((p) => p.checkedInAt).length;
      return item.participants.length === 0 ? (
        <span className="text-xs text-gray-400 dark:text-gray-500">—</span>
      ) : (
        <span className={`text-sm ${checkedIn === item.participants.length ? 'text-green-600 dark:text-green-400' : 'text-gray-600 dark:text-gray-400'}`}>
          {checkedIn}/{item.participants.length}
        </span>
      );
    }},
    // Only shown when this event actually tracks checkout — Checked Out is
    // meaningless clutter for the vast majority of events that don't (see
    // Event.checkoutEnabled).
    ...(event?.checkoutEnabled === 'true' ? [{
      key: 'checkedOut', header: 'Checked Out', sortable: true, sortFn: (a: Registration, b: Registration) => {
        const ratio = (r: Registration) => r.participants.length === 0 ? -1 : r.participants.filter((p) => p.checkedOutAt).length / r.participants.length;
        return ratio(a) - ratio(b);
      }, render: (item: Registration) => {
        const checkedOutParticipants = item.participants.filter((p) => p.checkedOutAt);
        if (item.participants.length === 0 || checkedOutParticipants.length === 0) {
          return <span className="text-xs text-gray-400 dark:text-gray-500">—</span>;
        }
        const latest = checkedOutParticipants.map((p) => p.checkedOutAt).sort().slice(-1)[0];
        const allCheckedOut = checkedOutParticipants.length === item.participants.length;
        return (
          <div className="flex flex-col">
            <span className={`text-sm flex items-center gap-1 ${allCheckedOut ? 'text-blue-600 dark:text-blue-400' : 'text-gray-600 dark:text-gray-400'}`}>
              <HiOutlineCheckCircle className="w-3.5 h-3.5" /> {checkedOutParticipants.length}/{item.participants.length}
            </span>
            <span className="text-[11px] text-gray-400 dark:text-gray-500">{formatTimeCSTShort(latest!)}</span>
          </div>
        );
      },
    }] : []),
    { key: 'actions', header: 'Actions', render: (item) => (
      <button onClick={() => openDetail(item)} className="text-primary-600 hover:text-primary-700 text-xs font-medium">
        Manage
      </button>
    )},
  ];

  if (loading) return <div className="p-6 text-sm text-gray-500 dark:text-gray-400">Loading…</div>;

  return (
    <>
      <PageHeader
        title={event?.name || 'Event Dashboard'}
        description={event ? `${formatDate(event.date)} — ${event.status === 'Upcoming' && event.date === todayCST() ? 'Today' : event.status}` : ''}
        action={
          <Link href="/event-management" className="btn-secondary flex items-center gap-2" title="Back to Events">
            <HiOutlineArrowLeft className="w-4 h-4" /> Back to Events
          </Link>
        }
      />

      {/* Quick Access Buttons */}
      <div className="flex flex-wrap gap-3 mb-6">
        <a href={`/events/${eventId}/home`} target="_blank" rel="noopener noreferrer" className="btn-secondary flex items-center gap-2 text-sm">
          <HiOutlineHome className="w-4 h-4" /> Event Home
        </a>
        <a href={`/events/${eventId}/register`} target="_blank" rel="noopener noreferrer" className="btn-secondary flex items-center gap-2 text-sm">
          <HiOutlineClipboardDocumentList className="w-4 h-4" /> Registration Page
        </a>
        <a href={`/events/${eventId}/checkin`} target="_blank" rel="noopener noreferrer" className="btn-secondary flex items-center gap-2 text-sm">
          <HiOutlineCheckCircle className="w-4 h-4" /> Check-in Page
        </a>
        <Link href={`/event-management/${eventId}/items-config`} className="btn-secondary flex items-center gap-2 text-sm">
          <HiOutlinePencilSquare className="w-4 h-4" /> Edit Event
        </Link>
        <button onClick={exportCsv} className="btn-secondary flex items-center gap-2 text-sm" title="Download registrations as CSV">
          <HiOutlineDocumentArrowDown className="w-4 h-4" /> Registration CSV
        </button>
        <button
          onClick={() => setShowAddRegistration(true)}
          className="btn-secondary flex items-center gap-2 text-sm"
          title="Manually record a registration — for reconciling a payment that never produced a registration row"
        >
          <HiOutlinePlus className="w-4 h-4" /> Add Registration
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-4 gap-6">
        {/* Left column -- 3/4 */}
        <div className="lg:col-span-3 space-y-6">
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-4">
            <StatCard title="Pre-Registered" value={String(active.length)} icon={<HiOutlineTicket className="w-5 h-5" />} tooltip="Total registrations before event day" />
            <StatCard title="Checked In" value={String(totalCheckins)} icon={<HiOutlineCheckCircle className="w-5 h-5" />} tooltip="Total attendees checked in at the event" />
            {waitlisted > 0 && (
              <StatCard title="Waitlisted" value={String(waitlisted)} icon={<HiOutlineTicket className="w-5 h-5" />} tooltip="Registrations on the waitlist" trend="down" />
            )}
            {cancelled > 0 && (
              <StatCard title="Cancelled" value={String(cancelled)} icon={<HiOutlineXCircle className="w-5 h-5" />} tooltip="Cancelled registrations" />
            )}
            <StatCard title="Reg. Headcount" value={String(totalAttendees)} icon={<HiOutlineIdentification className="w-5 h-5" />} tooltip="Total participants across registrations" />
            <StatCard title="Actual Headcount" value={String(totalCheckins)} icon={<HiOutlineArrowTrendingUp className="w-5 h-5" />} tooltip="Total participants actually checked in" />
          </div>

          <div className="flex justify-end mb-2">
            <Link href={`/accounting?eventId=${eventId}`} className="text-sm text-primary-600 dark:text-primary-400 hover:underline">
              View full financial breakdown &rarr;
            </Link>
          </div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-4">
            <StatCard title="Gross Income" value={formatCurrency(financials.totalIncome)} icon={<HiOutlineBanknotes className="w-5 h-5" />} tooltip="Before refunds: all income tagged to this event — registrations, sponsorships, and manual entries. Refunds shown separately" trend={financials.totalIncome > 0 ? 'up' : undefined} />
            <StatCard title="Expenses" value={formatCurrency(financials.totalExpenses)} icon={<HiOutlineBanknotes className="w-5 h-5" />} tooltip="Total expenses for this event" trend={financials.totalExpenses > 0 ? 'down' : undefined} />
            <StatCard title="Refunds" value={formatCurrency(financials.totalRefunds)} icon={<HiOutlineBanknotes className="w-5 h-5" />} tooltip="Money paid back out — not an expense, but subtracted from Net Income" trend={financials.totalRefunds > 0 ? 'down' : undefined} />
            <StatCard title="Net Income" value={formatCurrency(financials.netBalance)} subtitle="Gross Income − Refunds − Expenses" icon={<HiOutlineBanknotes className="w-5 h-5" />} tooltip="Gross Income minus Expenses and Refunds" trend={financials.netBalance >= 0 ? 'up' : 'down'} />
          </div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <StatCard
              title="Unreconciled Payments"
              value={String(unmatchedPaymentsCount)}
              icon={<HiOutlineExclamationTriangle className={`w-5 h-5 ${unmatchedPaymentsCount > 0 ? 'text-red-600 dark:text-red-400' : ''}`} />}
              tooltip="Collected payments tagged to this event with no matching registration — see Add Registration (Manual Entry) to link them"
              trend={unmatchedPaymentsCount > 0 ? 'down' : undefined}
              className={unmatchedPaymentsCount > 0 ? 'border-l-4 border-yellow-400' : ''}
            />
            <StatCard title="Unpaid" value={formatCurrency(totalUnpaid)} icon={<HiOutlineBanknotes className="w-5 h-5" />} tooltip="Outstanding amount from unpaid registrations" trend={totalUnpaid > 0 ? 'down' : undefined} />
            <StatCard title="Paid" value={`${paidCount} of ${active.length}`} icon={<HiOutlineBanknotes className="w-5 h-5" />} tooltip="Number of registrations that have paid" />
            <StatCard title="Attendees" value={String(totalAttendees)} icon={<HiOutlineUserGroup className="w-5 h-5" />} />
          </div>

          <div>
            <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100 mb-3">Registrations</h2>
            <DataTable columns={columns} data={rows} emptyMessage="No registrations yet" onRowClick={(item) => openDetail(item)} pageSize={25} />
          </div>

          <div>
            <div className="flex items-center justify-between mb-3">
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">Participants</h2>
                  {isParticipantFiltered && (
                    <span className="text-xs font-medium text-primary-700 dark:text-primary-300 bg-primary-100 dark:bg-primary-900/40 rounded-full px-2 py-0.5">
                      {filteredParticipantRows.length} of {participantRows.length}
                    </span>
                  )}
                </div>
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">One row per person — amber columns are every question this event actually asks, indigo is event-level admin fields, violet is activity-level admin fields.</p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  onClick={toggleParticipantFilters}
                  className={`flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors ${
                    showParticipantFilters
                      ? 'bg-primary-100 text-primary-700 dark:bg-primary-900/40 dark:text-primary-300'
                      : 'text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-700/50'
                  }`}
                >
                  <HiOutlineFunnel className="w-3.5 h-3.5" /> {showParticipantFilters ? 'Hide Filters' : 'Filter'}
                </button>
                <button onClick={exportParticipantsExcel} className="btn-secondary flex items-center gap-2 text-sm shrink-0" title="Download this table as Excel">
                  <HiOutlineDocumentArrowDown className="w-4 h-4" /> Participants Excel
                </button>
                <input
                  ref={participantsExcelFileInputRef}
                  type="file"
                  accept=".xlsx"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (file) handleParticipantsExcelUpload(file);
                  }}
                />
                <button
                  onClick={() => participantsExcelFileInputRef.current?.click()}
                  disabled={uploadingParticipantsExcel}
                  className="btn-secondary flex items-center gap-2 text-sm shrink-0 disabled:opacity-60"
                  title="Upload an edited Participants Excel sheet — updates the event-level and activity-level Participant Field columns (configured in Items Config); a row with every field column blank is skipped, not cleared"
                >
                  <HiOutlineDocumentArrowUp className="w-4 h-4" /> {uploadingParticipantsExcel ? 'Uploading…' : 'Upload Participants Excel'}
                </button>
              </div>
            </div>
            {participantRows.length === 0 ? (
              <div className="card p-6 text-center text-sm text-gray-400 dark:text-gray-500">No participants yet</div>
            ) : (
              <div className="card p-0 overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="min-w-full text-xs font-mono tabular-nums">
                    <thead>
                      <tr className="text-left border-b border-gray-200 dark:border-gray-700">
                        <th colSpan={2} className="px-3 py-1.5 font-sans text-[10px] font-bold uppercase tracking-wider text-gray-400 dark:text-gray-500 bg-gray-50 dark:bg-gray-900/40">Registrant</th>
                        <th colSpan={4} className="px-3 py-1.5 font-sans text-[10px] font-bold uppercase tracking-wider text-gray-400 dark:text-gray-500 bg-gray-50 dark:bg-gray-900/40">Item</th>
                        {collectedFieldLabels.length > 0 && (
                          <th colSpan={collectedFieldLabels.length} className="px-3 py-1.5 font-sans text-[10px] font-bold uppercase tracking-wider text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-900/20">
                            Collected Fields
                          </th>
                        )}
                        {eventParticipantFieldLabels.length > 0 && (
                          <th colSpan={eventParticipantFieldLabels.length} className="px-3 py-1.5 font-sans text-[10px] font-bold uppercase tracking-wider text-indigo-700 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-900/20">
                            Event Participant Fields
                          </th>
                        )}
                        {activityParticipantFieldLabels.length > 0 && (
                          <th colSpan={activityParticipantFieldLabels.length} className="px-3 py-1.5 font-sans text-[10px] font-bold uppercase tracking-wider text-violet-700 dark:text-violet-400 bg-violet-50 dark:bg-violet-900/20">
                            Activity Participant Fields
                          </th>
                        )}
                        <th colSpan={3} className="px-3 py-1.5 font-sans text-[10px] font-bold uppercase tracking-wider text-gray-400 dark:text-gray-500 bg-gray-50 dark:bg-gray-900/40">Registration</th>
                      </tr>
                      <tr className="text-left border-b-2 border-gray-300 dark:border-gray-600">
                        {participantSortHeader('Registered By', 'registeredBy')}
                        {participantSortHeader('Email', 'email')}
                        {participantSortHeader('Item Label', 'itemLabel')}
                        <th className="px-3 py-2 font-sans text-xs font-semibold text-gray-700 dark:text-gray-300 whitespace-nowrap">Item Behavior</th>
                        {participantSortHeader('Participant Name', 'participantName')}
                        {participantSortHeader('Qty', 'quantity')}
                        {collectedFieldLabels.map((label) => participantSortHeader(label, `field:${label}`, 'bg-amber-50/60 dark:bg-amber-900/10', `collected:${label}`))}
                        {eventParticipantFieldLabels.map((label) => participantSortHeader(label, `field:${label}`, 'bg-indigo-50/60 dark:bg-indigo-900/10', `event:${label}`))}
                        {activityParticipantFieldLabels.map((label) => participantSortHeader(label, `field:${label}`, 'bg-violet-50/60 dark:bg-violet-900/10', `activity:${label}`))}
                        {participantSortHeader('Amount', 'amount')}
                        {participantSortHeader('Status', 'status')}
                        {participantSortHeader('Registered At', 'registeredAt')}
                      </tr>
                      {showParticipantFilters && (
                        <tr className="text-left border-b border-gray-200 dark:border-gray-700 bg-gray-50/50 dark:bg-gray-900/30">
                          <th className="px-3 py-1.5 font-sans font-normal">
                            <input type="text" value={participantFilters.registeredBy} onChange={(e) => setParticipantFilter('registeredBy', e.target.value)} placeholder="Filter..." className="w-full text-xs px-1.5 py-1 rounded border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 placeholder-gray-400" />
                          </th>
                          <th className="px-3 py-1.5 font-sans font-normal">
                            <input type="text" value={participantFilters.email} onChange={(e) => setParticipantFilter('email', e.target.value)} placeholder="Filter..." className="w-full text-xs px-1.5 py-1 rounded border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 placeholder-gray-400" />
                          </th>
                          <th className="px-3 py-1.5 font-sans font-normal">
                            <input type="text" value={participantFilters.itemLabel} onChange={(e) => setParticipantFilter('itemLabel', e.target.value)} placeholder="Filter..." className="w-full text-xs px-1.5 py-1 rounded border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 placeholder-gray-400" />
                          </th>
                          <th className="px-3 py-1.5 font-sans font-normal">
                            <select value={participantFilters.behavior} onChange={(e) => setParticipantFilter('behavior', e.target.value)} className="w-full text-xs px-1.5 py-1 rounded border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300">
                              <option value="">All</option>
                              <option value="General Attendance">General Attendance</option>
                              <option value="Standard">Standard</option>
                              <option value="Activity">Activity</option>
                            </select>
                          </th>
                          <th className="px-3 py-1.5 font-sans font-normal">
                            <input type="text" value={participantFilters.participantName} onChange={(e) => setParticipantFilter('participantName', e.target.value)} placeholder="Filter..." className="w-full text-xs px-1.5 py-1 rounded border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 placeholder-gray-400" />
                          </th>
                          <th className="px-3 py-1.5" />
                          {collectedFieldLabels.map((label) => (
                            <th key={`collected:${label}`} className="px-3 py-1.5 bg-amber-50/60 dark:bg-amber-900/10">
                              <input
                                type="text"
                                value={participantFieldFilters[label] || ''}
                                onChange={(e) => setParticipantFieldFilter(label, e.target.value)}
                                placeholder="Filter..."
                                className="w-full text-xs px-1.5 py-1 rounded border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 placeholder-gray-400"
                              />
                            </th>
                          ))}
                          {eventParticipantFieldLabels.map((label) => (
                            <th key={`event:${label}`} className="px-3 py-1.5 bg-indigo-50/60 dark:bg-indigo-900/10">
                              <input
                                type="text"
                                value={participantFieldFilters[label] || ''}
                                onChange={(e) => setParticipantFieldFilter(label, e.target.value)}
                                placeholder="Filter..."
                                className="w-full text-xs px-1.5 py-1 rounded border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 placeholder-gray-400"
                              />
                            </th>
                          ))}
                          {activityParticipantFieldLabels.map((label) => (
                            <th key={`activity:${label}`} className="px-3 py-1.5 bg-violet-50/60 dark:bg-violet-900/10">
                              <input
                                type="text"
                                value={participantFieldFilters[label] || ''}
                                onChange={(e) => setParticipantFieldFilter(label, e.target.value)}
                                placeholder="Filter..."
                                className="w-full text-xs px-1.5 py-1 rounded border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 placeholder-gray-400"
                              />
                            </th>
                          ))}
                          <th className="px-3 py-1.5" />
                          <th className="px-3 py-1.5 font-sans font-normal">
                            <select value={participantFilters.status} onChange={(e) => setParticipantFilter('status', e.target.value)} className="w-full text-xs px-1.5 py-1 rounded border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 capitalize">
                              <option value="">All</option>
                              {participantStatuses.map((s) => (
                                <option key={s} value={s} className="capitalize">{s}</option>
                              ))}
                            </select>
                          </th>
                          <th className="px-3 py-1.5" />
                        </tr>
                      )}
                    </thead>
                    <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                      {filteredParticipantRows.length === 0 ? (
                        <tr>
                          <td colSpan={9 + allFieldLabels.length} className="px-3 py-8 text-center font-sans text-sm text-gray-400 dark:text-gray-500">No matching participants</td>
                        </tr>
                      ) : pagedParticipantRows.map((row, i) => {
                        const behaviorClass = row.behavior === 'General Attendance'
                          ? 'bg-teal-100 text-teal-800 dark:bg-teal-900/40 dark:text-teal-300'
                          : row.behavior === 'Activity'
                            ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300'
                            : 'bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-300';
                        return (
                          <tr
                            key={i}
                            className={`hover:bg-gray-50 dark:hover:bg-gray-800/50 ${row.isNewSelection && i > 0 ? 'border-t-2 border-gray-200 dark:border-gray-700' : ''}`}
                          >
                            <td className="px-3 py-2 font-sans whitespace-nowrap text-gray-900 dark:text-gray-100">{row.registeredBy}</td>
                            <td className="px-3 py-2 font-sans whitespace-nowrap text-gray-500 dark:text-gray-400">{row.email}</td>
                            <td className="px-3 py-2 font-sans whitespace-nowrap">
                              <span className="font-medium text-gray-900 dark:text-gray-100">{row.itemLabel}</span>
                              {row.entrySubLabel && <span className="block text-[10px] text-gray-400 dark:text-gray-500">{row.entrySubLabel} entry</span>}
                            </td>
                            <td className="px-3 py-2 whitespace-nowrap">
                              <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-sans font-semibold ${behaviorClass}`}>{row.behavior}</span>
                            </td>
                            <td className="px-3 py-2 font-sans whitespace-nowrap text-gray-900 dark:text-gray-100">{row.participantName}</td>
                            <td className="px-3 py-2 text-right whitespace-nowrap text-gray-900 dark:text-gray-100">{row.quantity ?? <span className="text-gray-300 dark:text-gray-600">—</span>}</td>
                            {collectedFieldLabels.map((label) => (
                              <td key={`collected:${label}`} className="px-3 py-2 whitespace-nowrap text-gray-700 dark:text-gray-300 bg-amber-50/30 dark:bg-amber-900/5">
                                {row.fields[label] || <span className="text-gray-300 dark:text-gray-600">—</span>}
                              </td>
                            ))}
                            {eventParticipantFieldLabels.map((label) => (
                              <td key={`event:${label}`} className="px-3 py-2 whitespace-nowrap text-gray-700 dark:text-gray-300 bg-indigo-50/30 dark:bg-indigo-900/5">
                                {row.fields[label] || <span className="text-gray-300 dark:text-gray-600">—</span>}
                              </td>
                            ))}
                            {activityParticipantFieldLabels.map((label) => (
                              <td key={`activity:${label}`} className="px-3 py-2 whitespace-nowrap text-gray-700 dark:text-gray-300 bg-violet-50/30 dark:bg-violet-900/5">
                                {row.fields[label] || <span className="text-gray-300 dark:text-gray-600">—</span>}
                              </td>
                            ))}
                            <td className="px-3 py-2 text-right whitespace-nowrap text-gray-900 dark:text-gray-100">
                              {row.amount != null ? formatCurrency(row.amount) : <span className="text-gray-300 dark:text-gray-600">—</span>}
                            </td>
                            <td className="px-3 py-2 whitespace-nowrap">
                              <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-sans font-semibold bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-300 capitalize">{row.status}</span>
                            </td>
                            <td className="px-3 py-2 font-sans whitespace-nowrap text-gray-500 dark:text-gray-400">{row.registeredAt ? formatDate(row.registeredAt) : ''}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <div className="px-3 py-2 border-t border-gray-200 dark:border-gray-700 font-sans text-xs text-gray-500 dark:text-gray-400 flex items-center justify-between gap-3">
                  <span>
                    {isParticipantFiltered
                      ? `Showing ${filteredParticipantRows.length} of ${participantRows.length} rows`
                      : `Showing ${participantRows.length} ${participantRows.length === 1 ? 'row' : 'rows'}`}
                  </span>
                  {participantTotalPages > 1 && (
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        onClick={() => setParticipantPage((p) => Math.max(1, p - 1))}
                        disabled={participantEffectivePage <= 1}
                        className="px-2 py-1 rounded border border-gray-200 dark:border-gray-600 disabled:opacity-40 hover:bg-gray-100 dark:hover:bg-gray-700/50"
                      >
                        Prev
                      </button>
                      <span>Page {participantEffectivePage} of {participantTotalPages}</span>
                      <button
                        onClick={() => setParticipantPage((p) => Math.min(participantTotalPages, p + 1))}
                        disabled={participantEffectivePage >= participantTotalPages}
                        className="px-2 py-1 rounded border border-gray-200 dark:border-gray-600 disabled:opacity-40 hover:bg-gray-100 dark:hover:bg-gray-700/50"
                      >
                        Next
                      </button>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Right column -- 1/4 */}
        <div className="space-y-6">
          {origin && (
            <QRCodeCard
              url={`${origin}/events/${eventId}/home`}
              title="Event QR Code"
              subtitle="Scan to visit the event page"
            />
          )}

          <div className="card p-4">
            <h3 className="text-sm font-semibold text-gray-900 dark:text-gray-100 mb-3">Event Info</h3>
            <dl className="space-y-2 text-sm">
              <div>
                <dt className="text-gray-500 dark:text-gray-400">Name</dt>
                <dd className="font-medium text-gray-900 dark:text-gray-100">{event?.name}</dd>
              </div>
              <div>
                <dt className="text-gray-500 dark:text-gray-400">Date</dt>
                <dd className="font-medium text-gray-900 dark:text-gray-100">{event ? formatDate(event.date) : ''}</dd>
              </div>
              <div>
                <dt className="text-gray-500 dark:text-gray-400">Status</dt>
                <dd><StatusBadge status={event && event.status === 'Upcoming' && event.date === todayCST() ? 'Today' : (event?.status || '')} /></dd>
              </div>
            </dl>
          </div>

          {(identityConfirmations.google + identityConfirmations.emailOtp) > 0 && (() => {
            const total = identityConfirmations.google + identityConfirmations.emailOtp;
            const googlePct = Math.round((identityConfirmations.google / total) * 100);
            return (
              <div className="card p-4">
                <h3 className="text-sm font-semibold text-gray-900 dark:text-gray-100 mb-1">Identity Confirmations</h3>
                <p className="text-xs text-gray-500 dark:text-gray-400 mb-3">How registrants/check-ins confirmed their identity</p>
                <div className="flex h-2 rounded-full overflow-hidden bg-gray-100 dark:bg-gray-700 mb-3">
                  <div className="bg-blue-500" style={{ width: `${googlePct}%` }} />
                  <div className="bg-amber-400" style={{ width: `${100 - googlePct}%` }} />
                </div>
                <dl className="space-y-2 text-sm">
                  <div className="flex items-center justify-between">
                    <dt className="flex items-center gap-1.5 text-gray-600 dark:text-gray-300">
                      <span className="w-2 h-2 rounded-full bg-blue-500 inline-block" /> Google Sign-in
                    </dt>
                    <dd className="font-medium text-gray-900 dark:text-gray-100">{identityConfirmations.google}</dd>
                  </div>
                  <div className="flex items-center justify-between">
                    <dt className="flex items-center gap-1.5 text-gray-600 dark:text-gray-300">
                      <span className="w-2 h-2 rounded-full bg-amber-400 inline-block" /> Email Code
                    </dt>
                    <dd className="font-medium text-gray-900 dark:text-gray-100">{identityConfirmations.emailOtp}</dd>
                  </div>
                </dl>
              </div>
            );
          })()}
        </div>
      </div>

      {/* Registration Detail Modal */}
      {detailItem && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
          <div className="bg-white dark:bg-gray-800 rounded-lg p-6 max-w-lg w-full max-h-[85vh] overflow-y-auto">
            <div className="flex items-start justify-between mb-4">
              <div>
                <h3 className="text-sm font-semibold text-gray-900 dark:text-gray-100">{detailItem.contactName}</h3>
                <p className="text-xs text-gray-500 dark:text-gray-400">{detailItem.contactEmail}{detailItem.contactPhone ? ` · ${detailItem.contactPhone}` : ''}</p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {registrationStatusBadge(detailItem.registrationStatus)}
                {detailItem.registrationStatus !== 'cancelled' && !editingStatusPayment && (
                  <button
                    onClick={() => openStatusPaymentEdit(detailItem)}
                    className="text-gray-400 hover:text-primary-600 dark:hover:text-primary-400"
                    title="Edit status & payment"
                  >
                    <HiOutlinePencilSquare className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>

            {editingStatusPayment && (
              <div className="mb-4 p-3 border border-gray-200 dark:border-gray-600 rounded-lg bg-gray-50 dark:bg-gray-900/40 space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-gray-500 dark:text-gray-400 mb-1">Registration Status</label>
                    <select
                      value={statusPaymentDraft.registrationStatus}
                      onChange={(e) => setStatusPaymentDraft((prev) => ({ ...prev, registrationStatus: e.target.value as 'confirmed' | 'waitlist' }))}
                      className="w-full text-sm px-2 py-1.5 rounded border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100"
                    >
                      <option value="confirmed">Confirmed</option>
                      <option value="waitlist">Waitlist</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-gray-500 dark:text-gray-400 mb-1">Payment Status</label>
                    <select
                      value={statusPaymentDraft.paymentStatus}
                      onChange={(e) => setStatusPaymentDraft((prev) => ({ ...prev, paymentStatus: e.target.value }))}
                      className="w-full text-sm px-2 py-1.5 rounded border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100"
                    >
                      <option value="">Unpaid</option>
                      <option value="paid">Paid</option>
                    </select>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-gray-500 dark:text-gray-400 mb-1">Amount ($)</label>
                    {/* Always editable, not just while marking Paid — e.g. a
                        General-Attendance-only registration that skipped a
                        paid Activity shows $0/Free and needs its real fee
                        set here before flipping to Unpaid so check-in has a
                        balance to actually collect. */}
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={statusPaymentDraft.totalPrice}
                      onChange={(e) => setStatusPaymentDraft((prev) => ({ ...prev, totalPrice: e.target.value }))}
                      className="w-full text-sm px-2 py-1.5 rounded border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100"
                    />
                  </div>
                  {statusPaymentDraft.paymentStatus === 'paid' && (
                    <div>
                      <label className="block text-xs font-medium text-gray-500 dark:text-gray-400 mb-1">Payment Method</label>
                      <select
                        value={statusPaymentDraft.paymentMethod}
                        onChange={(e) => setStatusPaymentDraft((prev) => ({ ...prev, paymentMethod: e.target.value }))}
                        className="w-full text-sm px-2 py-1.5 rounded border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100"
                      >
                        <option value="">Select method...</option>
                        <option value="cash">Cash</option>
                        <option value="square">Square</option>
                        <option value="paypal">PayPal</option>
                        <option value="zelle">Zelle</option>
                        <option value="Square Reader">Square Reader</option>
                      </select>
                    </div>
                  )}
                </div>
                {statusPaymentDraft.paymentStatus === 'paid' && (
                  <div>
                    <label className="block text-xs font-medium text-gray-500 dark:text-gray-400 mb-1">Transaction ID</label>
                    <input
                      type="text"
                      value={statusPaymentDraft.transactionId}
                      onChange={(e) => setStatusPaymentDraft((prev) => ({ ...prev, transactionId: e.target.value }))}
                      placeholder="Optional"
                      className="w-full text-sm px-2 py-1.5 rounded border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100"
                    />
                  </div>
                )}
                <div className="flex items-center gap-2 justify-end pt-1">
                  <button
                    onClick={() => setEditingStatusPayment(false)}
                    disabled={savingStatusPayment}
                    className="px-2.5 py-1 rounded-lg border border-gray-300 dark:border-gray-600 text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 text-xs font-medium disabled:opacity-50"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={handleSaveStatusPayment}
                    disabled={savingStatusPayment}
                    className="px-2.5 py-1 rounded-lg bg-primary-600 text-white hover:bg-primary-700 text-xs font-semibold disabled:opacity-50"
                  >
                    {savingStatusPayment ? 'Saving…' : 'Save'}
                  </button>
                </div>
              </div>
            )}

            <div className="space-y-4">
              {formConfig.length > 0 && (() => {
                let answers: Record<string, string> = {};
                if (detailItem.customFieldResponses) {
                  try { answers = JSON.parse(detailItem.customFieldResponses); } catch { /* ignore */ }
                }
                const answered = formConfig.filter((f) => answers[f.id]);
                if (answered.length === 0) return null;
                return (
                  <div>
                    <h4 className="text-xs font-semibold uppercase tracking-wide text-gray-400 dark:text-gray-500 mb-1.5">Additional Information</h4>
                    <div className="space-y-1">
                      {answered.map((f) => (
                        <div key={f.id} className="flex items-start gap-2 text-sm">
                          <span className="text-gray-500 dark:text-gray-400 shrink-0">{f.label}:</span>
                          <span className="text-gray-700 dark:text-gray-300">{answers[f.id]}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })()}

              <div>
                {(() => {
                  const pending = detailItem.participants.filter((p) => !p.checkedInAt);
                  // Mirrors checkinItemsParticipants' own hard-stop (event-items.service.ts)
                  // so staff see the block *before* clicking Check In instead of after —
                  // the backend still enforces this regardless of what this button shows.
                  const outstandingBalance = detailItem.paymentStatus === 'paid' ? 0 : parseAmount(detailItem.totalPrice);
                  const paymentBlocked = outstandingBalance > 0;
                  const canCheckin = detailItem.registrationStatus !== 'cancelled' && pending.length > 0 && !paymentBlocked;
                  const allPendingSelected = canCheckin && pending.every((p) => selectedForCheckin.has(p.id));
                  return (
                    <>
                      <div className="flex items-center justify-between mb-1.5">
                        <h4 className="text-xs font-semibold uppercase tracking-wide text-gray-400 dark:text-gray-500">Attendees</h4>
                        {canCheckin && (
                          <button
                            onClick={() => setSelectedForCheckin(allPendingSelected ? new Set() : new Set(pending.map((p) => p.id)))}
                            className="text-xs text-primary-600 hover:text-primary-700"
                          >
                            {allPendingSelected ? 'Deselect all' : 'Select all'}
                          </button>
                        )}
                      </div>
                      {detailItem.registrationStatus !== 'cancelled' && pending.length > 0 && paymentBlocked && (
                        <div className="mb-2 flex items-center justify-between gap-2 rounded-lg bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 px-2.5 py-1.5">
                          <span className="text-xs text-amber-800 dark:text-amber-300">
                            {formatCurrency(outstandingBalance)} owed — check-in is blocked until this is marked Paid.
                          </span>
                          <button
                            onClick={() => openStatusPaymentEdit(detailItem)}
                            className="text-xs font-semibold text-amber-800 dark:text-amber-300 hover:underline shrink-0"
                          >
                            Edit Payment
                          </button>
                        </div>
                      )}
                      {detailItem.participants.length === 0 ? (
                        <p className="text-xs text-gray-500 dark:text-gray-400">No named attendees recorded.</p>
                      ) : (
                        <div className="space-y-2">
                          {detailItem.participants.map((p) => (
                            <div key={p.id} className="text-sm">
                              <div className="flex items-center gap-2">
                                {!p.checkedInAt && canCheckin && (
                                  <input
                                    type="checkbox"
                                    checked={selectedForCheckin.has(p.id)}
                                    onChange={() => toggleSelectedForCheckin(p.id)}
                                    className="w-3.5 h-3.5"
                                  />
                                )}
                                <span className="flex-1 text-gray-700 dark:text-gray-300">{p.name}{p.age ? ` (${p.age})` : ''}</span>
                                {p.checkedInAt && (
                                  <span className="text-xs text-green-600 dark:text-green-400 flex items-center gap-1"><HiOutlineCheckCircle className="w-3.5 h-3.5" /> Checked in</span>
                                )}
                                {p.checkedOutAt && (
                                  <span className="text-xs text-blue-600 dark:text-blue-400 flex items-center gap-1"><HiOutlineCheckCircle className="w-3.5 h-3.5" /> Checked out</span>
                                )}
                              </div>
                              {editingFieldsId === p.id ? (
                                <div className="mt-1 space-y-1.5 border border-gray-200 dark:border-gray-700 rounded-lg p-2">
                                  {participantFieldDefs.map((def) => (
                                    <div key={def.key} className="flex items-center gap-2">
                                      <label className="text-xs text-gray-500 dark:text-gray-400 w-28 shrink-0 truncate" title={def.label}>{def.label}</label>
                                      <input
                                        type="text"
                                        value={fieldsDraft[def.key] || ''}
                                        onChange={(e) => setFieldsDraft({ ...fieldsDraft, [def.key]: e.target.value })}
                                        className="flex-1 text-xs rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 px-2 py-1"
                                      />
                                    </div>
                                  ))}
                                  <div className="flex gap-2 pt-0.5">
                                    <button onClick={() => saveFields(detailItem.id, p.id)} disabled={busy === p.id} className="text-xs text-primary-600 hover:text-primary-700 font-medium">Save</button>
                                    <button onClick={() => setEditingFieldsId(null)} className="text-xs text-gray-400 hover:text-gray-600">Cancel</button>
                                  </div>
                                </div>
                              ) : (
                                participantFieldDefs.length > 0 && (
                                  <div className="mt-0.5 flex items-center gap-2">
                                    {formatAssignedFields(p.assignedFields, participantFieldDefs) && (
                                      <span className="text-xs text-gray-400 dark:text-gray-500">{formatAssignedFields(p.assignedFields, participantFieldDefs)}</span>
                                    )}
                                    <button onClick={() => startEditFields(p)} className="text-xs text-gray-400 hover:text-primary-600">
                                      {formatAssignedFields(p.assignedFields, participantFieldDefs) ? 'Edit' : 'Assign fields'}
                                    </button>
                                  </div>
                                )
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                      {pending.length > 0 && detailItem.registrationStatus !== 'cancelled' && (
                        <button
                          onClick={() => handleBatchCheckin(detailItem.id)}
                          disabled={!canCheckin || busy === `checkin-${detailItem.id}` || selectedForCheckin.size === 0}
                          className="mt-2 w-full px-3 py-1.5 rounded-lg bg-primary-600 text-white hover:bg-primary-700 text-xs font-semibold disabled:opacity-50 flex items-center justify-center gap-1.5"
                        >
                          {busy === `checkin-${detailItem.id}` && <span className="w-3 h-3 border-2 border-white/40 border-t-white rounded-full animate-spin" />}
                          {busy === `checkin-${detailItem.id}` ? 'Checking in…' : `Check In Selected (${selectedForCheckin.size})`}
                        </button>
                      )}
                    </>
                  );
                })()}
              </div>

              <div>
                <h4 className="text-xs font-semibold uppercase tracking-wide text-gray-400 dark:text-gray-500 mb-1.5">Items</h4>
                <div className="space-y-1">
                  {parseAmount(detailItem.baseRegistrationFee) > 0 && (
                    <div className="flex items-center gap-2 text-sm">
                      <span className="flex-1 text-gray-700 dark:text-gray-300">Base Registration Fee</span>
                      <span className="text-gray-500 dark:text-gray-400">{formatCurrency(parseAmount(detailItem.baseRegistrationFee))}</span>
                    </div>
                  )}
                  {detailItem.itemSelections.map((sel) => {
                    const catalogItem = catalogItems.find((it) => it.id === sel.itemId);
                    const entryType = sel.entryTypeKey ? catalogItem?.entryTypes?.find((et) => et.key === sel.entryTypeKey) : undefined;
                    let entryParticipants: EntryParticipantAnswer[] = [];
                    if (sel.participantNames) {
                      try { entryParticipants = JSON.parse(sel.participantNames); } catch { /* ignore */ }
                    }
                    let entryCustomFields: Record<string, string> = {};
                    if (sel.customFieldResponses) {
                      try { entryCustomFields = JSON.parse(sel.customFieldResponses); } catch { /* ignore */ }
                    }
                    return (
                      <div key={sel.id}>
                        <div className="flex items-center gap-2 text-sm">
                          <span className={`flex-1 ${sel.status === 'cancelled' ? 'line-through text-gray-400 dark:text-gray-500' : 'text-gray-700 dark:text-gray-300'}`}>
                            {sel.itemName}{entryType ? ` (${entryType.label})` : ''}{parseInt(sel.quantity, 10) > 1 ? ` × ${sel.quantity}` : ''}
                          </span>
                          <span className="text-gray-500 dark:text-gray-400">{formatCurrency(parseAmount(sel.priceCharged))}</span>
                          {sel.status !== 'cancelled' && detailItem.registrationStatus !== 'cancelled' && (
                            confirming === sel.id ? (
                              <span className="flex items-center gap-1.5 shrink-0">
                                <button onClick={() => handleCancelItem(detailItem.id, sel.id)} disabled={busy === sel.id} className="px-2.5 py-1 rounded-lg bg-red-600 text-white hover:bg-red-700 text-xs font-semibold disabled:opacity-50 flex items-center gap-1.5">
                                  {busy === sel.id && <span className="w-3 h-3 border-2 border-white/40 border-t-white rounded-full animate-spin" />}
                                  {busy === sel.id ? 'Cancelling…' : 'Confirm'}
                                </button>
                                {busy !== sel.id && (
                                  <button onClick={() => setConfirming(null)} className="px-2.5 py-1 rounded-lg border border-gray-300 dark:border-gray-600 text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700 text-xs font-medium">
                                    Undo
                                  </button>
                                )}
                              </span>
                            ) : (
                              <button onClick={() => setConfirming(sel.id)} disabled={busy === sel.id} className="px-2.5 py-1 rounded-lg border border-red-200 dark:border-red-800 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/30 text-xs font-medium flex items-center gap-1 shrink-0">
                                <HiOutlineXCircle className="w-3.5 h-3.5" /> Cancel
                              </button>
                            )
                          )}
                        </div>
                        {entryParticipants.length > 0 && (
                          <div className="ml-3 mt-0.5 space-y-1">
                            {entryParticipants.map((p, i) => {
                              const answers = (entryType?.participantFields || [])
                                .map((f) => (p.fields?.[f.id] ? `${f.label}: ${p.fields[f.id]}` : null))
                                .filter(Boolean);
                              const defs = catalogItem?.participantFieldDefs || [];
                              const isEditingThis = editingEntryFields?.selectionId === sel.id && editingEntryFields?.index === i;
                              const assignedEntries = defs
                                .map((def) => ({ label: def.label, value: p.assignedFields?.[def.key] }))
                                .filter((f): f is { label: string; value: string | number } => f.value !== '' && f.value != null);
                              return (
                                <div key={i}>
                                  <p className="text-xs text-gray-500 dark:text-gray-400">
                                    • {p.name}{answers.length > 0 ? ` — ${answers.join(', ')}` : ''}
                                  </p>
                                  {defs.length > 0 && sel.status !== 'cancelled' && detailItem.registrationStatus !== 'cancelled' && (
                                    isEditingThis ? (
                                      <div className="ml-3 mt-1 space-y-1.5 border border-gray-200 dark:border-gray-700 rounded-lg p-2">
                                        {defs.map((def) => (
                                          <div key={def.key} className="flex items-center gap-2">
                                            <label className="text-xs text-gray-500 dark:text-gray-400 w-28 shrink-0 truncate" title={def.label}>{def.label}</label>
                                            <input
                                              type="text"
                                              value={entryFieldsDraft[def.key] || ''}
                                              onChange={(e) => setEntryFieldsDraft({ ...entryFieldsDraft, [def.key]: e.target.value })}
                                              className="flex-1 text-xs rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 px-2 py-1"
                                            />
                                          </div>
                                        ))}
                                        <div className="flex gap-2 pt-0.5">
                                          <button onClick={() => saveEntryFields(detailItem.id, sel.id, i)} disabled={busy === `${sel.id}:${i}`} className="text-xs text-primary-600 hover:text-primary-700 font-medium">Save</button>
                                          <button onClick={() => setEditingEntryFields(null)} className="text-xs text-gray-400 hover:text-gray-600">Cancel</button>
                                        </div>
                                      </div>
                                    ) : (
                                      <div className="ml-3 mt-0.5 flex items-center gap-2">
                                        {assignedEntries.length > 0 && (
                                          <span className="text-xs text-gray-400 dark:text-gray-500">{assignedEntries.map((f) => `${f.label}: ${f.value}`).join(' · ')}</span>
                                        )}
                                        <button onClick={() => startEditEntryFields(sel.id, i, p, defs)} className="text-xs text-gray-400 hover:text-primary-600">
                                          {assignedEntries.length > 0 ? 'Edit' : 'Assign fields'}
                                        </button>
                                      </div>
                                    )
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        )}
                        {catalogItem && catalogItem.customFields.length > 0 && Object.keys(entryCustomFields).length > 0 && (
                          <div className="ml-3 mt-0.5 space-y-0.5">
                            {catalogItem.customFields.map((f) => (
                              entryCustomFields[f.id] ? (
                                <p key={f.id} className="text-xs text-gray-500 dark:text-gray-400">{f.label}: {entryCustomFields[f.id]}</p>
                              ) : null
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="flex items-center justify-between pt-1 border-t border-gray-200 dark:border-gray-700">
                <span className="text-xs text-gray-500 dark:text-gray-400 pt-3">
                  {detailItem.paymentMethod ? `Paid via ${detailItem.paymentMethod}` : 'Unpaid'} · {detailItem.paymentStatus || 'n/a'}
                </span>
                {detailItem.registrationStatus !== 'cancelled' && (
                  <span className="pt-2">
                    {confirming === detailItem.id ? (
                      <span className="flex items-center gap-1.5">
                        <button onClick={() => handleCancelRegistration(detailItem.id)} disabled={busy === detailItem.id} className="px-3 py-1.5 rounded-lg bg-red-600 text-white hover:bg-red-700 text-xs font-semibold disabled:opacity-50 flex items-center gap-1.5">
                          {busy === detailItem.id && <span className="w-3 h-3 border-2 border-white/40 border-t-white rounded-full animate-spin" />}
                          {busy === detailItem.id ? 'Cancelling…' : 'Confirm Cancellation'}
                        </button>
                        {busy !== detailItem.id && (
                          <button onClick={() => setConfirming(null)} className="px-3 py-1.5 rounded-lg border border-gray-300 dark:border-gray-600 text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700 text-xs font-medium">
                            Undo
                          </button>
                        )}
                      </span>
                    ) : (
                      <button onClick={() => setConfirming(detailItem.id)} disabled={busy === detailItem.id} className="px-3 py-1.5 rounded-lg border border-red-300 dark:border-red-800 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/30 text-xs font-semibold">
                        Cancel Entire Registration
                      </button>
                    )}
                  </span>
                )}
              </div>
            </div>

            <div className="flex justify-end mt-4">
              <button onClick={closeDetail} className="btn-secondary">Close</button>
            </div>
          </div>
        </div>
      )}

      {showAddRegistration && (
        <AddManualRegistrationModal
          eventId={eventId}
          catalogItems={catalogItems}
          onClose={() => setShowAddRegistration(false)}
          onCreated={load}
        />
      )}
    </>
  );
}
