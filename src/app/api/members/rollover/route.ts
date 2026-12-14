export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import * as Sentry from '@sentry/nextjs';
import { requireAdmin, jsonResponse, errorResponse, validateBody } from '@/lib/api-helpers';
import { membershipRolloverSchema } from '@/types/schemas';
import { membershipRolloverService } from '@/services/membership-rollover.service';
import { logActivity } from '@/lib/audit-log';

export async function GET(request: NextRequest) {
  // Admin-only — the preview lists real members by name/email in bulk.
  const auth = await requireAdmin();
  if (auth instanceof Response) return auth;

  try {
    const year = parseInt(request.nextUrl.searchParams.get('year') || '', 10);
    if (Number.isNaN(year)) return errorResponse('Invalid year', 400);

    const data = await membershipRolloverService.previewRollover(year);
    return jsonResponse(data);
  } catch (error) {
    console.error('GET /api/members/rollover error:', error);
    Sentry.captureException(error, { extra: { context: 'Membership rollover preview' } });
    return errorResponse('Failed to preview membership rollover', 500, error);
  }
}

export async function POST(request: NextRequest) {
  const auth = await requireAdmin();
  if (auth instanceof Response) return auth;

  try {
    const body = await request.json();
    const validated = await validateBody(membershipRolloverSchema, body);
    if (validated instanceof NextResponse) return validated;

    const result = await membershipRolloverService.runRollover(validated.year, auth.email);

    // One summary entry for the whole batch, not one per affected member —
    // same precedent as the bulk-email flow in email.service.ts.
    logActivity({
      userEmail: auth.email,
      action: 'update',
      entityType: 'Membership',
      entityId: `membership_rollover_${validated.year}`,
      entityLabel: `Membership Rollover ${validated.year}`,
      description: `Membership rollover for ${validated.year}: ${result.count} member(s) moved to Not Renewed`,
    });

    return jsonResponse(result);
  } catch (error) {
    console.error('POST /api/members/rollover error:', error);
    Sentry.captureException(error, { extra: { context: 'Membership rollover run' } });
    return errorResponse('Failed to run membership rollover', 500, error);
  }
}
