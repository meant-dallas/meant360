import { NextRequest, NextResponse } from 'next/server';
import { jsonResponse, errorResponse, validateBody, isRegistrationOwnerOrStaff } from '@/lib/api-helpers';
import { itemsCheckoutBatchSchema } from '@/types/schemas';
import { checkoutItemsParticipants, CheckoutNotEnabledError } from '@/services/event-items.service';
import { eventItemRegistrationRepository } from '@/repositories';
import { NotFoundError } from '@/services/crud.service';

export const dynamic = 'force-dynamic';

// Parent/guardian checking out everyone (or a subset) already checked in on
// this registration — same authorization as check-in itself: the verified
// registrant (self-service, from the event portal) or an admin/committee
// staff member.
export async function POST(
  request: NextRequest,
  { params }: { params: { eventId: string; registrationId: string } },
) {
  try {
    const body = await request.json();
    const validated = await validateBody(itemsCheckoutBatchSchema, body);
    if (validated instanceof NextResponse) return validated;

    const registration = await eventItemRegistrationRepository.findById(params.registrationId);
    if (!registration || registration.eventId !== params.eventId) return errorResponse('Registration not found', 404);

    const authorized = await isRegistrationOwnerOrStaff(request, params.eventId, registration.contactEmail);
    if (!authorized) return errorResponse('Please verify your email before checking out', 401);

    const result = await checkoutItemsParticipants(params.eventId, params.registrationId, validated.participantIds);
    return jsonResponse(result);
  } catch (error) {
    if (error instanceof NotFoundError) return errorResponse(error.message, 404);
    if (error instanceof CheckoutNotEnabledError) return errorResponse(error.message, 403);
    console.error('POST /api/events/[eventId]/items-registrations/[registrationId]/checkout-batch error:', error);
    return errorResponse('Failed to check out', 500, error);
  }
}
