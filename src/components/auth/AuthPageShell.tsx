'use client';

import Link from 'next/link';

// Shared chrome for every full-page sign-in surface (root landing page,
// NextAuth's /auth/signin) — background decoration, logo block, and footer.
// Previously duplicated byte-for-byte across both pages.
export default function AuthPageShell({ children, showLegalLinks }: { children: React.ReactNode; showLegalLinks?: boolean }) {
  return (
    <div className="relative min-h-screen flex items-center justify-center overflow-hidden bg-slate-950">
      {/* Animated gradient background */}
      <div className="absolute inset-0">
        <div className="absolute top-[-20%] left-[-10%] w-[500px] h-[500px] rounded-full bg-blue-600/20 blur-[120px] animate-pulse" />
        <div className="absolute bottom-[-20%] right-[-10%] w-[500px] h-[500px] rounded-full bg-purple-600/20 blur-[120px] animate-pulse [animation-delay:1s]" />
        <div className="absolute top-[30%] right-[20%] w-[300px] h-[300px] rounded-full bg-teal-500/15 blur-[100px] animate-pulse [animation-delay:2s]" />
        <div className="absolute bottom-[20%] left-[15%] w-[250px] h-[250px] rounded-full bg-orange-500/10 blur-[80px] animate-pulse [animation-delay:3s]" />
      </div>

      {/* Subtle grid overlay */}
      <div className="absolute inset-0 bg-[linear-gradient(rgba(255,255,255,0.02)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,0.02)_1px,transparent_1px)] bg-[size:64px_64px]" />

      {/* Content */}
      <div className="relative z-10 w-full max-w-sm mx-4">
        {/* Logo */}
        <div className="text-center mb-8">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/logo.png"
            alt="MEANT 360"
            className="w-40 h-40 mx-auto mb-4 drop-shadow-[0_0_40px_rgba(59,130,246,0.3)]"
          />
          <p className="text-sm text-slate-400 tracking-wide">
            The MEANT Community Platform
          </p>
        </div>

        {children}

        {/* Footer */}
        <div className="text-center text-xs text-slate-600 mt-8 space-y-1">
          <p>&copy; 2026 Malayalee Engineers&apos; Association of North Texas</p>
          {showLegalLinks && (
            <p>
              <Link href="/privacy" className="hover:text-slate-400 transition-colors">Privacy Policy</Link>
              <span className="mx-2">&middot;</span>
              <Link href="/terms" className="hover:text-slate-400 transition-colors">Terms of Service</Link>
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

export function AuthLoadingSpinner() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-950">
      <div className="w-10 h-10 border-4 border-blue-500 border-t-transparent rounded-full animate-spin" />
    </div>
  );
}
