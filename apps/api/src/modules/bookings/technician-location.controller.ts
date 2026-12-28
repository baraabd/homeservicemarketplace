import { Body, Controller, Get, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import { IsNumber, IsUUID, Max, Min } from 'class-validator';
import {
  ProviderCapability,
  type TechnicianCoordinates,
  type TechnicianShare,
} from '@homeservicemarketplace/contracts';
import { CurrentUser } from '../iam/authentication/decorators/current-user.decorator';
import { CsrfGuard } from '../iam/authentication/guards/csrf.guard';
import { JwtAuthGuard } from '../iam/authentication/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../iam/authentication/types/authenticated-user';
import { Roles } from '../iam/authorization/decorators/roles.decorator';
import { RolesGuard } from '../iam/authorization/guards/roles.guard';
import { ProviderCapabilityGuard } from '../provider/guards/provider-capability.guard';
import { RequireCapability } from '../provider/guards/require-capability.decorator';
import { TechnicianLocationService } from './technician-location.service';

export class ShareDto implements TechnicianShare {
  @IsUUID('4')
  shareId!: string;
}

export class LocationDto extends ShareDto implements TechnicianCoordinates {
  @IsNumber()
  @Min(-90)
  @Max(90)
  lat!: number;

  @IsNumber()
  @Min(-180)
  @Max(180)
  lng!: number;

  @IsNumber()
  @Min(0)
  @Max(100_000)
  accuracyMeters!: number;
}

@UseGuards(JwtAuthGuard, RolesGuard, ProviderCapabilityGuard, CsrfGuard)
@Roles('provider')
@RequireCapability(ProviderCapability.ManageBookings)
@Controller({ path: 'provider/bookings/:bookingId/location', version: '1' })
export class ProviderLocationController {
  constructor(private readonly location: TechnicianLocationService) {}

  @Post('start')
  @HttpCode(200)
  start(@CurrentUser() user: AuthenticatedUser, @Param('bookingId') id: string) {
    return this.location.start(user.id, id);
  }

  @Post()
  @HttpCode(204)
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('bookingId') id: string,
    @Body() input: LocationDto,
  ) {
    return this.location.update(user.id, id, input);
  }

  @Post('stop')
  @HttpCode(204)
  stop(
    @CurrentUser() user: AuthenticatedUser,
    @Param('bookingId') id: string,
    @Body() input: ShareDto,
  ) {
    return this.location.stop(user.id, id, input.shareId);
  }
}

@UseGuards(JwtAuthGuard)
@Controller({ path: 'me/bookings/:bookingId/location', version: '1' })
export class SeekerLocationController {
  constructor(private readonly location: TechnicianLocationService) {}

  @Get()
  read(@CurrentUser() user: AuthenticatedUser, @Param('bookingId') id: string) {
    return this.location.read(user.id, id);
  }
}
