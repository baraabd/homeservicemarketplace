import {
  Body,
  Controller,
  Get,
  Header,
  Param,
  Post,
  Put,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { PublicationThrottle } from '../../infrastructure/throttle/publication-throttle';
import type { Response } from 'express';
import { CurrentUser } from '../iam/authentication/decorators/current-user.decorator';
import { CsrfGuard } from '../iam/authentication/guards/csrf.guard';
import { JwtAuthGuard } from '../iam/authentication/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../iam/authentication/types/authenticated-user';
import { Roles } from '../iam/authorization/decorators/roles.decorator';
import { CurrentAdminGuard } from '../iam/authorization/guards/current-admin.guard';
import { PrimaryAdminGuard } from '../iam/authorization/guards/primary-admin.guard';
import { RolesGuard } from '../iam/authorization/guards/roles.guard';
import { archiveDocument } from './editorial.archive';
import { guideDocument, guidePolicy, guideSitemap } from './editorial.documents';
import { EditorialService } from './editorial.service';

@UseGuards(JwtAuthGuard, RolesGuard, CurrentAdminGuard, CsrfGuard)
@Roles('admin')
@Throttle({ default: { limit: 40, ttl: 60_000 } })
@Controller({ path: 'admin/editorial/articles', version: '1' })
export class EditorialAdminController {
  constructor(private readonly service: EditorialService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  articles(@Query() query: Record<string, unknown>) {
    return this.service.articles(query.page, query);
  }

  @Get(':slug')
  @Header('Cache-Control', 'private, no-store')
  article(@Param('slug') slug: string) {
    return this.service.article(slug);
  }

  @Put(':slug')
  save(@CurrentUser() user: AuthenticatedUser, @Param('slug') slug: string, @Body() body: unknown) {
    return this.service.save(user.id, slug, body);
  }

  @Post(':slug/submit')
  submit(
    @CurrentUser() user: AuthenticatedUser,
    @Param('slug') slug: string,
    @Body() body: unknown,
  ) {
    return this.service.submit(user.id, slug, body);
  }

  @Post(':slug/review')
  @UseGuards(PrimaryAdminGuard)
  review(
    @CurrentUser() user: AuthenticatedUser,
    @Param('slug') slug: string,
    @Body() body: unknown,
  ) {
    return this.service.review(user.id, slug, body);
  }
}

@Controller({ path: 'editorial', version: '1' })
export class PublishedGuideController {
  constructor(private readonly service: EditorialService) {}

  @Get('guides')
  @Header('Cache-Control', 'no-store')
  @Header('X-Robots-Tag', 'noindex, nofollow')
  guides(@Query() query: Record<string, unknown>) {
    return this.service.guides(query.page, query);
  }

  @Get('guides/:slug')
  @PublicationThrottle()
  @Header('Cache-Control', 'no-store')
  @Header('Content-Security-Policy', guidePolicy)
  async document(@Param('slug') slug: string, @Res() response: Response) {
    const guide = await this.service.guide(slug);
    response.type('text/html').send(guideDocument(guide));
  }

  @Get(['archive', 'archive/:page'])
  @PublicationThrottle()
  @Header('Cache-Control', 'no-store')
  @Header('Content-Security-Policy', guidePolicy)
  async archive(@Param('page') page: string | undefined, @Res() response: Response) {
    response.type('text/html').send(archiveDocument(await this.service.archive(page)));
  }

  @Get('sitemap')
  @Header('Cache-Control', 'no-store')
  async sitemap(@Res() response: Response) {
    const rows = await this.service.sitemap();
    response.type('application/xml').send(guideSitemap(rows));
  }
}
