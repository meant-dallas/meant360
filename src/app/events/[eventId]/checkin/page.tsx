import { notFound } from 'next/navigation';
import { Metadata } from 'next';
import { getPublicDetail } from '@/services/events.service';
import { getItemsEventPublicDetail } from '@/services/event-items.service';
import { getPublicSettings, getEventPaymentConfig } from '@/services/settings.service';
import { NotFoundError } from '@/services/crud.service';
import { eventRepository } from '@/repositories';
import CheckinClient from './CheckinClient';
import ItemsCheckinClient from './ItemsCheckinClient';

export const dynamic = 'force-dynamic';

interface PageProps {
  params: { eventId: string };
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  try {
    const event = await getPublicDetail(params.eventId);
    return {
      title: `Check In - ${event.name} | MEANT`,
      description: `Check in to ${event.name}`,
    };
  } catch {
    return { title: 'Check In | MEANT' };
  }
}

export default async function CheckinPage({ params }: PageProps) {
  const bare = await eventRepository.findById(params.eventId);
  if (!bare) notFound();

  if (bare.registrationModel === 'items') {
    const [itemsDetail, publicSettings, paymentConfig] = await Promise.all([
      getItemsEventPublicDetail(params.eventId),
      getPublicSettings(),
      getEventPaymentConfig(params.eventId),
    ]);
    return (
      <ItemsCheckinClient
        eventId={params.eventId}
        event={itemsDetail.event}
        terminology={itemsDetail.terminology}
        items={itemsDetail.items}
        activitySelectionRequired={itemsDetail.activitySelectionRequired}
        requirePreRegistration={itemsDetail.requirePreRegistration}
        selfServiceEditEnabled={itemsDetail.event.selfServiceEditEnabled}
        discountRules={itemsDetail.discountRules}
        remainingTotalActivitySlots={itemsDetail.remainingTotalActivitySlots}
        maxTotalActivitySlots={itemsDetail.maxTotalActivitySlots}
        paymentConfig={paymentConfig}
        feeSettings={publicSettings.feeSettings}
        membershipTypes={publicSettings.membershipSettings?.membershipTypes || []}
      />
    );
  }

  let event;
  try {
    event = await getPublicDetail(params.eventId);
  } catch (error) {
    if (error instanceof NotFoundError) notFound();
    throw error;
  }

  const publicSettings = await getPublicSettings();

  return (
    <CheckinClient
      eventData={{
        id: event.id,
        name: event.name,
        description: event.description,
        date: event.date,
        status: event.status,
        categoryLogoUrl: event.categoryLogoUrl,
        categoryBgColor: event.categoryBgColor,
        pricingRules: event.pricingRules,
        guestPolicy: event.guestPolicy,
        capacityMode: event.capacityMode,
        activities: event.activities,
        activityPricingMode: event.activityPricingMode,
        requirePreRegistration: event.requirePreRegistration,
      }}
      feeSettings={publicSettings.feeSettings}
    />
  );
}
