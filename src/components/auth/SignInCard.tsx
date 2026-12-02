'use client';

import { signIn } from 'next-auth/react';
import { useState } from 'react';
import Link from 'next/link';
import { HiOutlineSparkles, HiOutlineBolt, HiOutlineLockClosed } from 'react-icons/hi2';
import GoogleIcon from '@/components/ui/GoogleIcon';

interface SignInCardProps {
  heading: string;
  callbackUrl: string;
  // NextAuth redirects back to /auth/signin with ?error=... on OAuth
  // failure (e.g. AccessDenied) — the root landing page has no such
  // redirect path, so this is only ever passed there.
  oauthError?: string | null;
}

// The Google/Email/OTP sign-in chooser — shared by the root landing page
// and /auth/signin (NextAuth's configured sign-in page), which previously
// each carried their own byte-for-byte copy of this state machine.
export default function SignInCard({ heading, callbackUrl, oauthError }: SignInCardProps) {
  const [mode, setMode] = useState<'choose' | 'email' | 'otp'>('choose');
  const [email, setEmail] = useState('');
  const [otp, setOtp] = useState('');
  const [sending, setSending] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [emailError, setEmailError] = useState('');

  const requestOtp = async () => {
    if (!email.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setEmailError('Please enter a valid email address');
      return;
    }
    setSending(true);
    setEmailError('');
    try {
      const res = await fetch('/api/auth/email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim() }),
      });
      const json = await res.json();
      if (json.success) {
        setMode('otp');
      } else {
        setEmailError(json.error || 'Failed to send code');
      }
    } catch {
      setEmailError('Something went wrong. Please try again.');
    } finally {
      setSending(false);
    }
  };

  const verifyOtp = async () => {
    if (!otp.trim()) return;
    setVerifying(true);
    setEmailError('');
    const result = await signIn('email-otp', {
      email: email.trim(),
      token: otp.trim(),
      callbackUrl,
      redirect: false,
    });
    if (result?.error) {
      setEmailError('Invalid or expired code. Please try again.');
      setVerifying(false);
    } else if (result?.url) {
      window.location.href = result.url;
    }
  };

  const bannerMessage = emailError || (oauthError
    ? (oauthError === 'AccessDenied' ? 'Access denied. Your account is not authorized.' : 'An error occurred during sign in. Please try again.')
    : '');

  return (
    <div className="rounded-2xl border border-white/10 bg-white/5 backdrop-blur-xl p-8 shadow-2xl shadow-black/20">
      <h2 className="text-lg font-semibold text-white text-center mb-1">
        {heading}
      </h2>
      <p className="text-sm text-slate-400 text-center mb-8">
        {mode === 'choose' && 'Choose how you\'d like to sign in'}
        {mode === 'email' && 'Enter your registered email address'}
        {mode === 'otp' && 'Enter the 6-digit code sent to your email'}
      </p>

      {bannerMessage && (
        <div className="mb-6 p-3 rounded-xl bg-red-500/10 border border-red-500/20 text-sm text-red-300 text-center">
          {bannerMessage}
        </div>
      )}

      {mode === 'choose' && (
        <div className="space-y-3">
          <div className="relative inline-block w-full">
            {/* Pinned to the button's own corner (relative wrapper sized
                tightly to just the button, not the whole card) — a small
                fixed-size "sticker" rather than a full-width row, so it
                can't stretch into/clip the button regardless of content. */}
            <span className="absolute -top-2.5 -right-2.5 z-10 inline-flex items-center gap-1 bg-pink-500 text-white text-[10px] font-bold px-2.5 py-1 rounded-full shadow-md shadow-black/30 whitespace-nowrap">
              <HiOutlineSparkles className="w-3 h-3" /> Recommended
            </span>
            <button
              onClick={() => signIn('google', { callbackUrl })}
              className="w-full flex items-center justify-center gap-3 px-4 py-3.5 rounded-xl bg-white hover:bg-gray-50 transition-all duration-200 font-semibold text-gray-700 shadow-lg shadow-black/10 hover:shadow-xl hover:shadow-black/20 hover:scale-[1.02] active:scale-[0.98]"
            >
              <GoogleIcon />
              Sign in with Google
            </button>
          </div>

          <div className="flex items-center justify-center gap-3 text-[11px] text-slate-500">
            <span className="flex items-center gap-1"><HiOutlineBolt className="w-3.5 h-3.5 text-slate-600" /> Faster sign-in</span>
            <span className="w-px h-3 bg-white/10" />
            <span className="flex items-center gap-1"><HiOutlineLockClosed className="w-3.5 h-3.5 text-slate-600" /> More secure</span>
          </div>

          <button
            onClick={() => { setMode('email'); setEmailError(''); }}
            className="w-full text-center text-xs font-semibold text-blue-400 hover:text-blue-300 underline underline-offset-2 py-1 transition-colors"
          >
            Sign in with email instead
          </button>

          <div className="mt-3 text-center">
            <p className="text-xs text-slate-500">
              Access is restricted to authorized MEANT members only.{' '}
              <Link
                href="/membership/apply"
                className="text-blue-400 hover:text-blue-300 hover:underline transition-colors"
              >
                Become a member
              </Link>
            </p>
          </div>
        </div>
      )}

      {mode === 'email' && (
        <div className="space-y-4">
          <div>
            <input
              type="email"
              value={email}
              onChange={(e) => { setEmail(e.target.value); setEmailError(''); }}
              onKeyDown={(e) => e.key === 'Enter' && requestOtp()}
              placeholder="your@email.com"
              className="w-full px-4 py-3.5 rounded-xl bg-white/5 border border-white/10 text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500/50 focus:border-blue-500/50 transition-all"
              autoFocus
            />
          </div>
          <button
            onClick={requestOtp}
            disabled={sending}
            className="w-full px-4 py-3.5 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-50 disabled:cursor-not-allowed transition-all duration-200 font-medium text-white shadow-lg shadow-blue-600/20 hover:shadow-xl hover:shadow-blue-600/30 hover:scale-[1.02] active:scale-[0.98]"
          >
            {sending ? 'Sending code...' : 'Send Login Code'}
          </button>
          <button
            onClick={() => { setMode('choose'); setEmailError(''); }}
            className="w-full text-sm text-slate-500 hover:text-slate-300 transition-colors"
          >
            Back to sign in options
          </button>
        </div>
      )}

      {mode === 'otp' && (
        <div className="space-y-4">
          <p className="text-xs text-slate-500 text-center">
            Code sent to <span className="text-slate-300">{email}</span>
          </p>
          <div>
            <input
              type="text"
              value={otp}
              onChange={(e) => { setOtp(e.target.value.replace(/\D/g, '').slice(0, 6)); setEmailError(''); }}
              onKeyDown={(e) => e.key === 'Enter' && otp.length === 6 && verifyOtp()}
              placeholder="000000"
              maxLength={6}
              className="w-full px-4 py-3.5 rounded-xl bg-white/5 border border-white/10 text-white text-center text-2xl tracking-[0.5em] font-mono placeholder-slate-600 focus:outline-none focus:ring-2 focus:ring-blue-500/50 focus:border-blue-500/50 transition-all"
              autoFocus
            />
          </div>
          <button
            onClick={verifyOtp}
            disabled={verifying || otp.length !== 6}
            className="w-full px-4 py-3.5 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-50 disabled:cursor-not-allowed transition-all duration-200 font-medium text-white shadow-lg shadow-blue-600/20 hover:shadow-xl hover:shadow-blue-600/30 hover:scale-[1.02] active:scale-[0.98]"
          >
            {verifying ? 'Verifying...' : 'Verify & Sign In'}
          </button>
          <div className="flex justify-between">
            <button
              onClick={() => { setMode('email'); setOtp(''); setEmailError(''); }}
              className="text-sm text-slate-500 hover:text-slate-300 transition-colors"
            >
              Change email
            </button>
            <button
              onClick={() => { setOtp(''); setEmailError(''); requestOtp(); }}
              disabled={sending}
              className="text-sm text-blue-400 hover:text-blue-300 transition-colors disabled:opacity-50"
            >
              {sending ? 'Sending...' : 'Resend code'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
