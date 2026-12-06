import { Injectable } from '@nestjs/common';
import { ADMIN_SETTINGS_SCHEMA } from '@homeservicemarketplace/contracts';
import type {
  CreateProviderWorkAreaChangeRequest,
  DecideProviderWorkAreaChangeResponse,
  ListProviderWorkAreaChangesResponse,
  ProviderWorkArea,
  ProviderWorkAreaChange,
  ProviderWorkAreaChangeView,
} from '@homeservicemarketplace/contracts';
import { Prisma, type PrismaTx } from '@homeservicemarketplace/database';
import { z } from 'zod';
import { PrismaService } from '../../../infrastructure/prisma/prisma.service';
import { TransactionRunner } from '../../../infrastructure/prisma/transaction.runner';
import { PlatformSettingRepository } from '../../../infrastructure/persistence/settings/platform-setting.repository';
import { normaliseCityKey } from '../../../shared/geo/service-area';
import { AppError } from '../../../shared/errors/app-error';
import { AuditService } from '../../iam/audit/audit.service';
import { hasCurrentAdminMembership } from '../../iam/authorization/current-admin';
import { PermissionResolverService } from '../../iam/authorization/services/permission-resolver.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { MarketRegistryService } from '../onboarding/market/market-registry.service';
import { ProviderOnboardingDefaultsService } from '../onboarding/market/onboarding-defaults.service';
import {
  checkTimezoneAgainstMarket,
  decideTimezone,
} from '../onboarding/market/timezone-precedence.policy';
import { isValidTimezone } from '../onboarding/market/supported-market';
import {
  checkRadius,
  RADIUS_MAX_SETTING,
  RADIUS_MIN_SETTING,
} from '../onboarding/service-area/radius-policy';
import {
  resolveWorkAreaPoint,
  WORK_AREA_POINT_MESSAGE,
} from '../onboarding/service-area/work-area-point.policy';
import type { ListProviderWorkAreaChangesQueryDto } from './work-area-change.dto';
import { resolveWorkAreaCity } from '../../../shared/geo/work-area-city';
import { canonicalCountryName, providerCountry } from '../../../shared/geo/market-pricing';

const profileInclude = {
  availabilityIntervals: { select: { timezone: true }, take: 1, orderBy: { id: 'asc' as const } },
  onboardingDraft: { select: { data: true } },
  workAreaChanges: {
    where: { status: 'APPROVED' as const },
    orderBy: [{ reviewedAt: 'desc' as const }, { id: 'desc' as const }],
    take: 1,
    select: { timezone: true },
  },
} satisfies Prisma.ProviderProfileInclude;
type WorkAreaProfile = Prisma.ProviderProfileGetPayload<{ include: typeof profileInclude }>;
const requestInclude = { providerProfile: { select: { displayName: true } } } as const;
const adminRequestInclude = {
  providerProfile: { select: { displayName: true, userId: true } },
} as const;
type ChangeRow = Prisma.ProviderWorkAreaChangeGetPayload<{ include: typeof requestInclude }>;
const areaSchema = z.object({
  countryCode: z.string().nullable(),
  country: z.string().nullable(),
  city: z.string().nullable(),
  cityId: z.string().nullable().optional(),
  lat: z.number().nullable(),
  lng: z.number().nullable(),
  radiusKm: z.number().nullable(),
  timezone: z.string().nullable(),
});

