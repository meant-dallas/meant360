import { NextRequest, NextResponse } from 'next/server';
import { jsonResponse, errorResponse, validateBody, requireAuth } from '@/lib/api-helpers';
import { itemsParticipantsAssignedFieldsBulkSchema } from '@/types/schemas';
import { bulkUpdateItemsParticipantAssignedFields } from '@/services/event-items.service';

export const dynamic = 'force-dynamic';

// Staff-only — backs the Assigned Fields Sheet upload in ItemsEventDetail.tsx.
// One request for the whole sheet, not one PATCH per row, so a large
// event's roster doesn't trip the per-IP rate limiter in middleware.ts.
export async function PATCH(
  request: NextRequest,
  { params }: { params: { eventId: string } },
) {
  const auth = await requireAuth();
  if (auth instanceof NextResponse) return auth;

  try {
    const body = await request.json();
    const validated = await validateBody(itemsParticipantsAssignedFieldsBulkSchema, body);
    if (validated instanceof NextResponse) return validated;

    const result = await bulkUpdateItemsParticipantAssignedFields(params.eventId, validated.updates);
    return jsonResponse(result);
  } catch (error) {
    console.error('PATCH /api/events/[eventId]/items-registrations/participants/assigned-fields-bulk error:', error);
    return errorResponse('Failed to update participants', 500, error);
  }
}
