import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsISO31661Alpha2 } from 'class-validator';
import { JwtAuthGuard } from '../../iam/authentication/guards/jwt-auth.guard';
import { ProviderWorkAreaCitiesService } from './work-area-cities.service';

class WorkAreaCitiesQuery {
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toUpperCase() : value,
  )
  @IsISO31661Alpha2()
  countryCode!: string;
}

/** Shared by accepted providers and onboarding; no onboarding-completion gate. */
@UseGuards(JwtAuthGuard)
@Controller({ path: 'me/provider/work-area-cities', version: '1' })
export class ProviderWorkAreaCitiesController {
  constructor(private readonly cities: ProviderWorkAreaCitiesService) {}

  @Get()
  list(@Query() query: WorkAreaCitiesQuery) {
    return this.cities.list(query.countryCode);
  }
}
