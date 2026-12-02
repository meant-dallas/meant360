'use client';

import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import AuthPageShell, { AuthLoadingSpinner } from '@/components/auth/AuthPageShell';
import SignInCard from '@/components/auth/SignInCard';

function SignInContent() {
  const searchParams = useSearchParams();
  const error = searchParams.get('error');
  const callbackUrl = searchParams.get('callbackUrl') || '/';

  return (
    <AuthPageShell>
      <SignInCard heading="Sign in to continue" callbackUrl={callbackUrl} oauthError={error} />
    </AuthPageShell>
  );
}

export default function SignInPage() {
  return (
    <Suspense fallback={<AuthLoadingSpinner />}>
      <SignInContent />
    </Suspense>
  );
}
