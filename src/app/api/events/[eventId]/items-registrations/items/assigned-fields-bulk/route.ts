import { NextRequest, NextResponse } from 'next/server';
import { jsonResponse, errorResponse, validateBody, requireAuth } from '@/lib/api-helpers';
import { itemSelectionParticipantsAssignedFieldsBulkSchema } from '@/types/schemas';
import { bulkUpdateItemSelectionParticipantAssignedFields } from '@/services/event-items.service';

export const dynamic = 'force-dynamic';

// Staff-only — backs the Activity Fields Sheet upload in ItemsEventDetail.tsx.
// One request for the whole sheet, not one PATCH per row, so a large
// event's Activity rosters don't trip the per-IP rate limiter in middleware.ts.
export async function PATCH(
  request: NextRequest,
  { params }: { params: { eventId: string } },
) {
  const auth = await requireAuth();
  if (auth instanceof NextResponse) return auth;

  try {
    const body = await request.json();
    const validated = await validateBody(itemSelectionParticipantsAssignedFieldsBulkSchema, body);
    if (validated instanceof NextResponse) return validated;

    const result = await bulkUpdateItemSelectionParticipantAssignedFields(params.eventId, validated.updates);
    return jsonResponse(result);
  } catch (error) {
    console.error('PATCH /api/events/[eventId]/items-registrations/items/assigned-fields-bulk error:', error);
    return errorResponse('Failed to update participants', 500, error);
  }
}
