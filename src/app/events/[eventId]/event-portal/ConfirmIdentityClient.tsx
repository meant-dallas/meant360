'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { todayCST, parseLocalDate, formatCurrency, parseAmount } from '@/lib/utils';
import { getEventTheme } from '@/lib/event-theme';
import { useGoogleFallbackEmail } from '@/hooks/useGoogleFallbackEmail';
import PublicLayout from '@/components/events/PublicLayout';
import GoogleSignInChooser from '@/components/events/GoogleSignInChooser';
import OtpInput from '@/components/ui/OtpInput';
import { StatusBadge, initials } from '@/components/events/StatusBadge';
import { SponsorGroupList } from '@/components/events/EventSponsorsSection';
import { EventDescription } from '@/components/events/EventDescription';
import toast from 'react-hot-toast';
import type { ItemsTerminology, PublicSponsor, ItemConfig, ParticipantFieldConfig } from '@/types';
import {
  HiOutlineEnvelope, HiOutlineLockClosed, HiOutlineExclamationTriangle, HiOutlineTicket,
  HiOutlinePencilSquare, HiOutlineXCircle, HiOutlineQrCode, HiOutlineCheckCircle, HiArrowLeft, HiArrowRight,
  HiOutlineCalendarDays, HiOutlineMapPin, HiOutlineCheckBadge, HiOutlineClock, HiOutlineUserCircle,
  HiOutlineArrowRightOnRectangle,
} from 'react-icons/hi2';

// Hero-chip colors for member status — intentionally fixed/semantic (not
// the event's category accent) so "Active/Expired/Guest" reads the same
// way on every event regardless of its brand color, same as StatusBadge.
const IDENTITY_HERO_STYLE = {
  green: { accent: '#34d399', Icon: HiOutlineCheckBadge },
  amber: { accent: '#fbbf24', Icon: HiOutlineClock },
  violet: { accent: '#a78bfa', Icon: HiOutlineUserCircle },
} as const;

type Step = 'identify' | 'otp_verify' | 'menu';

interface LookupParticipant {
  id: string;
  name: string;
  age: string;
  checkedInAt: string;
  checkedOutAt?: string;
  assignedFields?: string;
}

// Registrant-facing — only shows fields the admin marked Visible on Portal
// (see ParticipantFieldConfig.visibleOnPortal). Staff-only fields (e.g. a
// result not yet released) may still be present in the raw JSON but are
// deliberately never rendered here, unlike the admin/check-in views which
// show every defined field regardless of this flag. Returns structured
// entries (not a joined string) so the caller can render each as its own
// prominent badge rather than a line of muted text indistinguishable from
// Age — this is the operational info a parent actually needs to act on
// (which room, which bus), so it should read as the opposite of an
// afterthought.
function getPortalAssignedFields(json: string | undefined, portalFields: ParticipantFieldConfig[]): { label: string; value: string }[] {
  if (!json || portalFields.length === 0) return [];
  try {
    const parsed = JSON.parse(json);
    if (typeof parsed !== 'object' || parsed === null) return [];
    return portalFields
      .map((f) => ({ label: f.label, value: (parsed as Record<string, unknown>)[f.key] }))
      .filter((f): f is { label: string; value: string | number } => f.value !== '' && f.value != null)
      .map((f) => ({ label: f.label, value: String(f.value) }));
  } catch {
    return [];
  }
}

interface ActivityFieldBox {
  itemLabel: string;
  fields: { label: string; value: string | null }[];
}

// For one GA-roster participant, finds every active Activity entry they're
// named on (matched by name, same convention as the GA-waiver matching
// elsewhere in this app) where that Activity has portal-visible
// participantFieldDefs configured — see ItemConfig.participantFieldDefs.
// Unlike event-level assignedFields (one blob per person), these live on
// the entry's own participant record, since the same person entered in two
// Activities needs a different value in each (different room per competition).
function getActivityFieldBoxes(participantName: string, itemSelections: LookupItemSelection[], items: ItemConfig[]): ActivityFieldBox[] {
  const boxes: ActivityFieldBox[] = [];
  for (const sel of itemSelections) {
    if (sel.status === 'cancelled') continue;
    const item = items.find((it) => it.id === sel.itemId);
    if (!item?.isActivity) continue;
    const portalDefs = (item.participantFieldDefs || []).filter((f) => f.visibleOnPortal);
    if (portalDefs.length === 0) continue;

    let entries: { name?: string; assignedFields?: Record<string, unknown> }[] = [];
    try { entries = sel.participantNames ? JSON.parse(sel.participantNames) : []; } catch { continue; }
    const match = entries.find((e) => e.name === participantName);
    if (!match) continue;

    const entryType = sel.entryTypeKey ? item.entryTypes?.find((et) => et.key === sel.entryTypeKey) : undefined;
    const fields = portalDefs.map((def) => {
      const v = match.assignedFields?.[def.key];
      return { label: def.label, value: v !== '' && v != null ? String(v) : null };
    });
    boxes.push({ itemLabel: entryType ? `${item.name} (${entryType.label})` : item.name, fields });
  }
  return boxes;
}

interface LookupItemSelection {
  itemId: string;
  itemName: string;
  quantity: string;
  priceCharged: string;
  status: string;
  entryTypeKey?: string;
  // JSON-stringified (see eventRegistrationItemSelectionRepository /
  // toStringRecord) — string[] and Record<fieldId, string> respectively.
  participantNames?: string;
  customFieldResponses?: string;
}

