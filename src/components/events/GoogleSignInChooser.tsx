'use client';

import { useState } from 'react';
import { signIn } from 'next-auth/react';
import { HiOutlineSparkles, HiOutlineBolt, HiOutlineLockClosed } from 'react-icons/hi2';
import GoogleIcon from '@/components/ui/GoogleIcon';

interface GoogleSignInChooserProps {
  eventId: string;
  mode: 'register' | 'checkin' | 'event-portal';
  // The email/OTP fields — collapsed behind "Use email instead" by default
  // so Google (faster, no OTP round-trip) reads as the primary path, not an
  // equal-weight alternative.
  children: React.ReactNode;
}

/**
 * The "Sign in with Google" option on an items-model register/check-in
 * page's identify step, shared by both pages so the chooser is byte-for-
 * byte identical (see docs/unified-registration-checkin-flow.html). A
 * known member/spouse succeeds immediately with a real NextAuth session;
 * an unrecognized Google account is redirected back here with the OTP
 * already sent (see auth.ts's signIn callback and useGoogleFallbackEmail)
 * instead of a generic "Access Denied".
 *
 * The button itself stays in Google's standard neutral style (white,
 * bordered, unmodified logo) per Google's branding guidelines — the
 * "Recommended" badge and reassurance row below are what signal this is
 * the preferred path, not a recolored/branded button fill.
 */
export default function GoogleSignInChooser({ eventId, mode, children }: GoogleSignInChooserProps) {
  const [showEmail, setShowEmail] = useState(false);

  return (
    <div className="space-y-3">
      <div className="relative">
        <span className="absolute -top-3.5 right-3 inline-flex items-center gap-1.5 bg-violet-100 text-violet-700 text-xs font-bold px-3 py-1.5 rounded-full shadow-sm">
          <HiOutlineSparkles className="w-3.5 h-3.5" /> Recommended
        </span>
        <button
          type="button"
          onClick={() => signIn('google', { callbackUrl: `/events/${eventId}/${mode}` })}
          className="w-full flex items-center justify-center gap-3 py-3.5 rounded-xl border-2 border-slate-200 bg-white hover:bg-slate-50 hover:border-slate-300 transition-colors font-bold text-slate-800 shadow-sm"
        >
          <GoogleIcon />
          Continue with Google
        </button>
      </div>
      <div className="flex items-center justify-center gap-3 text-[11px] text-slate-500">
        <span className="flex items-center gap-1"><HiOutlineBolt className="w-3.5 h-3.5 text-slate-400" /> Faster sign-in</span>
        <span className="w-px h-3 bg-slate-200" />
        <span className="flex items-center gap-1"><HiOutlineLockClosed className="w-3.5 h-3.5 text-slate-400" /> More secure</span>
      </div>
      {showEmail ? (
        <>
          <div className="relative">
            <div className="absolute inset-0 flex items-center">
              <div className="w-full border-t border-slate-200" />
            </div>
            <div className="relative flex justify-center text-xs">
              <span className="px-3 text-slate-400 bg-white">or</span>
            </div>
          </div>
          {children}
        </>
      ) : (
        <button
          type="button"
          onClick={() => setShowEmail(true)}
          className="w-full text-center text-xs font-semibold underline underline-offset-2 py-1"
          style={{ color: 'var(--btn-color)' }}
        >
          Use email instead
        </button>
      )}
    </div>
  );
}
