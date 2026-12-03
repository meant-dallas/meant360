import { NextRequest, NextResponse } from 'next/server';
import { getToken } from 'next-auth/jwt';

// ========================================
// Middleware: Auth, Rate Limiting, Security Headers
// ========================================

// --- Rate Limiting (in-memory, per-IP) ---

interface RateLimitEntry {
  count: number;
  resetAt: number;
}

const rateLimitMap = new Map<string, RateLimitEntry>();
const RATE_LIMIT_WINDOW = 60 * 1000; // 1 minute
const RATE_LIMIT_MAX = 30; // 30 requests per minute

function isRateLimited(ip: string): boolean {
  const now = Date.now();
  const entry = rateLimitMap.get(ip);

  if (!entry || now > entry.resetAt) {
    rateLimitMap.set(ip, { count: 1, resetAt: now + RATE_LIMIT_WINDOW });
    return false;
  }

  entry.count++;
  if (entry.count > RATE_LIMIT_MAX) {
    return true;
  }
  return false;
}

// Cleanup stale entries periodically (every 5 minutes)
setInterval(() => {
  const now = Date.now();
  rateLimitMap.forEach((entry, key) => {
    if (now > entry.resetAt) {
      rateLimitMap.delete(key);
    }
  });
}, 5 * 60 * 1000);

// --- Security Headers ---

const securityHeaders: Record<string, string> = {
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Strict-Transport-Security': 'max-age=63072000; includeSubDomains; preload',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Content-Security-Policy': [
    "default-src 'self'",
    "script-src 'self' 'unsafe-eval' 'unsafe-inline' https://web.squarecdn.com https://sandbox.web.squarecdn.com https://www.paypal.com https://www.sandbox.paypal.com https://*.paypalobjects.com https://www.googletagmanager.com https://vercel.live",
    "style-src 'self' 'unsafe-inline' https://web.squarecdn.com https://sandbox.web.squarecdn.com https://*.paypalobjects.com https://vercel.live",
    "img-src 'self' data: https: http: https://lh3.googleusercontent.com https://*.paypal.com https://*.paypalobjects.com https://www.google-analytics.com https://vercel.live",
    "frame-src https://web.squarecdn.com https://sandbox.web.squarecdn.com https://www.paypal.com https://www.sandbox.paypal.com https://*.paypal.com https://vercel.live",
    "worker-src 'self' blob:",
    "connect-src 'self' https://pci-connect.squareup.com https://pci-connect.squareupsandbox.com https://web.squarecdn.com https://sandbox.web.squarecdn.com https://*.ingest.sentry.io https://www.paypal.com https://www.sandbox.paypal.com https://*.paypal.com https://*.paypalobjects.com https://www.google-analytics.com https://analytics.google.com https://vercel.live wss://ws-us3.pusher.com",
    "font-src 'self' https://square-fonts-production-f.squarecdn.com https://d1g145x70srn7h.cloudfront.net https://vercel.live",
  ].join('; '),
};

function applySecurityHeaders(response: NextResponse): NextResponse {
  for (const [key, value] of Object.entries(securityHeaders)) {
    response.headers.set(key, value);
  }
  return response;
}

// --- Public Allowlists ---

// API paths that do NOT require auth
const PUBLIC_API_PATHS = [
  '/api/auth',
  '/api/settings/public',
];

// API paths that are public but rate-limited
const RATE_LIMITED_API_PATHS = [
  '/api/events/', // public event detail, lookup, registrations, checkins, search
  '/api/payments',
  '/api/membership-applications',
];

// Page paths that do NOT require auth
const PUBLIC_PAGE_PREFIXES = [
  '/events/',
  '/auth/',
  '/membership/',
  '/connect',
  '/privacy',
  '/terms',
  '/_next/',
  '/favicon.ico',
];

function isPublicApiPath(pathname: string): boolean {
  return PUBLIC_API_PATHS.some((p) => pathname.startsWith(p));
}

