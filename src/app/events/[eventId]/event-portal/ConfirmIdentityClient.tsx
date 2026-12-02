'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { todayCST, parseLocalDate, formatCurrency, parseAmount } from '@/lib/utils';
import { getEventTheme } from '@/lib/event-theme';
import { useGoogleFallbackEmail } from '@/hooks/useGoogleFallbackEmail';
import PublicLayout from '@/components/events/PublicLayout';
import GoogleSignInChooser from '@/components/events/GoogleSignInChooser';
import { StatusBadge, initials } from '@/components/events/StatusBadge';
import { SponsorGroupList } from '@/components/events/EventSponsorsSection';
import { EventDescription } from '@/components/events/EventDescription';
import type { ItemsTerminology, PublicSponsor, ItemConfig } from '@/types';
import {
  HiOutlineEnvelope, HiOutlineLockClosed, HiOutlineExclamationTriangle, HiOutlineTicket,
  HiOutlinePencilSquare, HiOutlineXCircle, HiOutlineQrCode, HiOutlineCheckCircle, HiArrowLeft, HiArrowRight,
  HiOutlineCalendarDays, HiOutlineMapPin, HiOutlineCheckBadge, HiOutlineClock, HiOutlineUserCircle,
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
    capacity?: number;
    spotsRemaining?: number;
    venue?: string;
    eventTime?: string;
    highlightTags?: string[];
    selfServiceEditEnabled?: boolean;
    selfServiceCancelEnabled?: boolean;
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
  const [otpDigits, setOtpDigits] = useState<string[]>(['', '', '', '', '', '']);
  const otpCode = otpDigits.join('');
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
  const otpDigitRefs = useRef<(HTMLInputElement | null)[]>([]);

  const [isMember, setIsMember] = useState(false);
  const [requiresRenewal, setRequiresRenewal] = useState(false);
  const [name, setName] = useState('');
  const [hasActiveRegistration, setHasActiveRegistration] = useState(false);
  const [allCheckedIn, setAllCheckedIn] = useState(false);
  const [paymentStatus, setPaymentStatus] = useState('');
  const [participants, setParticipants] = useState<LookupParticipant[]>([]);
  const [itemSelections, setItemSelections] = useState<LookupItemSelection[]>([]);

  const applyLookup = (data: LookupData, resolvedEmail: string) => {
    setEmail(resolvedEmail);
    setIsMember(!!data.isMember);
    setRequiresRenewal(!!data.requiresRenewal);
    const active = !!data.existingRegistration && data.existingRegistration.registrationStatus !== 'cancelled';
    setHasActiveRegistration(active);
    const activeParticipants = (active && data.existingRegistration?.participants) || [];
    setParticipants(activeParticipants);
    setItemSelections((active && data.existingRegistration?.itemSelections) || []);
    setPaymentStatus((active && data.existingRegistration?.paymentStatus) || '');
    setAllCheckedIn(activeParticipants.length > 0 && activeParticipants.every((p) => !!p.checkedInAt));
    setName((active && data.existingRegistration?.contactName) || data.memberName || resolvedEmail.split('@')[0]);
    setStep('menu');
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

  const handleOtpDigitChange = (index: number, raw: string) => {
    const digit = raw.replace(/\D/g, '').slice(-1);
    setOtpDigits((prev) => prev.map((d, i) => (i === index ? digit : d)));
    if (digit && index < 5) otpDigitRefs.current[index + 1]?.focus();
  };

  const handleOtpDigitKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace' && !otpDigits[index] && index > 0) otpDigitRefs.current[index - 1]?.focus();
    if (e.key === 'Enter') handleVerifyCode();
  };

  const handleOtpPaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const pasted = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6);
    if (!pasted) return;
    e.preventDefault();
    setOtpDigits(Array.from({ length: 6 }, (_, i) => pasted[i] || ''));
    otpDigitRefs.current[Math.min(pasted.length, 5)]?.focus();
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
              <GoogleSignInChooser eventId={eventId} mode="checkin">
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
                onClick={() => { googleFallbackDismissed.current = true; setStep('identify'); setOtpDigits(['', '', '', '', '', '']); setOtpError(''); setViaGoogleFallback(false); }}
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
              <div className="flex gap-2 mb-4">
                {otpDigits.map((digit, i) => (
                  <input
                    key={i}
                    ref={(el) => { otpDigitRefs.current[i] = el; }}
                    type="text"
                    inputMode="numeric"
                    maxLength={1}
                    value={digit}
                    onChange={(e) => handleOtpDigitChange(i, e.target.value)}
                    onKeyDown={(e) => handleOtpDigitKeyDown(i, e)}
                    onPaste={handleOtpPaste}
                    autoFocus={i === 0}
                    className="w-full aspect-square text-center text-xl font-extrabold bg-white border-2 border-slate-200 rounded-xl focus:outline-none"
                    style={{ borderColor: digit ? 'var(--btn-color)' : undefined }}
                  />
                ))}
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
  const theme = getEventTheme(event.categoryBgColor);
  const firstName = name.split(' ')[0] || name;
  const checkinLabel = allCheckedIn ? 'Checked In' : !checkinAllowed ? 'Not Open Yet' : (terminology.checkinCta || 'Check In');
  const checkinDisabled = allCheckedIn || !checkinAllowed;
  const hasCapacity = !!event.capacity && event.capacity > 0;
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
              <p className="font-extrabold tracking-wide text-slate-900 text-sm leading-none">MEANT360</p>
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
                      {allCheckedIn ? 'Checked In' : hasActiveRegistration ? 'Registered' : event.registrationOpen ? 'Registration Open' : 'Registration Closed'}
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
                    <p className="text-[9px] font-black tracking-wide text-slate-400">MEANT360 &middot; EVENT PASS</p>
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
          <div className="grid gap-4">
            {hasActiveRegistration && participants.length > 0 && (
              <article className="bg-white border border-slate-200 rounded-2xl p-6">
                <h2 className="text-base font-bold text-slate-900 mb-1">Participants &amp; registrations</h2>
                <p className="text-xs text-slate-400 mb-4">Named on your registration</p>
                <div className="grid gap-2.5">
                  {participants.map((p) => (
                    <div key={p.id} className="flex items-center gap-3 border border-slate-200 rounded-xl p-3">
                      <div className="w-9 h-9 rounded-lg bg-slate-100 text-slate-500 flex items-center justify-center font-bold text-sm shrink-0">{initials(p.name)}</div>
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-bold text-slate-900 truncate">{p.name}</p>
                        {p.age && <p className="text-xs text-slate-400">Age {p.age}</p>}
                      </div>
                      <StatusBadge tone={p.checkedInAt ? 'green' : 'slate'}>{p.checkedInAt ? 'Checked in' : 'Registered'}</StatusBadge>
                    </div>
                  ))}
                </div>
                {activeItemSelections.length > 0 && (
                  <div className="mt-4 pt-4 border-t border-slate-100">
                    <div className="flex items-center justify-between mb-2.5">
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Your Items</p>
                      <StatusBadge tone={paymentStatus === 'paid' ? 'green' : 'amber'}>{paymentStatus === 'paid' ? 'Paid' : 'Payment Due'}</StatusBadge>
                    </div>
                    <div className="grid gap-3">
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
                  registrationButtons.push({
                    key: 'edit',
                    onClick: editAllowed ? () => router.push(`/events/${eventId}/register`) : undefined,
                    icon: <HiOutlinePencilSquare className="w-7 h-7 mx-auto mb-2" />,
                    label: 'Edit',
                    subtitle: allCheckedIn ? 'Already checked in' : event.selfServiceEditEnabled ? 'Available now' : 'Not available',
                    disabled: !editAllowed,
                    tone: 'accent',
                  });
                  registrationButtons.push({
                    key: 'cancel',
                    onClick: cancelAllowed ? () => router.push(`/events/${eventId}/register?action=cancel`) : undefined,
                    icon: <HiOutlineXCircle className="w-7 h-7 mx-auto mb-2" />,
                    label: 'Cancel',
                    subtitle: allCheckedIn ? 'Already checked in' : event.selfServiceCancelEnabled ? "Can't be undone" : 'Not available',
                    disabled: !cancelAllowed,
                    tone: 'danger',
                  });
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
                const totalButtons = registrationButtons.length + 1;
                const checkinTone: Tone = allCheckedIn ? 'success' : checkinDisabled ? 'neutral' : 'accent';
                const checkinSubtitle = allCheckedIn ? "You're all set" : !checkinAllowed ? 'Not yet available' : 'Available now';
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
                    <button
                      onClick={() => router.push(`/events/${eventId}/checkin`)}
                      disabled={checkinDisabled}
                      className={actionButtonClass(!checkinDisabled || allCheckedIn)}
                      style={(!checkinDisabled || allCheckedIn) ? { background: GRADIENTS[checkinTone] } : undefined}
                    >
                      {allCheckedIn ? (
                        <HiOutlineCheckCircle className="w-7 h-7 mx-auto mb-2" />
                      ) : checkinDisabled ? (
                        <HiOutlineClock className="w-7 h-7 mx-auto mb-2" />
                      ) : (
                        <HiOutlineQrCode className="w-7 h-7 mx-auto mb-2" />
                      )}
                      <span className="text-base font-bold block">{checkinLabel}</span>
                      <span className={`text-xs mt-1 block ${(!checkinDisabled || allCheckedIn) ? 'text-white/75' : 'text-slate-400'}`}>{checkinSubtitle}</span>
                    </button>
                  </div>
                );
              })()}
            </article>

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

          <aside className="grid gap-4">
            <article className="bg-white border border-slate-200 rounded-2xl p-5">
              <h2 className="text-base font-bold text-slate-900 mb-1">Event day</h2>
              <p className="text-2xl font-extrabold text-slate-900 mt-2">{formatDateShort(event.date)}</p>
              <p className="text-xs text-slate-400 mt-0.5">{parseLocalDate(event.date).toLocaleDateString('en-US', { weekday: 'long', timeZone: 'America/Chicago' })}</p>
              {hasCapacity && (
                <div className="mt-4 pt-4 border-t border-slate-100">
                  <span className="text-xl font-extrabold" style={{ color: 'var(--btn-color)' }}>{event.spotsRemaining}</span>
                  <span className="text-xs text-slate-400 ml-1.5">spots remaining</span>
                  <div className="h-1.5 rounded-full bg-slate-100 mt-2 overflow-hidden">
                    <div
                      className="h-full rounded-full"
                      style={{ width: `${Math.min(100, Math.round(((event.capacity! - Math.max(0, event.spotsRemaining ?? 0)) / event.capacity!) * 100))}%`, backgroundColor: 'var(--btn-color)' }}
                    />
                  </div>
                </div>
              )}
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