interface LookupData {
  isMember?: boolean;
  requiresRenewal?: boolean;
  memberName?: string;
  existingRegistration: {
    id?: string;
    registrationStatus: string;
    contactName?: string;
    paymentStatus?: string;
    participants?: LookupParticipant[];
    itemSelections?: LookupItemSelection[];
  } | null;
}

interface ConfirmIdentityClientProps {
  eventId: string;
  event: {
    name: string;
    date: string;
    description?: string;
    categoryLogoUrl?: string;
    categoryBgColor?: string;
    registrationOpen: boolean;
    venue?: string;
    eventTime?: string;
    highlightTags?: string[];
    selfServiceEditEnabled?: boolean;
    selfServiceCancelEnabled?: boolean;
    checkoutEnabled?: boolean;
    participantFields?: ParticipantFieldConfig[];
  };
  terminology: ItemsTerminology;
  sponsors: { eventSponsors: PublicSponsor[]; generalSponsors: PublicSponsor[] };
  items: ItemConfig[];
}

export default function ConfirmIdentityClient({ eventId, event, terminology, sponsors, items }: ConfirmIdentityClientProps) {
  const router = useRouter();
  const { data: session } = useSession();
  const [step, setStep] = useState<Step>('identify');
  const [email, setEmail] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [otpSending, setOtpSending] = useState(false);
  const [otpVerifying, setOtpVerifying] = useState(false);
  const [otpError, setOtpError] = useState('');
  const sessionResumeTried = useRef(false);
  // True until the initial session-resume check (below) settles — kept true
  // by default so a returning visitor (e.g. redirected here right after
  // checking in) never sees the identify form flash before the dashboard
  // appears; only renders the identify step once we know for sure there's
  // no session/guest cookie to resume.
  const [checkingSession, setCheckingSession] = useState(true);

  const [isMember, setIsMember] = useState(false);
  const [requiresRenewal, setRequiresRenewal] = useState(false);
  const [name, setName] = useState('');
  const [hasActiveRegistration, setHasActiveRegistration] = useState(false);
  const [registrationId, setRegistrationId] = useState('');
  const [allCheckedIn, setAllCheckedIn] = useState(false);
  const [checkingOut, setCheckingOut] = useState(false);
  const [paymentStatus, setPaymentStatus] = useState('');
  const [participants, setParticipants] = useState<LookupParticipant[]>([]);
  const [itemSelections, setItemSelections] = useState<LookupItemSelection[]>([]);
  // Which single participant's own Check Out button is mid-request — that
  // button acts immediately on click (no separate select-then-confirm step),
  // so this only ever tracks one id at a time, distinct from the bulk
  // "Check Out" card's own checkingOut flag below.
  const [checkingOutId, setCheckingOutId] = useState<string | null>(null);

  const applyLookup = (data: LookupData, resolvedEmail: string) => {
    setEmail(resolvedEmail);
    setIsMember(!!data.isMember);
    setRequiresRenewal(!!data.requiresRenewal);
    const active = !!data.existingRegistration && data.existingRegistration.registrationStatus !== 'cancelled';
    setHasActiveRegistration(active);
    setRegistrationId((active && data.existingRegistration?.id) || '');
    const activeParticipants = (active && data.existingRegistration?.participants) || [];
    setParticipants(activeParticipants);
    setItemSelections((active && data.existingRegistration?.itemSelections) || []);
    setPaymentStatus((active && data.existingRegistration?.paymentStatus) || '');
    setAllCheckedIn(activeParticipants.length > 0 && activeParticipants.every((p) => !!p.checkedInAt));
    setName((active && data.existingRegistration?.contactName) || data.memberName || resolvedEmail.split('@')[0]);
    setStep('menu');
  };

  // Everyone who's checked in has also been checked out — only meaningful
  // once allCheckedIn is true, mirroring that computation.
  const allCheckedOut = participants.length > 0 && participants.every((p) => !!p.checkedOutAt);

  const submitCheckout = async (participantIds: string[]) => {
    if (!registrationId || participantIds.length === 0) return;
    try {
      const res = await fetch(`/api/events/${eventId}/items-registrations/${registrationId}/checkout-batch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ participantIds }),
      });
      const json = await res.json();
      if (json.success) {
        const checkedOutIds = new Set((json.data.checkedOut as Record<string, string>[]).map((p) => p.id));
        setParticipants((prev) => prev.map((p) => (checkedOutIds.has(p.id) ? { ...p, checkedOutAt: new Date().toISOString() } : p)));
        const failedCount = json.data.failed?.length || 0;
        if (failedCount > 0) toast.error(`Checked out ${checkedOutIds.size}, ${failedCount} failed`);
        else toast.success(checkedOutIds.size === 1 ? 'Checked out' : `${checkedOutIds.size} checked out`);
      } else {
        toast.error(json.error || 'Failed to check out');
      }
    } catch {
      toast.error('Failed to check out');
    }
  };

  // One participant's own button — fires immediately on click.
  const handleCheckoutOne = async (participantId: string) => {
    if (checkingOutId) return;
    setCheckingOutId(participantId);
    try { await submitCheckout([participantId]); } finally { setCheckingOutId(null); }
  };

  // The bulk "Check Out" card — whoever's still checked-in-but-not-out at
  // the moment it's clicked, computed fresh rather than from a staged
  // selection.
  const handleCheckout = async () => {
    if (checkingOut || !registrationId) return;
    const participantIds = participants.filter((p) => p.checkedInAt && !p.checkedOutAt).map((p) => p.id);
    if (participantIds.length === 0) return;
    setCheckingOut(true);
    try { await submitCheckout(participantIds); } finally { setCheckingOut(false); }
  };

  const googleFallbackEmail = useGoogleFallbackEmail();
  const [viaGoogleFallback, setViaGoogleFallback] = useState(false);
  const googleFallbackDismissed = useRef(false);
  useEffect(() => {
    if (!googleFallbackEmail || googleFallbackDismissed.current || step !== 'identify') return;
    sessionResumeTried.current = true;
    setCheckingSession(false);
    setEmail(googleFallbackEmail);
    setViaGoogleFallback(true);
    setStep('otp_verify');
  }, [googleFallbackEmail, step]);

  // Resume an existing NextAuth session or still-valid guest-session cookie
  // (set by a prior OTP verification on this or another page in this flow)
  // instead of asking for OTP again.
  useEffect(() => {
    if (step !== 'identify' || sessionResumeTried.current) return;
    sessionResumeTried.current = true;
    (async () => {
      try {
        const res = await fetch(`/api/events/${eventId}/items-otp`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'session' }),
        });
        const json = await res.json();
        if (json.success) applyLookup(json.data, json.data.email);
      } catch { /* fall through to manual identify */ }
      finally { setCheckingSession(false); }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, session]);

  const handleSendCode = async () => {
    setOtpError('');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setOtpError('Enter a valid email address.');
      return;
    }
    setOtpSending(true);
    try {
      const res = await fetch(`/api/events/${eventId}/items-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'send', email: email.trim() }),
      });
      const json = await res.json();
      if (!json.success) { setOtpError(json.error || 'Failed to send code'); return; }
      setStep('otp_verify');
    } catch {
      setOtpError('Failed to send code. Please try again.');
    } finally {
      setOtpSending(false);
    }
  };

  const handleVerifyCode = async () => {
    if (otpVerifying) return;
    setOtpError('');
    if (otpCode.trim().length !== 6) { setOtpError('Enter the 6-digit code.'); return; }
    setOtpVerifying(true);
    try {
      const res = await fetch(`/api/events/${eventId}/items-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'verify', email: email.trim(), code: otpCode.trim() }),
      });
      const json = await res.json();
      if (!json.success) { setOtpError(json.error || 'Invalid or expired code'); setOtpVerifying(false); return; }
      applyLookup(json.data, email.trim());
    } catch {
      setOtpError('Failed to verify code. Please try again.');
    } finally {
      setOtpVerifying(false);
    }
  };

  const checkinAllowed = !event.date || event.date === todayCST();
  const identityBadge = requiresRenewal
    ? { tone: 'amber' as const, label: 'Expired Member' }
    : isMember
      ? { tone: 'green' as const, label: 'Active Member' }
      : { tone: 'violet' as const, label: 'Guest' };

  // ═══ Step: identify / otp_verify — compact boarding-pass card ═══
  if (step !== 'menu') {
    return (
      <PublicLayout eventName={event.name} logoUrl={event.categoryLogoUrl} bgColor={event.categoryBgColor} maxWidth="lg" variant="ticket">
        <div>
          {step === 'identify' && checkingSession && (
            <div className="bg-white rounded-3xl p-8 border border-slate-200 flex items-center justify-center min-h-[320px]">
              <div className="w-8 h-8 border-4 border-slate-200 rounded-full animate-spin" style={{ borderTopColor: 'var(--btn-color)' }} />
            </div>
          )}
          {step === 'identify' && !checkingSession && (
            <div className="bg-white rounded-3xl p-8 border border-slate-200">
              <button onClick={() => router.push(`/events/${eventId}/home`)} className="flex items-center gap-2 text-sm font-bold text-slate-600 hover:text-slate-800 mb-6">
                <HiArrowLeft className="w-4 h-4" /> Back to event
              </button>
              <div className="w-14 h-14 rounded-2xl bg-violet-50 flex items-center justify-center mb-5">
                <HiOutlineEnvelope className="w-6 h-6" style={{ color: 'var(--btn-color)' }} />
              </div>
              <h1 className="text-3xl font-extrabold text-slate-900 tracking-tight mb-3">Confirm your identity</h1>
              <p className="text-slate-500 text-[15px] leading-relaxed mb-6">
                Sign in securely to access your MEANT event registrations and participant details.
              </p>
              <GoogleSignInChooser eventId={eventId} mode="event-portal">
                <div>
                  <label className="block text-xs font-extrabold tracking-wide text-slate-900 mb-2">EMAIL ADDRESS</label>
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full bg-white border-2 border-slate-200 rounded-xl px-4 py-3.5 text-base text-slate-900 placeholder:text-slate-400 focus:outline-none"
                    style={{ borderColor: email ? 'var(--btn-color)' : undefined }}
                    placeholder="you@example.com"
                    autoFocus
                    onKeyDown={(e) => { if (e.key === 'Enter') handleSendCode(); }}
                  />
                  {otpError && <p className="text-sm text-red-600 mt-2">{otpError}</p>}
                  <button
                    onClick={handleSendCode}
                    disabled={otpSending}
                    className="w-full mt-4 rounded-xl py-3.5 text-white font-bold text-base flex items-center justify-center gap-2 disabled:opacity-60"
                    style={{ backgroundColor: 'var(--btn-color)' }}
                  >
                    {otpSending ? 'Sending…' : <>Send verification code <HiArrowRight className="w-4 h-4" /></>}
                  </button>
                  <div className="mt-4 bg-violet-50 rounded-xl p-4 text-xs text-slate-600 leading-relaxed">
                    🔒 Your email is used to find your MEANT account and associated participant registrations. It is not displayed publicly.
                  </div>
                </div>
              </GoogleSignInChooser>
            </div>
          )}

          {step === 'otp_verify' && (
            <div className="bg-white rounded-3xl p-8 border border-slate-200">
              <button
                onClick={() => { googleFallbackDismissed.current = true; setStep('identify'); setOtpCode(''); setOtpError(''); setViaGoogleFallback(false); }}
                className="flex items-center gap-2 text-sm font-bold text-slate-600 hover:text-slate-800 mb-6"
              >
                <HiArrowLeft className="w-4 h-4" /> {viaGoogleFallback ? 'Go back' : 'Change email address'}
              </button>
              <div className="w-14 h-14 rounded-2xl bg-violet-50 flex items-center justify-center mb-5">
                <HiOutlineLockClosed className="w-6 h-6" style={{ color: 'var(--btn-color)' }} />
              </div>
              <h1 className="text-3xl font-extrabold text-slate-900 tracking-tight mb-3">Check your inbox</h1>
              <p className="text-slate-500 text-[15px] leading-relaxed mb-6">
                Enter the 6-digit code sent to <span className="font-bold text-slate-900">{email}</span>.
              </p>
              {viaGoogleFallback && (
                <div className="flex items-start gap-2 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2.5 mb-5">
                  <HiOutlineExclamationTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                  <p className="text-xs text-amber-800">We couldn&apos;t match your Google account to a member on file. Please enter the OTP code received to proceed as a guest.</p>
                </div>
              )}
              <label className="block text-xs font-extrabold tracking-wide text-slate-900 mb-2">VERIFICATION CODE</label>
              <div className="mb-4">
                <OtpInput
                  variant="boxed"
                  value={otpCode}
                  onChange={setOtpCode}
                  onComplete={handleVerifyCode}
                  onEnter={handleVerifyCode}
                  disabled={otpVerifying}
                  autoFocus
                  boxClassName="w-full aspect-square flex items-center justify-center text-center text-xl font-extrabold bg-white border-2 border-slate-200 rounded-xl focus:outline-none"
                  boxStyle={(_, filled) => ({ borderColor: filled ? 'var(--btn-color)' : undefined })}
                />
              </div>
              {otpError && <p className="text-sm text-red-600 mb-2">{otpError}</p>}
              <button
                onClick={handleVerifyCode}
                disabled={otpVerifying || otpCode.length !== 6}
                className="w-full rounded-xl py-3.5 text-white font-bold text-base flex items-center justify-center gap-2 disabled:opacity-60"
                style={{ backgroundColor: 'var(--btn-color)' }}
              >
                {otpVerifying ? 'Verifying…' : <>Verify &amp; continue <HiArrowRight className="w-4 h-4" /></>}
              </button>
              <p className="text-center text-sm text-slate-500 mt-5">
                Didn&apos;t receive it?{' '}
                <button onClick={handleSendCode} disabled={otpSending} className="font-bold" style={{ color: 'var(--btn-color)' }}>Resend code</button>
              </p>
            </div>
          )}
        </div>
      </PublicLayout>
    );
  }

  // ═══ Step: menu — "My Event Pass" dashboard ═══
  const portalVisibleFields = (event.participantFields || []).filter((f) => f.visibleOnPortal);
  const theme = getEventTheme(event.categoryBgColor);
  const firstName = name.split(' ')[0] || name;
  const checkinLabel = !checkinAllowed ? 'Not Open Yet' : (terminology.checkinCta || 'Check In');
  const checkinDisabled = allCheckedIn || !checkinAllowed;
  // Whether the "Event actions" card has anything left to show. Not checked
  // in yet → always something pending (check-in itself, or edit/cancel,
  // which are only ever offered pre-check-in anyway). Once checked in, the
  // only thing left that can still be pending is checkout, if this event
  // uses it — edit/cancel are never available post-check-in, so they can't
  // keep this card alive on their own.
  const hasPendingEventAction = !hasActiveRegistration || !allCheckedIn || (!!event.checkoutEnabled && !allCheckedOut);
  const activeItemSelections = itemSelections.filter((s) => s.status !== 'cancelled');
  const itemsById = new Map(items.map((i) => [i.id, i]));
  // Everything the registrant actually entered for one item selection — the
  // entry type label, the named participants on it, and any item-level
  // custom-field answers (resolved to their admin-configured labels via the
  // item catalog, since customFieldResponses is only keyed by field id).
  const describeSelection = (s: LookupItemSelection) => {
    const catalogItem = itemsById.get(s.itemId);
    const entryType = catalogItem?.entryTypes?.find((et) => et.key === s.entryTypeKey);
    const participantFieldDefs = entryType?.participantFields || [];

    // Stored shape varies by which write path created this selection — some
    // write plain name strings, others the full {name, fields} participant
    // object (see createItemsRegistration/updateItemsRegistration) — handle
    // both rather than assuming one.
    let rawParticipants: unknown[] = [];
    try { rawParticipants = s.participantNames ? JSON.parse(s.participantNames) : []; } catch { /* ignore malformed */ }
    const participants = rawParticipants.map((p) => {
      if (typeof p === 'string') return { name: p, fields: {} as Record<string, string> };
      const obj = p as { name?: string; fields?: Record<string, string> };
      return { name: obj?.name || '', fields: obj?.fields || {} };
    }).filter((p) => p.name);

    let itemFieldAnswers: { label: string; value: string }[] = [];
    try {
      const raw: Record<string, string> = s.customFieldResponses ? JSON.parse(s.customFieldResponses) : {};
      itemFieldAnswers = (catalogItem?.customFields || [])
        .map((f) => ({ label: f.label, value: raw[f.id] }))
        .filter((f): f is { label: string; value: string } => !!f.value);
    } catch { /* ignore malformed */ }

    const participantDetails = participants.map((p) => ({
      name: p.name,
      fieldAnswers: participantFieldDefs
        .map((f) => ({ label: f.label, value: p.fields[f.id] }))
        .filter((f): f is { label: string; value: string } => !!f.value),
    }));

    return { entryTypeLabel: entryType?.label, participantDetails, itemFieldAnswers };
  };
  const formatDate = (dateStr: string) => {
    if (!dateStr) return '';
    try {
      return parseLocalDate(dateStr).toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', timeZone: 'America/Chicago' });
    } catch { return dateStr; }
  };
  const formatDateShort = (dateStr: string) => {
    if (!dateStr) return '';
    try {
      return parseLocalDate(dateStr).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'America/Chicago' });
    } catch { return dateStr; }
  };

  return (
    <div className="min-h-screen bg-slate-50" style={{ '--btn-color': theme.btnColor, '--btn-hover': theme.btnHover, '--btn-ring': theme.btnRing } as React.CSSProperties}>
      <header className="h-[70px] bg-white border-b border-slate-200 sticky top-0 z-30 flex items-center justify-between px-5 lg:px-0">
        <div className="max-w-[1120px] w-full mx-auto flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <img src={event.categoryLogoUrl || '/logo.png'} alt="" className="w-9 h-9 rounded-lg object-cover border border-slate-100" />
            <div>
              <p className="font-extrabold tracking-wide text-slate-900 text-sm leading-none">MEANT</p>
              <p className="text-[10px] text-slate-400 font-semibold mt-0.5">MY EVENT PASS</p>
            </div>
          </div>
          <div className="flex items-center gap-2.5">
            <span className="hidden sm:inline text-xs text-slate-500">{email}</span>
            <div className="w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold text-white shrink-0" style={{ backgroundColor: 'var(--btn-color)' }}>
              {initials(name)}
            </div>
          </div>
        </div>
      </header>

      <main className="max-w-[1120px] w-full mx-auto px-5 py-7 pb-10">
        <p className="text-xs text-slate-400 mb-4">My events &nbsp;/&nbsp; <span className="text-slate-600 font-semibold">{event.name}</span></p>

        {/* ═══ HERO ═══ */}
        <div className="rounded-3xl overflow-hidden relative p-8 md:p-9 text-white grid md:grid-cols-[1.4fr_.6fr] gap-6 items-center" style={{ background: `linear-gradient(112deg, #0b1728 0%, #14253c 62%, ${theme.btnColor} 140%)` }}>
          <div className="absolute rounded-full border border-white/10 w-[340px] h-[340px] -right-16 -top-40 pointer-events-none" />

          {(() => {
            // Membership status — an ID-badge chip rather than a plain
            // pill, since this is the one piece of info ("who are you to
            // this event") worth making distinctive. Colors are fixed/
            // semantic (green/amber/violet), not the event's accent —
            // status should read the same way regardless of category
            // branding. Rendered twice (mobile above the title; desktop
            // stacked above the pass illustration) rather than absolutely
            // positioned, so it can never overlap either.
            const { accent, Icon } = IDENTITY_HERO_STYLE[identityBadge.tone as keyof typeof IDENTITY_HERO_STYLE];
            const chip = (
              <div className="inline-flex items-center gap-2.5 bg-white/10 backdrop-blur-md border border-white/15 rounded-2xl p-2 pr-3.5 shadow-lg">
                <div className="relative shrink-0">
                  <div className="w-9 h-9 rounded-full flex items-center justify-center text-xs font-bold text-white" style={{ backgroundColor: accent }}>
                    {initials(name)}
                  </div>
                  <span className="absolute -bottom-0.5 -right-0.5 w-4 h-4 rounded-full border-2 flex items-center justify-center bg-[#0b1728]" style={{ borderColor: accent }}>
                    <Icon className="w-2.5 h-2.5" style={{ color: accent }} />
                  </span>
                </div>
                <div>
                  <p className="text-xs font-bold text-white leading-none">{firstName}</p>
                  <p className="text-[9px] font-extrabold uppercase tracking-wide mt-1" style={{ color: accent }}>{identityBadge.label}</p>
                </div>
              </div>
            );

            return (
              <>
                <div className="relative z-10">
                  <div className="md:hidden mb-4">{chip}</div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 text-[10px] font-extrabold tracking-wide uppercase">
                      <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: hasActiveRegistration ? '#34d399' : 'var(--btn-color)' }} />
                      {allCheckedOut ? 'Checked Out' : allCheckedIn ? 'Checked In' : hasActiveRegistration ? 'Registered' : event.registrationOpen ? 'Registration Open' : 'Registration Closed'}
                    </span>
                    {(event.highlightTags || []).map((tag) => (
                      <span
                        key={tag}
                        className="text-[10px] font-extrabold tracking-wide uppercase rounded-full px-2.5 py-1"
                        style={{ backgroundColor: 'rgba(250,204,21,0.16)', color: '#fde68a', border: '1px solid rgba(250,204,21,0.35)' }}
                      >
                        {tag}
                      </span>
                    ))}
                  </div>
                  <h1 className="text-2xl md:text-4xl font-extrabold tracking-tight leading-tight mt-4 mb-2 max-w-xl">{event.name}</h1>
                  <div className="flex items-center gap-4 flex-wrap text-sm text-white/70 mt-3">
                    <span className="flex items-center gap-2">
                      <HiOutlineCalendarDays className="w-4 h-4" />
                      {formatDate(event.date)}{event.eventTime ? ` · ${event.eventTime}` : ''}
                    </span>
                    {event.venue && (
                      <span className="flex items-center gap-2">
                        <HiOutlineMapPin className="w-4 h-4" />
                        {event.venue}
                      </span>
                    )}
                  </div>
                </div>
                <div className="relative z-10 hidden md:flex flex-col items-center gap-4">
                  {chip}
                  <div className="bg-white text-slate-900 rounded-2xl p-4 w-44 shadow-xl rotate-3">
                    <p className="text-[9px] font-black tracking-wide text-slate-400">MEANT &middot; EVENT PASS</p>
                    <p className="text-base font-black leading-tight mt-2.5">{event.name}</p>
                    <p className="text-[10px] text-slate-400 mt-2.5 pt-2.5 border-t border-dashed border-slate-200">{formatDateShort(event.date).toUpperCase()}</p>
                  </div>
                </div>
              </>
            );
          })()}
        </div>

        {/* ═══ LAYOUT ═══ */}
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_300px] gap-5 mt-5 items-start">
          <div className="grid grid-cols-1 gap-4">
            {hasActiveRegistration && participants.length > 0 && (
              <article className="bg-white border border-slate-200 rounded-2xl p-6">
                <h2 className="text-base font-bold text-slate-900 mb-1">Participants &amp; registrations</h2>
                <p className="text-xs text-slate-400 mb-4">Named on your registration</p>
                <div className="grid grid-cols-1 gap-2.5">
                  {participants.map((p) => {
                    const assignedFields = getPortalAssignedFields(p.assignedFields, portalVisibleFields);
                    const activityBoxes = getActivityFieldBoxes(p.name, itemSelections, items);
                    const hasAnyActivityValue = activityBoxes.some((box) => box.fields.some((f) => f.value != null));
                    return (
                      <div key={p.id} className="flex items-start gap-3 border border-slate-200 rounded-xl p-3">
                        <div className="w-9 h-9 rounded-lg bg-slate-100 text-slate-500 flex items-center justify-center font-bold text-sm shrink-0 mt-0.5">{initials(p.name)}</div>
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-bold text-slate-900 truncate">{p.name}</p>
                          {p.age && <p className="text-xs text-slate-400 mt-0.5">Age {p.age}</p>}
                          {assignedFields.length > 0 && (
                            <div className="flex flex-wrap gap-1.5 mt-2">
                              {assignedFields.map((f) => (
                                <span
                                  key={f.label}
                                  className="inline-flex items-center gap-1 text-xs font-bold pl-2 pr-2.5 py-1 rounded-lg bg-indigo-50 text-indigo-700 border border-indigo-100"
                                >
                                  <span className="font-semibold text-indigo-400">{f.label}</span>
                                  <span className="text-indigo-300">·</span>
                                  {f.value}
                                </span>
                              ))}
                            </div>
                          )}
                          {activityBoxes.length > 0 && (
                            hasAnyActivityValue ? (
                              <div className="flex flex-wrap gap-2 mt-2">
                                {activityBoxes.map((box) => (
                                  <div key={box.itemLabel} className="border border-slate-200 rounded-xl p-2.5 flex-1 min-w-[150px]">
                                    <p className="text-xs font-bold text-slate-700 mb-1.5 truncate">{box.itemLabel}</p>
                                    <div className="flex flex-wrap gap-1.5">
                                      {box.fields.map((f) => (
                                        <div key={f.label} className="rounded-lg px-2.5 py-1.5 bg-indigo-50 min-w-[60px]">
                                          <p className="text-[9px] font-bold text-indigo-400 uppercase tracking-wide">{f.label}</p>
                                          <p className="text-sm font-extrabold text-indigo-700">{f.value ?? '—'}</p>
                                        </div>
                                      ))}
                                    </div>
                                  </div>
                                ))}
                              </div>
                            ) : (
                              <div className="mt-2 border border-dashed border-slate-200 rounded-xl p-2.5 text-xs text-slate-400">
                                Competition details have not been assigned yet.
                              </div>
                            )
                          )}
                        </div>
                        {event.checkoutEnabled && p.checkedInAt && !p.checkedOutAt ? (
                          <button
                            type="button"
                            onClick={() => handleCheckoutOne(p.id)}
                            disabled={!!checkingOutId}
                            aria-label={`Check out ${p.name}`}
                            className="inline-flex items-center justify-center gap-1.5 shrink-0 text-sm font-bold px-4 text-white transition-opacity disabled:opacity-60"
                            style={{ borderRadius: '8px', height: '80px', backgroundColor: 'var(--btn-color)' }}
                          >
                            <HiOutlineArrowRightOnRectangle className="w-5 h-5" />
                            {checkingOutId === p.id ? 'Checking out…' : 'Check Out'}
                          </button>
                        ) : (
                          <StatusBadge tone={p.checkedOutAt ? 'blue' : p.checkedInAt ? 'green' : 'slate'}>
                            {p.checkedOutAt ? 'Checked out' : p.checkedInAt ? 'Checked in' : 'Registered'}
                          </StatusBadge>
                        )}
                      </div>
                    );
                  })}
                </div>
                {activeItemSelections.length > 0 && (
                  <div className="mt-4 pt-4 border-t border-slate-100">
                    <div className="flex items-center justify-between mb-2.5">
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Your Items</p>
                      <StatusBadge tone={paymentStatus === 'paid' ? 'green' : 'amber'}>{paymentStatus === 'paid' ? 'Paid' : 'Payment Due'}</StatusBadge>
                    </div>
                    <div className="grid grid-cols-1 gap-3">
                      {activeItemSelections.map((s, i) => {
                        const { entryTypeLabel, participantDetails, itemFieldAnswers } = describeSelection(s);
                        const anyParticipantFields = participantDetails.some((p) => p.fieldAnswers.length > 0);
                        return (
                          <div key={i}>
                            <div className="flex items-center justify-between text-sm">
                              <span className="text-slate-700">
                                {s.itemName}{entryTypeLabel ? ` (${entryTypeLabel})` : ''}{Number(s.quantity) > 1 ? ` ×${s.quantity}` : ''}
                              </span>
                              <span className="font-mono tabular-nums font-semibold text-slate-900 shrink-0 ml-2">{formatCurrency(parseAmount(s.priceCharged))}</span>
                            </div>
                            {participantDetails.length > 0 && !anyParticipantFields && (
                              <p className="text-xs text-slate-400 mt-0.5">{participantDetails.map((p) => p.name).join(', ')}</p>
                            )}
                            {anyParticipantFields && (
                              <div className="mt-1 pl-3 border-l-2 border-slate-100 space-y-1">
                                {participantDetails.map((p, pi) => (
                                  <div key={pi}>
                                    <p className="text-xs font-medium text-slate-600">{p.name}</p>
                                    {p.fieldAnswers.map((f) => (
                                      <p key={f.label} className="text-xs text-slate-500 pl-2">{f.label}: <span className="text-slate-700">{f.value}</span></p>
                                    ))}
                                  </div>
                                ))}
                              </div>
                            )}
                            {itemFieldAnswers.length > 0 && (
                              <div className="mt-1 pl-3 border-l-2 border-slate-100">
                                {itemFieldAnswers.map((f) => (
                                  <p key={f.label} className="text-xs text-slate-500">{f.label}: <span className="text-slate-700">{f.value}</span></p>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </article>
            )}

            {hasPendingEventAction && (
            <article className="bg-white border border-slate-200 rounded-2xl p-6">
              <h2 className="text-base font-bold text-slate-900 mb-1">Event actions</h2>
              <p className="text-xs text-slate-400 mb-4">Based on your registration status</p>
              {(() => {
                // One consistent accent color for every normal "available"
                // action — Cancel (danger) and Already Checked In (success)
                // are the only states that earn their own color, since they
                // carry real distinct meaning. Disabled is always flat light
                // grey with muted icon/text, never colored.
                type Tone = 'accent' | 'danger' | 'success' | 'neutral';
                const GRADIENTS: Record<Tone, string> = {
                  accent: 'linear-gradient(135deg, var(--btn-color), var(--btn-hover))',
                  danger: 'linear-gradient(135deg, #fb7185, #e11d48)',
                  success: 'linear-gradient(135deg, #34d399, #059669)',
                  neutral: '',
                };
                const actionButtonClass = (enabled: boolean) =>
                  `rounded-2xl py-6 px-3 text-center transition-all duration-150 ${
                    enabled
                      ? 'text-white shadow-md hover:shadow-lg hover:-translate-y-0.5 active:translate-y-0 active:shadow-sm'
                      : 'bg-slate-100 text-slate-400 cursor-not-allowed'
                  }`;

                const registrationButtons: { key: string; onClick?: () => void; icon: React.ReactNode; label: string; subtitle: string; disabled?: boolean; tone: Tone }[] = [];
                if (hasActiveRegistration) {
                  // Always both, same as Check-in always showing — a
                  // disabled grey card with "Not available" explains itself,
                  // rather than silently collapsing into one generic button
                  // when the admin has turned self-service edit/cancel off.
                  // Once everyone's checked in, editing or cancelling the
                  // registration no longer makes sense — lock both out
                  // regardless of the admin's self-service settings.
                  const editAllowed = event.selfServiceEditEnabled && !allCheckedIn;
                  const cancelAllowed = event.selfServiceCancelEnabled && !allCheckedIn;
                  // A disabled grey "Edit"/"Cancel" card explaining itself
                  // was only useful while there was some chance it could
                  // still become available this session — once it can't
                  // (admin has it off, or this registration's already
                  // checked in), it's just clutter. Omit instead of disable.
                  if (editAllowed) {
                    registrationButtons.push({
                      key: 'edit',
                      onClick: () => router.push(`/events/${eventId}/register`),
                      icon: <HiOutlinePencilSquare className="w-7 h-7 mx-auto mb-2" />,
                      label: 'Edit',
                      subtitle: 'Available now',
                      tone: 'accent',
                    });
                  }
                  if (cancelAllowed) {
                    registrationButtons.push({
                      key: 'cancel',
                      onClick: () => router.push(`/events/${eventId}/register?action=cancel`),
                      icon: <HiOutlineXCircle className="w-7 h-7 mx-auto mb-2" />,
                      label: 'Cancel',
                      subtitle: "Can't be undone",
                      tone: 'danger',
                    });
                  }
                } else if (event.registrationOpen) {
                  registrationButtons.push({
                    key: 'register',
                    onClick: () => router.push(`/events/${eventId}/register`),
                    icon: <HiOutlineTicket className="w-7 h-7 mx-auto mb-2" />,
                    label: terminology.registerCta || 'Register',
                    subtitle: 'Available now',
                    tone: 'accent',
                  });
                } else {
                  registrationButtons.push({
                    key: 'closed',
                    icon: <HiOutlineTicket className="w-7 h-7 mx-auto mb-2" />,
                    label: 'Registration Closed',
                    subtitle: 'Not yet available',
                    disabled: true,
                    tone: 'neutral',
                  });
                }
                // Only offered once the admin has turned it on for this
                // event, everyone's already checked in, and not everyone's
                // been checked out yet — hidden the moment there's nothing
                // left to pick up, same reasoning as showCheckinCard below.
                const showCheckout = !!event.checkoutEnabled && allCheckedIn && !allCheckedOut;
                // Once checked in, that status is already on every
                // participant's own badge below — an inert green "You're all
                // set" card here is just taking up a grid slot.
                const showCheckinCard = !allCheckedIn;
                const totalButtons = registrationButtons.length + (showCheckinCard ? 1 : 0) + (showCheckout ? 1 : 0);
                const checkinTone: Tone = checkinDisabled ? 'neutral' : 'accent';
                const checkinSubtitle = !checkinAllowed ? 'Not yet available' : 'Available now';
                const checkoutTone: Tone = 'accent';
                const eligibleForCheckoutCount = participants.filter((p) => p.checkedInAt && !p.checkedOutAt).length;
                return (
                  <div className={`grid gap-3 ${totalButtons >= 3 ? 'grid-cols-3' : 'grid-cols-2'}`}>
                    {registrationButtons.map((b) => {
                      const enabled = !!b.onClick && !b.disabled;
                      return (
                        <button
                          key={b.key}
                          onClick={b.onClick}
                          disabled={!enabled}
                          className={actionButtonClass(enabled)}
                          style={enabled ? { background: GRADIENTS[b.tone] } : undefined}
                        >
                          {b.icon}
                          <span className="text-base font-bold block">{b.label}</span>
                          <span className={`text-xs mt-1 block ${enabled ? 'text-white/75' : 'text-slate-400'}`}>{b.subtitle}</span>
                        </button>
                      );
                    })}
                    {showCheckinCard && (
                      <button
                        onClick={() => router.push(`/events/${eventId}/checkin`)}
                        disabled={checkinDisabled}
                        className={actionButtonClass(!checkinDisabled)}
                        style={!checkinDisabled ? { background: GRADIENTS[checkinTone] } : undefined}
                      >
                        {checkinDisabled ? (
                          <HiOutlineClock className="w-7 h-7 mx-auto mb-2" />
                        ) : (
                          <HiOutlineQrCode className="w-7 h-7 mx-auto mb-2" />
                        )}
                        <span className="text-base font-bold block">{checkinLabel}</span>
                        <span className={`text-xs mt-1 block ${!checkinDisabled ? 'text-white/75' : 'text-slate-400'}`}>{checkinSubtitle}</span>
                      </button>
                    )}
                    {showCheckout && (
                      <button
                        onClick={handleCheckout}
                        disabled={checkingOut || eligibleForCheckoutCount === 0}
                        className={actionButtonClass(eligibleForCheckoutCount > 0)}
                        style={eligibleForCheckoutCount > 0 ? { background: GRADIENTS[checkoutTone] } : undefined}
                      >
                        <HiOutlineArrowRightOnRectangle className="w-7 h-7 mx-auto mb-2" />
                        <span className="text-base font-bold block">
                          {checkingOut ? 'Checking out…' : `Check Out All (${eligibleForCheckoutCount})`}
                        </span>
                        <span className={`text-xs mt-1 block ${eligibleForCheckoutCount > 0 ? 'text-white/75' : 'text-slate-400'}`}>
                          Picking up now
                        </span>
                      </button>
                    )}
                  </div>
                );
              })()}
            </article>
            )}

            {event.description && (
              <article className="bg-white border border-slate-200 rounded-2xl p-6">
                <h2 className="text-base font-bold text-slate-900 mb-3">About this event</h2>
                <EventDescription description={event.description} />
                <div className="grid grid-cols-2 gap-3 mt-4">
                  <div className="bg-slate-50 rounded-xl p-3">
                    <p className="text-[10px] text-slate-400 font-extrabold tracking-wide">EVENT DATE</p>
                    <p className="text-sm font-bold text-slate-900 mt-1">{formatDateShort(event.date)}</p>
                  </div>
                  <div className="bg-slate-50 rounded-xl p-3">
                    <p className="text-[10px] text-slate-400 font-extrabold tracking-wide">REGISTRATION STATUS</p>
                    <p className="text-sm font-bold mt-1" style={{ color: event.registrationOpen ? '#16834b' : '#64748b' }}>{event.registrationOpen ? 'Open' : 'Closed'}</p>
                  </div>
                </div>
              </article>
            )}
          </div>

          <aside className="grid grid-cols-1 gap-4">
            <article className="bg-white border border-slate-200 rounded-2xl p-5">
              <h2 className="text-base font-bold text-slate-900 mb-1">Event day</h2>
              <p className="text-2xl font-extrabold text-slate-900 mt-2">{formatDateShort(event.date)}</p>
              <p className="text-xs text-slate-400 mt-0.5">{parseLocalDate(event.date).toLocaleDateString('en-US', { weekday: 'long', timeZone: 'America/Chicago' })}</p>
            </article>

            {(sponsors.eventSponsors.length > 0 || sponsors.generalSponsors.length > 0) && (
              <article className="bg-white border border-slate-200 rounded-2xl p-5">
                <h2 className="text-base font-bold text-slate-900 mb-3">Event sponsors</h2>
                {sponsors.eventSponsors.length > 0 && <SponsorGroupList sponsors={sponsors.eventSponsors} />}
                {sponsors.generalSponsors.length > 0 && (
                  <div className={sponsors.eventSponsors.length > 0 ? 'mt-3' : ''}>
                    <SponsorGroupList sponsors={sponsors.generalSponsors} />
                  </div>
                )}
              </article>
            )}
          </aside>
        </div>

        <div className="text-center py-6 mt-2">
          <p className="text-[10px] text-slate-300 font-medium">&copy; 2026 MEANT (Malayalee Engineers&apos; Association of North Texas)</p>
        </div>
      </main>
    </div>
  );
}
