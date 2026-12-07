import { Injectable } from '@nestjs/common';
import type { ProviderWorkAreaCitiesResponse } from '@homeservicemarketplace/contracts';
import type { PrismaTx } from '@homeservicemarketplace/database';
import { PrismaService } from '../../../infrastructure/prisma/prisma.service';
import {
  cityError,
  resolveWorkAreaCity,
  type WorkAreaCitySelection,
} from '../../../shared/geo/work-area-city';
import { MarketRegistryService } from '../onboarding/market/market-registry.service';

@Injectable()
export class ProviderWorkAreaCitiesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly markets: MarketRegistryService,
  ) {}

  async list(countryCode: string): Promise<ProviderWorkAreaCitiesResponse> {
    const market = await this.markets.findEnabled(countryCode);
    if (!market) throw cityError('MARKET_NOT_SUPPORTED');
    const cities = await this.prisma.client.city.findMany({
      where: { countryCode: market.countryCode, isActive: true },
      orderBy: [{ sortOrder: 'asc' }, { labelEn: 'asc' }, { id: 'asc' }],
    });
    return {
      countryCode: market.countryCode,
      catalogAvailable: cities.length > 0,
      cities: cities.map((city) => ({
        id: city.id,
        nameEn: city.labelEn,
        nameAr: city.labelAr || null,
        lat: city.latitude,
        lng: city.longitude,
      })),
    };
  }

  resolve(input: WorkAreaCitySelection, tx?: PrismaTx) {
    return resolveWorkAreaCity(tx ?? this.prisma.client, input);
  }
}
