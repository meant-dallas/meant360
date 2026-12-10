import { NextRequest, NextResponse } from 'next/server';
import { jsonResponse, errorResponse, validateBody, requireAuth } from '@/lib/api-helpers';
import { itemsParticipantAssignedFieldsSchema } from '@/types/schemas';
import { updateItemsParticipantAssignedFields } from '@/services/event-items.service';
import { NotFoundError } from '@/services/crud.service';

export const dynamic = 'force-dynamic';

// Staff-only — this sets operational data (room number, bus number, ...)
// assigned by the committee, not something a self-service registrant edits.
export async function PATCH(
  request: NextRequest,
  { params }: { params: { eventId: string; registrationId: string; participantId: string } },
) {
  const auth = await requireAuth();
  if (auth instanceof NextResponse) return auth;

  try {
    const body = await request.json();
    const validated = await validateBody(itemsParticipantAssignedFieldsSchema, body);
    if (validated instanceof NextResponse) return validated;

    const updated = await updateItemsParticipantAssignedFields(
      params.eventId,
      params.registrationId,
      params.participantId,
      validated.assignedFields,
    );
    return jsonResponse(updated);
  } catch (error) {
    if (error instanceof NotFoundError) return errorResponse(error.message, 404);
    console.error('PATCH /api/events/[eventId]/items-registrations/[registrationId]/participants/[participantId] error:', error);
    return errorResponse('Failed to update participant', 500, error);
  }
}