function isPublicEventApiPath(pathname: string): boolean {
  // /api/events/[eventId] (GET only), /api/events/[eventId]/lookup, /api/events/[eventId]/registrations (POST),
  // /api/events/[eventId]/checkins (POST), /api/events/[eventId]/search
  return RATE_LIMITED_API_PATHS.some((p) => pathname.startsWith(p));
}

function isPublicPagePath(pathname: string): boolean {
  return pathname === '/' || PUBLIC_PAGE_PREFIXES.some((p) => pathname.startsWith(p));
}

// --- Middleware ---

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // 1. Rate limit public API endpoints
  if (isPublicEventApiPath(pathname)) {
    const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
    if (isRateLimited(ip)) {
      const response = NextResponse.json(
        { success: false, error: 'Too many requests. Please try again later.' },
        { status: 429 },
      );
      return applySecurityHeaders(response);
    }
  }

  // 2. Auth check for API routes (deny-by-default)
  if (pathname.startsWith('/api/')) {
    // Allow public API paths
    if (isPublicApiPath(pathname)) {
      const response = NextResponse.next();
      return applySecurityHeaders(response);
    }

    // Public event API paths: specific methods are public
    // GET   /api/events/[eventId] — public event detail
    // POST  /api/events/[eventId]/lookup — public lookup (tiered response)
    // POST  /api/events/[eventId]/registrations — registration create (auth enforced in handler)
    // PATCH /api/events/[eventId]/registrations — self-service edit, incl. unauthenticated
    //       guests with a verified OTP guest-session cookie (auth enforced in handler)
    // POST  /api/events/[eventId]/registrations/cancel — self-service cancel, same as above
    // POST  /api/events/[eventId]/checkins — checkin (auth enforced in handler)
    // POST  /api/events/[eventId]/search — public search
    // POST  /api/events/[eventId]/otp — rate-limited OTP send/verify
    // GET   /api/events/[eventId]/my-profile — requires session (enforced in handler)
    // POST  /api/payments — public payment processing
    const eventApiMatch = pathname.match(/^\/api\/events\/[^/]+(\/(?:lookup|registrations(?:\/cancel)?|checkins|search|otp|my-profile))?$/);
    if (eventApiMatch) {
      const isEventDetailGet = !eventApiMatch[1] && request.method === 'GET';
      const isPublicSubRoute = !!eventApiMatch[1] && request.method === 'POST';
      const isRegistrationsEdit = eventApiMatch[1] === '/registrations' && request.method === 'PATCH';
      // my-profile is GET and requires a session (enforced inside the handler)
    const isMyProfileGet = eventApiMatch[1] === '/my-profile' && request.method === 'GET';
    if (isEventDetailGet || isPublicSubRoute || isRegistrationsEdit || isMyProfileGet) {
        const response = NextResponse.next();
        return applySecurityHeaders(response);
      }
    }

    // Items-model (registrationModel: 'items') equivalents of the block
    // above — same public/self-service shape, but identity is proven via
    // the OTP guest-session cookie inside each handler (hasValidGuestSession
    // / isRegistrationOwnerOrStaff in api-helpers.ts) rather than a NextAuth
    // session, since guests never sign in. Every path here is deliberately
    // narrow (exact suffix + method) so nothing beyond what each handler
    // already re-verifies gets a free pass:
    //   POST   /items-otp                                — send/verify/resume OTP
    //   POST   /items-registrations                       — public create
    //   PATCH  /items-registrations/[id]                  — self-service edit
    //   POST   /items-registrations/[id]/cancel            — self-service cancel
    //   POST   /items-registrations/[id]/checkin           — self-service check-in
    //   POST   /items-registrations/[id]/checkin-batch      — self-service batch check-in
    //   POST   /items-registrations/[id]/checkout-batch      — self-service batch check-out
    //   POST   /items-registrations/[id]/participants       — self-service add walk-in attendee
    //   POST   /items-registrations/walkin-checkin          — self-service walk-in (no existing registration)
    // GET /items-registrations (admin list) and per-item admin cancel
    // (/items-registrations/[id]/items/[selId]/cancel) are NOT here on
    // purpose — there is no self-service caller for either, only the admin
    // dashboard, so they fall through to the admin/committee-only default.
    if (/^\/api\/events\/[^/]+\/items-otp$/.test(pathname) && request.method === 'POST') {
      return applySecurityHeaders(NextResponse.next());
    }
    if (/^\/api\/events\/[^/]+\/items-registrations$/.test(pathname) && request.method === 'POST') {
      return applySecurityHeaders(NextResponse.next());
    }
    if (/^\/api\/events\/[^/]+\/items-registrations\/walkin-checkin$/.test(pathname) && request.method === 'POST') {
      return applySecurityHeaders(NextResponse.next());
    }
    if (/^\/api\/events\/[^/]+\/items-registrations\/[^/]+$/.test(pathname) && request.method === 'PATCH') {
      return applySecurityHeaders(NextResponse.next());
    }
    if (/^\/api\/events\/[^/]+\/items-registrations\/[^/]+\/(?:cancel|checkin|checkin-batch|checkout-batch|participants)$/.test(pathname) && request.method === 'POST') {
      return applySecurityHeaders(NextResponse.next());
    }

    if (pathname === '/api/payments' && request.method === 'POST') {
      const response = NextResponse.next();
      return applySecurityHeaders(response);
    }

    // Square Reader callback/status are gated by possession of an
    // unguessable token, not a session — Square's app redirects here after
    // the staff member has already navigated away from any authenticated page.
    if ((pathname === '/api/payments/square-reader/callback' || pathname === '/api/payments/square-reader/status') && request.method === 'GET') {
      const response = NextResponse.next();
      return applySecurityHeaders(response);
    }

    if ((pathname === '/api/membership-applications' || pathname === '/api/membership-applications/send-otp' || pathname === '/api/membership-applications/verify-otp') && request.method === 'POST') {
      const response = NextResponse.next();
      return applySecurityHeaders(response);
    }

    // All other API routes require auth
    const token = await getToken({ req: request });
    if (!token) {
      const response = NextResponse.json(
        { success: false, error: 'Unauthorized' },
        { status: 401 },
      );
      return applySecurityHeaders(response);
    }

    // Role-based access control at the middleware level
    const role = token.role as string | undefined;

    // Portal routes: any authenticated user with a role
    if (pathname.startsWith('/api/portal/')) {
      if (!role) {
        return applySecurityHeaders(
          NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 }),
        );
      }
    }
    // Member renewal: any authenticated user with a role
    else if (pathname === '/api/members/renew' && request.method === 'POST') {
      if (!role) {
        return applySecurityHeaders(
          NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 }),
        );
      }
    }
    // Feedback route: any authenticated user with a role (members can submit + view own)
    else if (pathname.startsWith('/api/feedback')) {
      if (!role) {
        return applySecurityHeaders(
          NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 }),
        );
      }
    }
    // All other API routes: require admin or committee
    else {
      if (role !== 'admin' && role !== 'committee') {
        return applySecurityHeaders(
          NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 }),
        );
      }
    }

    const authResponse = NextResponse.next();
    return applySecurityHeaders(authResponse);
  }

  // 3. Auth check for admin pages (deny-by-default)
  if (!isPublicPagePath(pathname)) {
    const token = await getToken({ req: request });
    if (!token) {
      const signInUrl = new URL('/auth/signin', request.url);
      signInUrl.searchParams.set('callbackUrl', request.url);
      return NextResponse.redirect(signInUrl);
    }
  }

  // 4. Apply security headers to all responses
  const response = NextResponse.next();
  return applySecurityHeaders(response);
}

export const config = {
  matcher: [
    // Match all paths except static files
    '/((?!_next/static|_next/image|favicon.ico|logo\\.png|favicon-.*\\.png|apple-touch-icon\\.png).*)',
  ],
};
