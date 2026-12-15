import { Controller, Get, Header, Param, Query, UseGuards } from '@nestjs/common';
import { IsIn, IsOptional, Matches } from 'class-validator';
import type { BidProviderResponse } from '@homeservicemarketplace/contracts';
import { CurrentUser } from '../iam/authentication/decorators/current-user.decorator';
import { JwtAuthGuard } from '../iam/authentication/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../iam/authentication/types/authenticated-user';
import { BidProviderService } from './bid-provider.service';

class BidProviderQuery {
  @IsOptional()
  @IsIn(['ar', 'en'])
  locale?: 'ar' | 'en';

  @IsOptional()
  @Matches(/^[a-zA-Z0-9_-]{1,128}$/u)
  cursor?: string;
}

@UseGuards(JwtAuthGuard)
@Controller({ path: 'me/requests/:requestId/bids/:bidId/provider', version: '1' })
export class BidProviderController {
  constructor(private readonly profiles: BidProviderService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  profile(
    @CurrentUser() user: AuthenticatedUser,
    @Param('requestId') requestId: string,
    @Param('bidId') bidId: string,
    @Query() query: BidProviderQuery,
  ): Promise<BidProviderResponse> {
    return this.profiles.get(user.id, requestId, bidId, query.locale ?? 'ar', query.cursor);
  }
}
