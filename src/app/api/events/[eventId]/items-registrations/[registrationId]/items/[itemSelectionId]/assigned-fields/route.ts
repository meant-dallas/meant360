import { NextRequest, NextResponse } from 'next/server';
import { jsonResponse, errorResponse, requireAuth, validateBody } from '@/lib/api-helpers';
import { itemSelectionParticipantAssignedFieldsSchema } from '@/types/schemas';
import { updateItemSelectionParticipantAssignedFields } from '@/services/event-items.service';
import { NotFoundError } from '@/services/crud.service';

export const dynamic = 'force-dynamic';

// Staff-only — sets operational data (competition room, score, ...) on one
// named participant within one Activity entry. Identified by array position
// (participantIndex), not an id — see updateItemSelectionParticipantAssignedFields.
export async function PATCH(
  request: NextRequest,
  { params }: { params: { eventId: string; registrationId: string; itemSelectionId: string } },
) {
  const auth = await requireAuth();
  if (auth instanceof NextResponse) return auth;

  try {
    const body = await request.json();
    const validated = await validateBody(itemSelectionParticipantAssignedFieldsSchema, body);
    if (validated instanceof NextResponse) return validated;

    const updated = await updateItemSelectionParticipantAssignedFields(
      params.eventId,
      params.registrationId,
      params.itemSelectionId,
      validated.participantIndex,
      validated.assignedFields,
    );
    return jsonResponse(updated);
  } catch (error) {
    if (error instanceof NotFoundError) return errorResponse(error.message, 404);
    console.error('PATCH /api/events/[eventId]/items-registrations/[registrationId]/items/[itemSelectionId]/assigned-fields error:', error);
    return errorResponse('Failed to update participant', 500, error);
  }
}
