import type { PrismaTx } from '@homeservicemarketplace/database';
import { SERVICE_GROUPS, SERVICE_SPECIALTIES } from '@homeservicemarketplace/contracts';
import { customer, professional } from './isolation';

export const providerId = 'review-plumbing';
const city = { city: 'Damascus', country: 'Syria', lat: 33.5102, lng: 36.29128 };
const price = { currency: 'SYP', amountScale: 2 };
const amount = 5_000_000;

/** Only called inside the first provisioning transaction on an empty instance. */
export async function createJourneys(tx: PrismaTx) {
  await tx.platformSetting.create({ data: { key: 'auth.otpChannel', value: 'email' } });
  await tx.platformSetting.create({
    data: {
      key: 'platform_supported_markets',
      value: [
        {
          countryCode: 'SY',
          enabled: true,
          displayNameKey: 'market.SY',
          defaultTimezone: 'Asia/Damascus',
          bounds: { south: 32.3, west: 35.6, north: 37.4, east: 42.4 },
        },
      ],
    },
  });
  for (const group of SERVICE_GROUPS)
    await tx.serviceCategory.create({ data: { ...group, isLeaf: false } });
  for (const { parentSlug, ...specialty } of SERVICE_SPECIALTIES)
    await tx.serviceCategory.create({
      data: { ...specialty, isLeaf: true, parent: { connect: { slug: parentSlug } } },
    });
  const { id: categoryId } = await tx.serviceCategory.findUniqueOrThrow({
    where: { slug: 'plumbing' },
  });
  const now = new Date();
  await tx.providerProfile.create({
    data: {
      id: providerId,
      userId: professional.id,
      displayName: 'Sami Demo',
      initials: 'SD',
      headline: 'التمديدات الصحية والصيانة المنزلية',
      bio: 'حساب تجريبي لمراجعة المتجر.',
      serviceAreaCity: city.city,
      serviceAreaCityKey: 'damascus',
      serviceAreaCityId: 'geonames-170654',
      serviceAreaCountry: city.country,
      serviceAreaCountryCode: 'SY',
      serviceAreaLat: city.lat,
      serviceAreaLng: city.lng,
      serviceAreaRadiusKm: 10,
      availability: 'ONLINE',
      status: 'ACTIVE',
      submittedForReviewAt: now,
      reviewedAt: now,
      onboardingState: 'ACCEPTED',
      verificationState: 'UNVERIFIED',
      standingState: 'GOOD',
      lifecycleSource: 'NATIVE',
      subscriptionTier: 'NONE',
      lifecycleSyncedAt: now,
      providerType: 'INDIVIDUAL',
      serviceCategories: { create: { serviceCategoryId: categoryId } },
      workAccessGrants: { create: { source: 'MANUAL_OVERRIDE', reason: 'ISOLATED_STORE_REVIEW' } },
    },
  });
  const addressSnapshot = {
    ...city,
    label: 'Demo home',
    line1: 'Sample apartment',
    type: 'HOME' as const,
  };
  const address = await tx.address.create({
    data: { ...addressSnapshot, userId: customer.id, isDefault: true },
  });
  const request = {
    seekerUserId: customer.id,
    categoryId,
    currency: price.currency,
    countryCode: 'SY',
    addressId: address.id,
    addressSnapshot: { ...addressSnapshot, cityKey: 'damascus' },
    locationLat: city.lat,
    locationLng: city.lng,
    locationCityKey: 'damascus',
  };
  // A free account can submit another quote after finishing the booked job.
  // Place the open request beyond the plan's ordinary publication delay.
  await tx.serviceRequest.create({
    data: {
      ...request,
      scheduleType: 'ASAP',
      createdAt: new Date(now.getTime() - 3_600_000),
      description: 'إصلاح تسرب من صنبور الحمام.',
    },
  });
  const quotation = await tx.serviceRequest.create({
    data: { ...request, scheduleType: 'ASAP', description: 'تركيب صنبور جديد للمطبخ.' },
  });
  await tx.bid.create({
    data: {
      ...price,
      requestId: quotation.id,
      providerId,
      amount: 3_500_000,
      responseTimeMinutes: 45,
      pricingType: 'FIXED',
      note: 'يشمل العرض التركيب وفحص الوصلات.',
    },
  });
  const scheduledAt = new Date(Date.now() + 7 * 86400_000);
  const job = await tx.serviceRequest.create({
    data: {
      ...request,
      scheduleType: 'LATER',
      scheduledAt,
      status: 'BID_ACCEPTED',
      description: 'تبديل مصرف حوض المطبخ وفحص وصلات المياه.',
    },
  });
  const bid = await tx.bid.create({
    data: {
      ...price,
      requestId: job.id,
      providerId,
      amount,
      status: 'ACCEPTED',
      responseTimeMinutes: 60,
      pricingType: 'FIXED',
      note: 'يشمل العرض التركيب وفحص التسرب.',
    },
  });
  const booking = await tx.booking.create({
    data: {
      ...price,
      id: 'review-booking',
      bidId: bid.id,
      requestId: job.id,
      providerId,
      seekerUserId: customer.id,
      priceAmount: amount,
      status: 'SCHEDULED',
      scheduledAt,
    },
  });
  await tx.conversation.create({
    data: {
      id: 'review-conversation',
      bookingId: booking.id,
      requestId: job.id,
      participants: {
        create: [
          { role: 'SEEKER', userId: customer.id },
          { role: 'PROVIDER', userId: professional.id, providerProfileId: providerId },
        ],
      },
      messages: {
        create: [
          {
            senderRole: 'SEEKER',
            senderUserId: customer.id,
            body: 'هل يشمل السعر فحص التسرب؟',
            createdAt: now,
          },
          {
            senderRole: 'PROVIDER',
            senderUserId: professional.id,
            body: 'نعم، سأفحص الوصلات بعد التركيب.',
          },
        ],
      },
    },
  });
}
