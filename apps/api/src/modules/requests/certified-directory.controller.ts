import {
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type {
  CertifiedDirectoryPage,
  CertifiedDirectoryProfile,
  CertifiedProvider,
  PublicDirectoryListing,
} from '@homeservicemarketplace/contracts';
import { IsIn, IsOptional, IsString, Length, Matches } from 'class-validator';
import { CurrentUser } from '../iam/authentication/decorators/current-user.decorator';
import { JwtAuthGuard } from '../iam/authentication/guards/jwt-auth.guard';
import { CsrfGuard } from '../iam/authentication/guards/csrf.guard';
import type { AuthenticatedUser } from '../iam/authentication/types/authenticated-user';
import { CertifiedDirectoryService } from './certified-directory.service';

class DirectoryLocale {
  @IsOptional()
  @IsIn(['ar', 'en'])
  locale?: 'ar' | 'en';
}

class DirectoryFilters extends DirectoryLocale {
  @IsIn(['craftsmen', 'workshops'])
  group!: 'craftsmen' | 'workshops';

  @IsOptional()
  @Matches(/^[01]:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u)
  cursor?: string;

  @IsOptional()
  @IsString()
  @Length(1, 80)
  city?: string;
}

@Controller({ path: 'me/directory', version: '1' })
@UseGuards(JwtAuthGuard)
export class CertifiedDirectoryController {
  constructor(private readonly directory: CertifiedDirectoryService) {}

  @Get()
  list(@CurrentUser() user: AuthenticatedUser, @Query() query: DirectoryFilters) {
    return this.directory.list(user.id, query);
  }

  @Get('card')
  card(@CurrentUser() user: AuthenticatedUser) {
    return this.directory.card(user.id);
  }

  @Get(':handle')
  profile(
    @CurrentUser() user: AuthenticatedUser,
    @Param('handle', new ParseUUIDPipe({ version: '4' })) handle: string,
    @Query() query: DirectoryLocale,
  ) {
    return this.directory.profile(user.id, handle, query.locale ?? 'ar');
  }

  @Post('requests/:requestId/decline')
  @UseGuards(CsrfGuard)
  @HttpCode(204)
  decline(@CurrentUser() user: AuthenticatedUser, @Param('requestId') requestId: string) {
    return this.directory.decline(user.id, requestId);
  }
}

/** The service has already applied the marketplace allowlist. The guest
 * response additionally omits subscription metadata and review anchors. */
function publicListing(item: CertifiedProvider): PublicDirectoryListing {
  return {
    handle: item.handle,
    profile: item.profile,
    specialties: item.specialties,
    availability: item.availability,
    directBookingEnabled: item.directBookingEnabled,
  };
}

@Controller({ path: 'directory', version: '1' })
@Throttle({ default: { limit: 30, ttl: 60_000 } })
export class PublicDirectoryController {
  constructor(private readonly directory: CertifiedDirectoryService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  @Header('X-Robots-Tag', 'noindex, nofollow')
  async list(
    @Query() query: DirectoryFilters,
  ): Promise<CertifiedDirectoryPage<PublicDirectoryListing>> {
    const { items, nextCursor } = await this.directory.list(null, query);
    return { items: items.map(publicListing), nextCursor };
  }

  @Get(':handle')
  @Header('Cache-Control', 'private, no-store')
  @Header('X-Robots-Tag', 'noindex, nofollow')
  async profile(
    @Param('handle', new ParseUUIDPipe({ version: '4' })) handle: string,
    @Query() query: DirectoryLocale,
  ): Promise<CertifiedDirectoryProfile<PublicDirectoryListing>> {
    const detail = await this.directory.profile(null, handle, query.locale ?? 'ar');
    return { ...publicListing(detail), reviews: detail.reviews };
  }
}
