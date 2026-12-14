import {
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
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
