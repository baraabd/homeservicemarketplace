import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { AuthenticationModule } from '../iam/authentication/authentication.module';
import { TrackingController, SmartLinkController } from './tracking.controller';
import { TrackingWorker } from './tracking.worker';
import { TrackingErrorInterceptor } from './tracking.errors';

@Module({
  imports: [AuthenticationModule],
  controllers: [TrackingController, SmartLinkController],
  providers: [TrackingWorker, { provide: APP_INTERCEPTOR, useClass: TrackingErrorInterceptor }],
})
export class TrackingModule {}
