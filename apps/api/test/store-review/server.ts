import 'reflect-metadata';
import { ValidationPipe, VersioningType } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { prisma } from '@homeservicemarketplace/database';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { RealtimeSocketAdapter } from '../../src/modules/realtime/realtime-socket.adapter';
import { AppConfigService } from '../../src/config/app-config.service';
import { buildRequestBodyParser } from '../../src/infrastructure/http/request-body';
import { privateApiCacheControl } from '../../src/infrastructure/http/cache-control';
import { MAIL_PORT } from '../../src/infrastructure/mail/mail.port';
import { OtpService } from '../../src/modules/iam/authentication/services/otp.service';
import {
  assertActive,
  assertDatabase,
  assertServerEnvironment,
  assertTarget,
  nativeOrigins,
} from './isolation';
import { DiscardReviewMail, ReviewLoginCodes } from './review-login';

export async function startReviewServer() {
  assertTarget(process.env);
  assertServerEnvironment(process.env);
  process.env.CORS_ORIGINS = nativeOrigins.join(',');
  await prisma.$transaction(async (tx) => {
    await assertDatabase(tx);
    await assertActive(tx);
  });
  const { AppModule } = await import('../../src/app.module');
  const module = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(OtpService)
    .useClass(ReviewLoginCodes)
    .overrideProvider(MAIL_PORT)
    .useClass(DiscardReviewMail)
    .compile();
  const app = module.createNestApplication<NestExpressApplication>({
    bodyParser: false,
    logger: false,
  });
  const config = app.get(AppConfigService);
  const sockets = new RealtimeSocketAdapter(app, config);
  try {
    if (config.get('REALTIME_SOCKET_IO')) {
      await sockets.connectToRedis();
      app.useWebSocketAdapter(sockets);
    }
    app.set('trust proxy', false);
    app.use(helmet(), privateApiCacheControl, cookieParser(), buildRequestBodyParser());
    app.enableCors({
      origin: [process.env.FRONTEND_URL!, ...nativeOrigins],
      credentials: true,
      exposedHeaders: ['X-Access-TTL-Seconds'],
    });
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    app.enableShutdownHooks();
    await app.listen(Number(process.env.PORT ?? 4000), '127.0.0.1');
    return app;
  } catch (error) {
    await sockets.close();
    await app.close();
    throw error;
  }
}
