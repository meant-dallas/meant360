import { NextRequest, NextResponse } from 'next/server';
import { jsonResponse, errorResponse, validateBody, isRegistrationOwnerOrStaff, getSessionRole } from '@/lib/api-helpers';
import { itemsCheckinSchema } from '@/types/schemas';
import { checkinItemsParticipant, MembershipRenewalRequiredError, ActivitySelectionMissingError } from '@/services/event-items.service';
import { eventItemRegistrationRepository } from '@/repositories';
import { NotFoundError } from '@/services/crud.service';

export const dynamic = 'force-dynamic';

export async function POST(
  request: NextRequest,
  { params }: { params: { eventId: string; registrationId: string } },
) {
  try {
    const body = await request.json();
    const validated = await validateBody(itemsCheckinSchema, body);
    if (validated instanceof NextResponse) return validated;

    const registration = await eventItemRegistrationRepository.findById(params.registrationId);
    if (!registration || registration.eventId !== params.eventId) return errorResponse('Registration not found', 404);

    // Self-service check-in requires the same OTP verification as
    // registration (see items-otp route); admin/committee can also check
    // people in directly from the event dashboard without it.
    const authorized = await isRegistrationOwnerOrStaff(request, params.eventId, registration.contactEmail);
    if (!authorized) return errorResponse('Please verify your email before checking in', 401);

    // Staff checking someone in from the admin dashboard can already see the
    // membership/payment status themselves — don't force a lapsed member
    // through the self-service renewal flow just to be checked in by an
    // admin who's already decided to let them in.
    const { role } = await getSessionRole();
    const isAdminOrCommittee = role === 'admin' || role === 'committee';

    const record = await checkinItemsParticipant(params.registrationId, validated.participantId, {
      membershipRenewal: validated.membershipRenewal,
      skipMembershipCheck: isAdminOrCommittee,
      skipActivityCheck: isAdminOrCommittee,
    });
    return jsonResponse(record);
  } catch (error) {
    if (error instanceof NotFoundError) return errorResponse(error.message, 404);
    if (error instanceof MembershipRenewalRequiredError) return errorResponse(error.message, 402);
    if (error instanceof ActivitySelectionMissingError) return errorResponse(error.message, 400);
    console.error('POST /api/events/[eventId]/items-registrations/[registrationId]/checkin error:', error);
    return errorResponse('Failed to check in', 500, error);
  }
}
