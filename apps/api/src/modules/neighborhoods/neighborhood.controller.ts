import { Controller, Get, Param, Res } from '@nestjs/common';
import type { Response } from 'express';
import { PublicationThrottle } from '../../infrastructure/throttle/publication-throttle';
import { neighborhoodCsp } from './neighborhood.document';
import { NeighborhoodPublicationService } from './neighborhood-publication.service';

type Route = { city: string; slug?: string; service?: string };

function prepare(response: Response) {
  response.set({
    'Cache-Control': 'no-store',
    'X-Robots-Tag': 'noindex, nofollow',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': neighborhoodCsp,
  });
}

function unavailable(response: Response) {
  response.set('Retry-After', '120').status(503).end();
}

// The anonymous proxy is the sole canonical origin. Direct API documents keep
// X-Robots-Tag: noindex. Only the public web proxy removes that transport tag.
@Controller({ path: 'neighborhood-pages', version: '1' })
export class NeighborhoodDocumentsController {
  constructor(private readonly service: NeighborhoodPublicationService) {}

  @Get('sitemap')
  @PublicationThrottle()
  async sitemap(@Res() response: Response) {
    prepare(response);
    try {
      response.type('application/xml').send(await this.service.sitemap());
    } catch {
      unavailable(response);
    }
  }

  @Get(['cities/:city', 'cities/:city/:slug', 'cities/:city/:slug/:service'])
  @PublicationThrottle()
  async document(@Param() route: Route, @Res() response: Response) {
    prepare(response);
    try {
      const result = await this.service.document(route);
      if (result.status === 200) {
        response
          .set('X-Bamrak-Robots', result.isIndexable ? 'index, follow' : 'noindex, follow')
          .type('text/html')
          .send(result.html);
      } else if (result.status === 301) {
        response.status(301).set('Location', result.location).end();
      } else {
        response.status(result.status).end();
      }
    } catch {
      unavailable(response);
    }
  }
}

@Controller({ path: 'neighborhoods', version: '1' })
export class NeighborhoodContextController {
  constructor(private readonly service: NeighborhoodPublicationService) {}

  @Get([':city', ':city/:slug', ':city/:slug/:service'])
  @PublicationThrottle()
  async context(@Param() route: Route, @Res() response: Response) {
    prepare(response);
    try {
      const { status, body } = await this.service.context(route);
      if (body) response.json(body);
      else response.status(status).end();
    } catch {
      unavailable(response);
    }
  }
}