@Injectable()
export class ProviderWorkAreaChangeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tx: TransactionRunner,
    private readonly markets: MarketRegistryService,
    private readonly settings: PlatformSettingRepository,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly permissions: PermissionResolverService,
    private readonly defaults: ProviderOnboardingDefaultsService,
  ) {}

  async get(userId: string): Promise<ProviderWorkAreaChangeView> {
    return this.tx.run(
      async (db) => {
        const profile = await this.ownedProfile(userId, db);
        const [pending, latest] = await Promise.all([
          db.providerWorkAreaChange.findFirst({
            where: { providerProfileId: profile.id, status: 'PENDING' },
            include: requestInclude,
          }),
          db.providerWorkAreaChange.findFirst({
            where: { providerProfileId: profile.id },
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            include: requestInclude,
          }),
        ]);
        const current = await this.currentReadProjection(profile, db);
        return {
          current: current.area,
          currentValidation: current.validation,
          revision: profile.serviceAreaRevision,
          canRequestChange: eligible(profile),
          pending: pending ? toChange(pending) : null,
          latest: latest ? toChange(latest) : null,
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }

  async request(
    userId: string,
    input: CreateProviderWorkAreaChangeRequest,
  ): Promise<ProviderWorkAreaChangeView> {
    await this.transaction(async (db) => {
      await this.lockOwned(userId, db);
      const profile = await this.ownedProfile(userId, db);
      if (!eligible(profile)) throw conflict('WORK_AREA_CHANGE_UNAVAILABLE');
      if (profile.serviceAreaRevision !== input.expectedRevision)
        throw conflict('WORK_AREA_REVISION_CHANGED');
      const current = await this.currentReadProjection(profile, db);
      const requested = await this.validateArea(input, current.area, db);
      const reason = requiredReason(input.reason);
      const existing = await db.providerWorkAreaChange.findFirst({
        where: { providerProfileId: profile.id, status: 'PENDING' },
        include: requestInclude,
      });
      if (existing) {
        if (
          existing.baseRevision === input.expectedRevision &&
          JSON.stringify(requestedArea(existing)) === JSON.stringify(requested) &&
          existing.reason === reason
        )
          return;
        throw conflict('WORK_AREA_CHANGE_PENDING');
      }
      if (sameArea(current.area, requested)) throw conflict('WORK_AREA_UNCHANGED');
      const request = await db.providerWorkAreaChange.create({
        data: {
          providerProfileId: profile.id,
          baseRevision: profile.serviceAreaRevision,
          previousArea: currentArea(profile) as unknown as Prisma.InputJsonValue,
          countryCode: requested.countryCode!,
          city: requested.city!,
          cityId: requested.cityId,
          lat: requested.lat,
          lng: requested.lng,
          radiusKm: requested.radiusKm!,
          timezone: requested.timezone!,
          reason,
        },
      });
      await this.audit.record(
        {
          type: 'PROVIDER_WORK_AREA_CHANGE_REQUESTED',
          userId,
          metadata: { providerProfileId: profile.id, workAreaChangeId: request.id },
        },
        db,
      );
    });
    return this.get(userId);
  }

  async cancel(userId: string, id: string): Promise<ProviderWorkAreaChangeView> {
    await this.transaction(async (db) => {
      await this.lockOwned(userId, db);
      const profile = await this.ownedProfile(userId, db);
      const request = await db.providerWorkAreaChange.findFirst({
        where: { id, providerProfileId: profile.id },
      });
      if (!request) throw notFound();
      if (request.status === 'CANCELLED') return;
      if (request.status !== 'PENDING') throw conflict('WORK_AREA_CHANGE_ALREADY_DECIDED');
      await db.providerWorkAreaChange.update({
        where: { id },
        data: { status: 'CANCELLED', reviewedAt: new Date() },
      });
      await this.audit.record(
        {
          type: 'PROVIDER_WORK_AREA_CHANGE_CANCELLED',
          userId,
          metadata: { providerProfileId: profile.id, workAreaChangeId: id },
        },
        db,
      );
    });
    return this.get(userId);
  }

  async list(
    adminId: string,
    query: ListProviderWorkAreaChangesQueryDto,
  ): Promise<ListProviderWorkAreaChangesResponse> {
    const db = this.prisma.client;
    const granted = await this.assertAdmin(adminId, db, false);
    const take = Math.min(Math.max(query.take ?? 25, 1), 100);
    const rows = await db.providerWorkAreaChange.findMany({
      where: {
        status: query.status ?? 'PENDING',
        ...(query.providerProfileId ? { providerProfileId: query.providerProfileId } : {}),
        providerProfile: { deletedAt: null },
      },
      include: adminRequestInclude,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: take + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    });
    const items = rows.slice(0, take).map<ProviderWorkAreaChange>((row) => ({
      ...toChange(row),
      availableActions:
        row.status === 'PENDING' &&
        row.providerProfile.userId !== adminId &&
        granted.has('user:write:any')
          ? ['APPROVE', 'REJECT']
          : [],
    }));
    return {
      items,
      nextCursor: rows.length > take ? items[items.length - 1]!.id : null,
      canDecide: granted.has('user:write:any'),
    };
  }

  async decide(
    adminId: string,
    id: string,
    action: 'APPROVED' | 'REJECTED',
    reason: string,
  ): Promise<DecideProviderWorkAreaChangeResponse> {
    return this.transaction(async (db) => {
      await this.assertAdmin(adminId, db, true);
      const candidate = await db.providerWorkAreaChange.findUnique({ where: { id } });
      if (!candidate) throw notFound();
      await db.$queryRaw`SELECT "id" FROM "ProviderProfile" WHERE "id" = ${candidate.providerProfileId} FOR UPDATE`;
      // The profile lock may have waited behind another review. Recheck the
      // live grants after that wait, before making a decision.
      await this.assertAdmin(adminId, db, true);
      const request = await db.providerWorkAreaChange.findUnique({
        where: { id },
        include: requestInclude,
      });
      if (!request) throw notFound();
      const profile = await db.providerProfile.findUnique({
        where: { id: request.providerProfileId },
        include: profileInclude,
      });
      if (!profile || profile.deletedAt || !profile.userId) throw notFound();
      if (profile.userId === adminId)
        throw new AppError('FORBIDDEN', 'You cannot review your own work-area request.', 403);
      if (request.status === action) return { request: toChange(request) };
      if (request.status !== 'PENDING') throw conflict('WORK_AREA_CHANGE_ALREADY_DECIDED');
      const decisionReason = requiredReason(reason);
      if (action === 'APPROVED') {
        const owned = await this.ownedProfile(profile.userId, db);
        if (!eligible(owned)) throw conflict('WORK_AREA_CHANGE_UNAVAILABLE');
        if (profile.serviceAreaRevision !== request.baseRevision)
          throw conflict('WORK_AREA_REVISION_CHANGED');
        // Re-read the live market and radius policy. Approval cannot grant a
        // market disabled since the proposal was submitted.
        const target = await this.validateArea(
          {
            expectedRevision: request.baseRevision,
            countryCode: request.countryCode,
            city: request.city,
            cityId: request.cityId ?? undefined,
            lat: request.lat,
            lng: request.lng,
            radiusKm: request.radiusKm,
            timezone: request.timezone,
            reason: request.reason,
          },
          currentArea(profile),
          db,
        );
        const moved = await db.providerProfile.updateMany({
          where: { id: profile.id, serviceAreaRevision: request.baseRevision },
          data: {
            serviceAreaCountryCode: target.countryCode,
            serviceAreaCountry: target.country,
            serviceAreaCity: target.city,
            serviceAreaCityId: target.cityId,
            serviceAreaCityKey: normaliseCityKey(target.city),
            serviceAreaLat: target.lat,
            serviceAreaLng: target.lng,
            serviceAreaRadiusKm: target.radiusKm,
            serviceAreaRevision: { increment: 1 },
          },
        });
        if (moved.count !== 1) throw conflict('WORK_AREA_REVISION_CHANGED');
        // Old city/district references cannot survive a reviewed relocation.
        await db.providerServiceArea.deleteMany({ where: { providerProfileId: profile.id } });
        // Weekly hours keep their local clock minutes. Existing bookings and
        // their dates/locations are never rewritten by this command.
        await db.providerAvailabilityInterval.updateMany({
          where: { providerProfileId: profile.id },
          data: { timezone: target.timezone! },
        });
        await db.$executeRaw`
          UPDATE "ProviderOnboardingDraft"
          SET "data" = COALESCE("data", '{}'::jsonb) || ${JSON.stringify({ timezone: target.timezone })}::jsonb,
              "version" = "version" + 1, "lastSavedAt" = NOW(), "updatedAt" = NOW()
          WHERE "providerProfileId" = ${profile.id}
        `;
        await this.defaults.recordExplicitRadius(profile.id, target.radiusKm!, db);
      }
      const updated = await db.providerWorkAreaChange.update({
        where: { id },
        data: { status: action, decisionReason, reviewedByUserId: adminId, reviewedAt: new Date() },
        include: requestInclude,
      });
      await this.audit.record(
        {
          type:
            action === 'APPROVED'
              ? 'ADMIN_WORK_AREA_CHANGE_APPROVED'
              : 'ADMIN_WORK_AREA_CHANGE_REJECTED',
          userId: adminId,
          metadata: { providerProfileId: profile.id, workAreaChangeId: id, newStatus: action },
        },
        db,
      );
      await this.notifications.createForUser(
        {
          dedupeKey: `provider-work-area:${id}:${action}`,
          userId: profile.userId,
          actorUserId: adminId,
          type: 'SYSTEM',
          title:
            action === 'APPROVED'
              ? 'تمت الموافقة على منطقة العمل | Work area approved'
              : 'تم رفض تغيير منطقة العمل | Work area change declined',
          body: decisionReason,
          deepLink: '/provider/profile/work-area',
        },
        db,
      );
      return { request: toChange(updated) };
    });
  }

  private async validateArea(
    input: CreateProviderWorkAreaChangeRequest,
    current: ProviderWorkArea,
    db: PrismaTx,
  ): Promise<ProviderWorkArea> {
    const market = await this.markets.findEnabled(input.countryCode, db);
    if (!market)
      throw new AppError('VALIDATION_ERROR', 'Choose an enabled operating country.', 400, {
        reason: 'MARKET_NOT_SUPPORTED',
      });
    const city = input.city?.trim();
    if (
      !city ||
      city.length > 120 ||
      Array.from(city).some(
        (character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127,
      )
    )
      throw new AppError('VALIDATION_ERROR', 'Enter a valid operating city.', 400);
    const catalogCity = await resolveWorkAreaCity(db, {
      countryCode: market.countryCode,
      cityId: input.cityId,
      city,
    });
    const lat = input.lat ?? null;
    const lng = input.lng ?? null;
    if (
      (lat !== null && (!Number.isFinite(lat) || lat < -90 || lat > 90)) ||
      (lng !== null && (!Number.isFinite(lng) || lng < -180 || lng > 180))
    )
      throw new AppError('VALIDATION_ERROR', 'Choose a valid operating point.', 400);
    const point = resolveWorkAreaPoint({
      stored: { lat: null, lng: null },
      requested: { lat, lng },
      market,
      marketChanged: true,
    });
    if (!point.ok)
      throw new AppError('VALIDATION_ERROR', WORK_AREA_POINT_MESSAGE[point.code], 400, {
        reason: point.code,
      });
    const radius = checkRadius(input.radiusKm, {
      minKm: await this.numberSetting(RADIUS_MIN_SETTING, db),
      maxKm: await this.numberSetting(RADIUS_MAX_SETTING, db),
    });
    if (!Number.isInteger(input.radiusKm) || !radius.ok)
      throw new AppError(
        'VALIDATION_ERROR',
        'Choose a radius within the allowed operating range.',
        400,
      );
    const decision = decideTimezone({
      existingTimezone:
        input.timezone ?? (current.countryCode === market.countryCode ? current.timezone : null),
      market,
    });
    if (
      input.timezone !== undefined &&
      (!isValidTimezone(input.timezone) ||
        checkTimezoneAgainstMarket(input.timezone, market).kind !== 'COMPATIBLE')
    )
      throw new AppError('VALIDATION_ERROR', 'Choose a timezone allowed in this country.', 400, {
        reason: 'TIMEZONE_NOT_IN_MARKET',
      });
    if (
      decision.kind === 'ASK' ||
      checkTimezoneAgainstMarket(decision.timezone, market).kind !== 'COMPATIBLE'
    )
      throw new AppError('VALIDATION_ERROR', 'Choose the timezone of the operating city.', 400, {
        reason: 'TIMEZONE_REQUIRED',
      });
    return {
      countryCode: market.countryCode,
      country:
        new Intl.DisplayNames(['en'], { type: 'region' }).of(market.countryCode) ??
        market.countryCode,
      city: catalogCity.labelEn,
      cityId: catalogCity.id,
      lat: point.lat,
      lng: point.lng,
      radiusKm: input.radiusKm,
      timezone: decision.timezone,
    };
  }

  private async ownedProfile(userId: string, db: PrismaTx): Promise<WorkAreaProfile> {
    const profile = await db.providerProfile.findFirst({
      where: {
        userId,
        deletedAt: null,
        user: {
          isActive: true,
          status: 'ACTIVE',
          deletedAt: null,
          userRoles: { some: { role: { name: 'provider', deletedAt: null } } },
        },
      },
      include: profileInclude,
    });
    if (!profile) throw notFound();
    return profile;
  }

  private async currentReadProjection(
    profile: WorkAreaProfile,
    db: PrismaTx,
  ): Promise<{
    area: ProviderWorkArea;
    validation: 'VERIFIED' | 'REVIEW_REQUIRED';
  }> {
    const area = currentArea(profile);
    if (!area.countryCode || !area.city) return { area, validation: 'REVIEW_REQUIRED' };
    try {
      const city = await resolveWorkAreaCity(db, {
        countryCode: area.countryCode,
        cityId: area.cityId,
        city: area.city,
      });
      return { area: { ...area, cityId: city.id }, validation: 'VERIFIED' };
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      // Unknown historical labels remain readable, but cannot be represented
      // as a verified operating area. No legacy row or audit snapshot changes.
      return { area, validation: 'REVIEW_REQUIRED' };
    }
  }

  private async lockOwned(userId: string, db: PrismaTx): Promise<void> {
    await db.$queryRaw`SELECT "id" FROM "ProviderProfile" WHERE "userId" = ${userId} AND "deletedAt" IS NULL FOR UPDATE`;
  }

  private async assertAdmin(adminId: string, db: PrismaTx, decide: boolean): Promise<Set<string>> {
    const granted = await this.permissions.resolveFreshForUser(adminId, db);
    if (
      !(await hasCurrentAdminMembership(db, adminId)) ||
      !granted.has('user:read:any') ||
      (decide && !granted.has('user:write:any'))
    )
      throw new AppError('FORBIDDEN', 'Administrator permission required.', 403);
    return granted;
  }

  private async numberSetting(key: string, db: PrismaTx): Promise<number> {
    const setting = await this.settings.findByKey(key, db);
    const fallback = ADMIN_SETTINGS_SCHEMA.find((item) => item.key === key)?.default;
    return typeof setting?.value === 'number'
      ? setting.value
      : typeof fallback === 'number'
        ? fallback
        : 0;
  }

  private async transaction<T>(fn: (db: PrismaTx) => Promise<T>): Promise<T> {
    try {
      return await this.tx.run(fn, { timeout: 15_000 });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        ['P2002', 'P2034'].includes(error.code)
      )
        throw conflict('WORK_AREA_CHANGE_CONCURRENT_UPDATE');
      throw error;
    }
  }
}

function currentArea(profile: WorkAreaProfile): ProviderWorkArea {
  const data = profile.onboardingDraft?.data;
  const scratchTimezone =
    data && typeof data === 'object' && !Array.isArray(data) && typeof data.timezone === 'string'
      ? data.timezone
      : null;
  return {
    countryCode: providerCountry(profile),
    country: canonicalCountryName(providerCountry(profile)) ?? profile.serviceAreaCountry,
    city: profile.serviceAreaCity,
    cityId: profile.serviceAreaCityId ?? null,
    lat: profile.serviceAreaLat,
    lng: profile.serviceAreaLng,
    radiusKm: profile.serviceAreaRadiusKm,
    timezone:
      profile.availabilityIntervals[0]?.timezone ??
      scratchTimezone ??
      profile.workAreaChanges[0]?.timezone ??
      null,
  };
}

function requestedArea(row: ChangeRow): ProviderWorkArea {
  return {
    countryCode: row.countryCode,
    country:
      new Intl.DisplayNames(['en'], { type: 'region' }).of(row.countryCode) ?? row.countryCode,
    city: row.city,
    cityId: row.cityId ?? null,
    lat: row.lat,
    lng: row.lng,
    radiusKm: row.radiusKm,
    timezone: row.timezone,
  };
}

function toChange(row: ChangeRow): ProviderWorkAreaChange {
  return {
    id: row.id,
    providerProfileId: row.providerProfileId,
    providerDisplayName: row.providerProfile.displayName,
    status: row.status,
    previous: areaSchema.parse(row.previousArea),
    requested: requestedArea(row),
    reason: row.reason,
    decisionReason: row.decisionReason,
    createdAt: row.createdAt.toISOString(),
    reviewedAt: row.reviewedAt?.toISOString() ?? null,
  };
}

function eligible(profile: WorkAreaProfile): boolean {
  return (
    profile.status === 'ACTIVE' &&
    profile.standingState !== 'SUSPENDED' &&
    profile.standingState !== 'TERMINATED'
  );
}

function sameArea(a: ProviderWorkArea, b: ProviderWorkArea): boolean {
  return (
    a.countryCode === b.countryCode &&
    (a.cityId && b.cityId
      ? a.cityId === b.cityId
      : normaliseCityKey(a.city) === normaliseCityKey(b.city)) &&
    a.lat === b.lat &&
    a.lng === b.lng &&
    a.radiusKm === b.radiusKm &&
    a.timezone === b.timezone
  );
}

function requiredReason(reason: string): string {
  const value = typeof reason === 'string' ? reason.trim() : '';
  if (value.length < 3 || value.length > 500)
    throw new AppError('VALIDATION_ERROR', 'A reason of 3 to 500 characters is required.', 400);
  return value;
}

function notFound(): AppError {
  return new AppError('NOT_FOUND', 'Provider work-area request not found.', 404);
}

function conflict(reason: string): AppError {
  return new AppError(
    'CONFLICT',
    'The operating-area request changed. Refresh and try again.',
    409,
    { reason },
  );
}
