import { notFound, redirect } from 'next/navigation';
import { Metadata } from 'next';
import { getItemsEventPublicDetail } from '@/services/event-items.service';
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
  // Deliberately avoids getItemsEventPublicDetail — that does per-item
  // capacity queries plus settingRepository.getAll()/eventRepository.findAll(),
  // and running it a second time (on top of the page body's call) was
  // doubling the Confirm Identity navigation's DB round trips.
  try {
    const bare = await eventRepository.findById(params.eventId);
    return { title: bare ? `${bare.name} - Event Portal | MEANT` : 'Event Portal | MEANT' };
  } catch {
    return { title: 'Event Portal | MEANT' };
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

  const itemsDetail = await getItemsEventPublicDetail(params.eventId);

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
      event={itemsDetail.event}
      terminology={itemsDetail.terminology}
      sponsors={sponsors}
      items={itemsDetail.items}
    />
  );
}
