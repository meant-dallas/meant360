'use client';

import { useSession } from 'next-auth/react';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { analytics } from '@/lib/analytics';
import AuthPageShell, { AuthLoadingSpinner } from '@/components/auth/AuthPageShell';
import SignInCard from '@/components/auth/SignInCard';

export default function LandingPage() {
  const { data: session, status } = useSession();
  const router = useRouter();

  useEffect(() => {
    if (!session) return;
    const role = (session.user as Record<string, unknown>)?.role as string | null;
    if (role === 'admin' || role === 'committee') {
      analytics.loginSuccess(role);
      router.push('/accounting');
    } else if (role === 'member') {
      analytics.loginSuccess(role);
      router.push('/portal');
    }
  }, [session, router]);

  if (status === 'loading') {
    return <AuthLoadingSpinner />;
  }

  return (
    <AuthPageShell showLegalLinks>
      <SignInCard heading="Welcome back" callbackUrl="/" />
    </AuthPageShell>
  );
}
