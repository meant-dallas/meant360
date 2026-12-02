import { notFound, redirect } from 'next/navigation';
import { Metadata } from 'next';
import { getItemsEventPublicDetail, getItemsEventHomeDetail } from '@/services/event-items.service';
import { getPublicSponsors } from '@/services/sponsors.service';
import { eventRepository } from '@/repositories';
import type { PublicSponsor } from '@/types';
import ConfirmIdentityClient from './ConfirmIdentityClient';
import * as Sentry from '@sentry/nextjs';

export const dynamic = 'force-dynamic';

interface PageProps {
  params: { eventId: string };
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  try {
    const itemsDetail = await getItemsEventPublicDetail(params.eventId);
    return { title: `${itemsDetail.event.name} - Event Portal | MEANT 360` };
  } catch {
    return { title: 'Event Portal | MEANT 360' };
  }
}

// Items-model only — the single entry gate that replaces Home's separate
// Register/Check-in buttons (see EventHomeClient) for this registration
// model. Regular-model events keep their existing Home buttons and never
// link here.
export default async function ConfirmIdentityPage({ params }: PageProps) {
  const bare = await eventRepository.findById(params.eventId);
  if (!bare) notFound();
  if (bare.registrationModel !== 'items') redirect(`/events/${params.eventId}/home`);

  // getItemsEventPublicDetail doesn't carry capacity/spotsRemaining (only
  // getItemsEventHomeDetail computes those) — fetched separately rather than
  // widening the shared public-detail service used by register/checkin too.
  const [itemsDetail, homeDetail] = await Promise.all([
    getItemsEventPublicDetail(params.eventId),
    getItemsEventHomeDetail(params.eventId),
  ]);

  let sponsors: { eventSponsors: PublicSponsor[]; generalSponsors: PublicSponsor[] } = { eventSponsors: [], generalSponsors: [] };
  try {
    const eventYear = itemsDetail.event.date ? itemsDetail.event.date.slice(0, 4) : undefined;
    sponsors = await getPublicSponsors({ eventId: params.eventId, year: eventYear });
  } catch (err) {
    Sentry.captureException(err, { extra: { context: 'Sponsor lookup failed on confirm-identity page', eventId: params.eventId } });
  }

  return (
    <ConfirmIdentityClient
      eventId={params.eventId}
      event={{
        ...itemsDetail.event,
        capacity: homeDetail.capacity,
        spotsRemaining: homeDetail.spotsRemaining,
      }}
      terminology={itemsDetail.terminology}
      sponsors={sponsors}
      items={itemsDetail.items}
    />
  );
}
