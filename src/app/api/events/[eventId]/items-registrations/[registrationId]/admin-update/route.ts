import { NextRequest } from 'next/server';
import { jsonResponse, errorResponse, requireAuth, validateBody } from '@/lib/api-helpers';
import { itemsRegistrationAdminUpdateSchema } from '@/types/schemas';
import { adminUpdateItemsRegistration, RegistrationCancelledError } from '@/services/event-items.service';
import { eventItemRegistrationRepository } from '@/repositories';
import { NotFoundError } from '@/services/crud.service';

export const dynamic = 'force-dynamic';

// Admin/committee-only direct edit of registrationStatus/paymentStatus —
// distinct from the self-service PATCH route above (which recomputes item
// selections/pricing) and from checkout-batch/cancel (which are
// registrant-facing). See adminUpdateItemsRegistration for why this exists.
export async function PATCH(
  request: NextRequest,
  { params }: { params: { eventId: string; registrationId: string } },
) {
  const auth = await requireAuth();
  if (auth instanceof Response) return auth;

  try {
    const body = await request.json();
    const validated = await validateBody(itemsRegistrationAdminUpdateSchema, body);
    if (validated instanceof Response) return validated;

    const registration = await eventItemRegistrationRepository.findById(params.registrationId);
    if (!registration || registration.eventId !== params.eventId) return errorResponse('Registration not found', 404);

    const updated = await adminUpdateItemsRegistration(params.registrationId, validated);
    return jsonResponse(updated);
  } catch (error) {
    if (error instanceof NotFoundError) return errorResponse(error.message, 404);
    if (error instanceof RegistrationCancelledError) return errorResponse(error.message, 409);
    console.error('PATCH /api/events/[eventId]/items-registrations/[registrationId]/admin-update error:', error);
    return errorResponse('Failed to update registration', 500, error);
  }
}
