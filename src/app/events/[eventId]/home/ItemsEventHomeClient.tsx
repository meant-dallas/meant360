'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import QRCode from 'react-qr-code';
import { parseLocalDate, todayCST } from '@/lib/utils';
import { getEventTheme } from '@/lib/event-theme';
import { SponsorGroupList } from '@/components/events/EventSponsorsSection';
import { EventDescription } from '@/components/events/EventDescription';
import { SOCIAL_PLATFORMS } from '@/lib/social-platforms';
import type { SocialLinks, PublicSponsor, ItemsTerminology } from '@/types';
import { HiOutlineCalendarDays, HiOutlineChevronRight, HiOutlineMapPin } from 'react-icons/hi2';

interface UpcomingEvent {
  id: string;
  name: string;
  date: string;
  categoryLogoUrl: string;
}

export interface ItemsEventData {
  id: string;
  name: string;
  date: string;
  description: string;
  status: string;
  categoryLogoUrl: string;
  categoryBgColor: string;
  registrationOpen: string;
  capacity: number;
  spotsRemaining: number;
  upcomingEvents: UpcomingEvent[];
  terminology: ItemsTerminology;
  venue?: string;
  eventTime?: string;
  highlightTags?: string[];
}

interface ItemsEventHomeClientProps {
  event: ItemsEventData;
  socialLinks: SocialLinks | null;
  sponsors: { eventSponsors: PublicSponsor[]; generalSponsors: PublicSponsor[] };
}

