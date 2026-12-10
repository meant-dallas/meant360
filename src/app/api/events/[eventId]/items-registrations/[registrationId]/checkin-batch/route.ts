import { NextRequest, NextResponse } from 'next/server';
import { jsonResponse, errorResponse, validateBody, isRegistrationOwnerOrStaff, getSessionRole } from '@/lib/api-helpers';
import { itemsCheckinBatchSchema } from '@/types/schemas';
import { checkinItemsParticipants, MembershipRenewalRequiredError, PaymentRequiredError, ActivitySelectionRequiredError } from '@/services/event-items.service';
import { eventItemRegistrationRepository } from '@/repositories';
import { NotFoundError } from '@/services/crud.service';

export const dynamic = 'force-dynamic';

// Front desk checks in everyone selected in one request instead of one per
// person — see checkinItemsParticipants for why this is also meaningfully
// faster than firing the single-participant endpoint N times in parallel
// (the registration fetch and membership gate run once, not once per id).
export async function POST(
  request: NextRequest,
  { params }: { params: { eventId: string; registrationId: string } },
) {
  try {
    const body = await request.json();
    const validated = await validateBody(itemsCheckinBatchSchema, body);
    if (validated instanceof NextResponse) return validated;

    const registration = await eventItemRegistrationRepository.findById(params.registrationId);
    if (!registration || registration.eventId !== params.eventId) return errorResponse('Registration not found', 404);

    const authorized = await isRegistrationOwnerOrStaff(request, params.eventId, registration.contactEmail);
    if (!authorized) return errorResponse('Please verify your email before checking in', 401);

    const { role } = await getSessionRole();
    const isAdminOrCommittee = role === 'admin' || role === 'committee';

    // Payment is a hard stop for everyone, staff included — an unpaid
    // registration can't be checked in from the admin dashboard either; mark
    // it Paid (see adminUpdateItemsRegistration) and then check in. Only the
    // membership-renewal gate stays staff-skippable (see checkinItemsParticipants).
    const result = await checkinItemsParticipants(params.registrationId, validated.participantIds, {
      membershipRenewal: validated.membershipRenewal,
      payment: validated.payment,
      skipMembershipCheck: isAdminOrCommittee,
    });
    return jsonResponse(result);
  } catch (error) {
    if (error instanceof NotFoundError) return errorResponse(error.message, 404);
    if (error instanceof MembershipRenewalRequiredError) return errorResponse(error.message, 402);
    if (error instanceof PaymentRequiredError) return errorResponse(error.message, 402);
    if (error instanceof ActivitySelectionRequiredError) return errorResponse(error.message, 400);
    console.error('POST /api/events/[eventId]/items-registrations/[registrationId]/checkin-batch error:', error);
    return errorResponse('Failed to check in', 500, error);
  }
}