export default function ItemsEventHomeClient({ event, socialLinks, sponsors }: ItemsEventHomeClientProps) {
  const router = useRouter();
  const eventId = event.id;
  const [origin, setOrigin] = useState('');
  useEffect(() => { setOrigin(window.location.origin); }, []);

  const formatDate = (dateStr: string) => {
    if (!dateStr) return '';
    try {
      return parseLocalDate(dateStr).toLocaleDateString('en-US', {
        weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', timeZone: 'America/Chicago',
      });
    } catch { return dateStr; }
  };
  const formatDateShort = (dateStr: string) => {
    if (!dateStr) return '';
    try {
      return parseLocalDate(dateStr).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'America/Chicago' });
    } catch { return dateStr; }
  };

  const eventIsToday = event.date === todayCST();
  const registrationOpen = event.registrationOpen?.toLowerCase() === 'true';
  const checkinConfigured = event.terminology.checkinCta !== '';
  const showCheckin = eventIsToday && checkinConfigured;
  const showConfirmIdentity = registrationOpen || showCheckin;
  const hasCapacity = event.capacity > 0;
  const isFull = hasCapacity && event.spotsRemaining === 0;
  const activeSocial = socialLinks ? SOCIAL_PLATFORMS.filter((p) => socialLinks[p.key]) : [];
  const theme = getEventTheme(event.categoryBgColor);
  const hasUpcoming = event.upcomingEvents && event.upcomingEvents.length > 0;

  return (
    <div
      className="min-h-screen bg-slate-50"
      style={{ '--btn-color': theme.btnColor, '--btn-hover': theme.btnHover, '--btn-ring': theme.btnRing } as React.CSSProperties}
    >
      {/* ═══ HEADER ═══ */}
      <header className="h-[70px] bg-white border-b border-slate-200 sticky top-0 z-20 flex items-center justify-between px-5 lg:px-0">
        <div className="max-w-[1120px] w-full mx-auto flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <img src={event.categoryLogoUrl || '/logo.png'} alt="" className="w-9 h-9 rounded-lg object-cover border border-slate-100" />
            <div>
              <p className="font-extrabold tracking-wide text-slate-900 text-sm leading-none">MEANT</p>
              <p className="text-[10px] text-slate-400 font-semibold mt-0.5">Malayalee Engineers&apos; Association of North Texas</p>
            </div>
          </div>
          <span className="text-[11px] font-bold tracking-wide" style={{ color: 'var(--btn-color)' }}>&#9679; EVENT PORTAL</span>
        </div>
      </header>

      <main className="max-w-[1120px] w-full mx-auto px-5 py-7 pb-28">
        <p className="text-xs text-slate-400 mb-4">
          MEANT &nbsp;/&nbsp; <span className="text-slate-600 font-semibold">Upcoming Events</span> &nbsp;/&nbsp; {event.name}
        </p>

        {/* ═══ HERO ═══ */}
        <div className="rounded-3xl overflow-hidden relative p-8 md:p-10 text-white" style={{ background: `linear-gradient(112deg, #0b1728 0%, #14253c 62%, ${theme.btnColor} 140%)` }}>
          <div className="absolute rounded-full border border-white/10 w-[340px] h-[340px] -right-16 -top-40 pointer-events-none" />
          <div className="absolute rounded-full border border-white/10 w-[250px] h-[250px] right-5 -top-28 pointer-events-none" />
          <div className="relative z-10">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="inline-flex items-center gap-2">
                <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: 'var(--btn-color)', boxShadow: '0 0 0 5px rgba(255,255,255,0.08)' }} />
                <span className="text-[11px] font-extrabold tracking-[2px] text-white/60 uppercase">
                  {eventIsToday ? 'Live Today' : event.status}
                </span>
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
            <h1 className="text-3xl md:text-5xl font-extrabold tracking-tight leading-tight mt-4 mb-3 max-w-xl">{event.name}</h1>
            <div className="flex items-center gap-4 flex-wrap text-sm text-white/80 mt-4">
              <span className="flex items-center gap-2">
                <HiOutlineCalendarDays className="w-4 h-4" />
                {eventIsToday ? 'Today' : formatDate(event.date)}{event.eventTime ? ` · ${event.eventTime}` : ''}
              </span>
              {event.venue && (
                <span className="flex items-center gap-2">
                  <HiOutlineMapPin className="w-4 h-4" />
                  {event.venue}
                </span>
              )}
            </div>
            <div className="mt-6 flex items-center gap-3 flex-wrap">
              {hasCapacity && (
                <div>
                  <p className="text-3xl font-extrabold tracking-tight leading-none">{isFull ? 'Full' : event.spotsRemaining}</p>
                  <p className="text-[10px] text-white/50 font-bold tracking-wide mt-1">{isFull ? '' : 'SPOTS REMAINING'}</p>
                </div>
              )}
              <span
                className="inline-block rounded-full px-3 py-1.5 text-[11px] font-bold border"
                style={registrationOpen && !isFull
                  ? { backgroundColor: 'rgba(16,185,129,0.12)', color: '#8ff0bb', borderColor: 'rgba(16,185,129,0.35)' }
                  : { backgroundColor: 'rgba(255,255,255,0.08)', color: 'rgba(255,255,255,0.6)', borderColor: 'rgba(255,255,255,0.15)' }}
              >
                &#9679; {isFull ? 'Full' : registrationOpen ? 'Registration Open' : 'Registration Closed'}
              </span>
            </div>
            {/* Mobile only — on a narrow screen the sidebar's own Confirm
                Identity button (and its surrounding card) can sit well below
                the fold once About/Sponsors are in between, so the primary
                CTA also appears right in the hero. Hidden at lg: the sidebar
                sits beside the hero there, so showing it twice would be
                redundant. */}
            {showConfirmIdentity && (
              <button
                onClick={() => router.push(`/events/${eventId}/event-portal`)}
                className="lg:hidden w-full md:w-auto mt-6 bg-white rounded-xl px-5 py-3 text-sm font-bold"
                style={{ color: theme.btnColor }}
              >
                Confirm Identity &rarr;
              </button>
            )}
          </div>
        </div>

        {/* ═══ LAYOUT ═══ */}
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_285px] gap-5 mt-5 items-start">
          <div className="grid gap-4">
            {event.description && (
              <article className="bg-white border border-slate-200 rounded-2xl p-6">
                <h2 className="text-base font-bold text-slate-900 mb-3">About this event</h2>
                <EventDescription description={event.description} />
              </article>
            )}

            {(sponsors.eventSponsors.length > 0 || sponsors.generalSponsors.length > 0) && (
              <article className="bg-white border border-slate-200 rounded-2xl p-6">
                <h2 className="text-base font-bold text-slate-900 mb-3">Our sponsors</h2>
                {sponsors.eventSponsors.length > 0 && (
                  <div className={sponsors.generalSponsors.length > 0 ? 'mb-4' : ''}>
                    {sponsors.generalSponsors.length > 0 && (
                      <p className="text-[11px] font-bold text-slate-600 uppercase tracking-wide mb-2">Event Sponsors</p>
                    )}
                    <SponsorGroupList sponsors={sponsors.eventSponsors} />
                  </div>
                )}
                {sponsors.generalSponsors.length > 0 && (
                  <div>
                    {sponsors.eventSponsors.length > 0 && (
                      <p className="text-[11px] font-bold text-slate-600 uppercase tracking-wide mb-2">Community Sponsors</p>
                    )}
                    <SponsorGroupList sponsors={sponsors.generalSponsors} />
                  </div>
                )}
              </article>
            )}
          </div>

          <aside className="grid gap-4">
            <article className="bg-white border border-slate-200 rounded-2xl p-5">
              <h2 className="text-base font-bold text-slate-900 mb-3">Registration at a glance</h2>
              <div className="grid gap-2.5 mb-4">
                {hasCapacity && (
                  <div className="bg-slate-50 rounded-xl p-3">
                    <p className="text-[10px] text-slate-400 font-extrabold tracking-wide">AVAILABILITY</p>
                    <p className="text-sm font-bold text-slate-900 mt-1">{isFull ? 'Full' : `${event.spotsRemaining} spots remaining`}</p>
                  </div>
                )}
                <div className="bg-slate-50 rounded-xl p-3">
                  <p className="text-[10px] text-slate-400 font-extrabold tracking-wide">REGISTRATION STATUS</p>
                  <p className="text-sm font-bold mt-1" style={{ color: registrationOpen && !isFull ? '#16834b' : '#64748b' }}>
                    {isFull ? 'Full' : registrationOpen ? 'Open' : 'Closed'}
                  </p>
                </div>
              </div>
              <button onClick={() => router.push(`/events/${eventId}/event-portal`)} className="btn-primary w-full">Confirm Identity &rarr;</button>
              <p className="text-[11px] text-slate-400 text-center mt-2.5">Secure email verification required</p>
            </article>

            {hasUpcoming && (
              <article className="bg-white border border-slate-200 rounded-2xl p-5">
                <h2 className="text-base font-bold text-slate-900 mb-3">More from MEANT</h2>
                <div className="grid grid-cols-1 gap-2.5">
                  {event.upcomingEvents.map((ue, i) => {
                    const daysAway = Math.round((parseLocalDate(ue.date).getTime() - Date.now()) / 86400000);
                    const daysLabel = daysAway <= 0 ? 'Today' : daysAway === 1 ? 'Tomorrow' : `In ${daysAway}d`;
                    const [month, day] = formatDateShort(ue.date).split(' ');
                    return (
                      <button
                        key={ue.id}
                        onClick={() => router.push(`/events/${ue.id}/home`)}
                        className="group flex items-center gap-3 p-3 border border-slate-200 rounded-xl text-left hover:border-slate-300 hover:shadow-md hover:-translate-y-0.5 transition-all duration-150"
                      >
                        <div
                          className="flex-none w-11 h-11 rounded-lg flex flex-col items-center justify-center leading-none text-white"
                          style={{ backgroundColor: 'var(--btn-color)' }}
                        >
                          <span className="text-[9px] font-bold uppercase tracking-wide opacity-90">{month}</span>
                          <span className="text-sm font-extrabold">{day}</span>
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <p className="text-sm font-bold text-slate-900 truncate">{ue.name}</p>
                            {i === 0 && (
                              <span
                                className="shrink-0 text-[9px] font-bold uppercase tracking-wide text-white px-1.5 py-0.5 rounded"
                                style={{ backgroundColor: 'var(--btn-color)' }}
                              >
                                Next
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] font-semibold mt-0.5" style={{ color: 'var(--btn-color)' }}>{daysLabel}</p>
                        </div>
                        <HiOutlineChevronRight className="w-4 h-4 text-slate-300 group-hover:text-slate-500 shrink-0 transition-colors" />
                      </button>
                    );
                  })}
                </div>
              </article>
            )}

            {activeSocial.length > 0 && (() => {
              const connectUrl = `${origin}/connect`;
              return (
                <article className="bg-white border border-slate-200 rounded-2xl p-5">
                  <h2 className="text-base font-bold text-slate-900 mb-3">Stay connected</h2>
                  <div className="flex items-center gap-3">
                    <a href="/connect" className="bg-slate-50 rounded-lg p-2 flex-shrink-0">
                      {origin && <QRCode value={connectUrl} size={56} level="M" />}
                    </a>
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-slate-900">Follow MEANT</p>
                      <p className="text-[11px] text-slate-500 mt-1 leading-snug">Scan to follow the association everywhere.</p>
                    </div>
                  </div>
                </article>
              );
            })()}
          </aside>
        </div>

        <div className="text-center py-6 mt-2">
          <p className="text-[10px] text-slate-300 font-medium mb-0.5">Powered by MEANT Digital Team</p>
          <p className="text-[10px] text-slate-300">&copy; 2026 MEANT (Malayalee Engineers&apos; Association of North Texas)</p>
        </div>
      </main>

      {showConfirmIdentity && (
        <div className="fixed z-20 bottom-0 left-0 right-0 px-4 py-3 bg-white/90 backdrop-blur border-t border-slate-200 flex items-center justify-between gap-4">
          <div className="max-w-[55%] md:max-w-none">
            <p className="text-sm font-bold text-slate-900 truncate">Ready to participate?</p>
            <p className="text-[11px] text-slate-500 truncate">Confirm your identity to register or check in.</p>
          </div>
          <button onClick={() => router.push(`/events/${eventId}/event-portal`)} className="btn-primary shrink-0">Confirm Identity &rarr;</button>
        </div>
      )}
    </div>
  );
}
