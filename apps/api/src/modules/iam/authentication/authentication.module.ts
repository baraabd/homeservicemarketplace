import { AuthChannelModule } from '../../../infrastructure/auth-channel/auth-channel.module';
import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';

import { AppConfigService } from '../../../config/app-config.service';
import { ConfigModule } from '../../../config/config.module';
import { AuditModule } from '../audit/audit.module';
import { AuthenticationController } from './controllers/authentication.controller';
import { LegalAcceptanceService } from '../legal/legal-acceptance.service';
import { LegalController } from '../legal/legal.controller';
import { AuthenticationService } from './services/authentication.service';
import { LoginAttemptService } from './services/login-attempt.service';
import { OtpService } from './services/otp.service';
import { PasswordService } from './services/password.service';
import { SessionService } from './services/session.service';
import { SessionValidationService } from './services/session-validation.service';
import { TokenService } from './services/token.service';
import { VerificationService } from './services/verification.service';
import { CsrfGuard } from './guards/csrf.guard';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { OptionalSessionAuthGuard } from './guards/optional-session-auth.guard';
import { ACCESS_TOKEN_ALGORITHM } from './helpers/session-policy';
import { JwtStrategy } from './strategies/jwt.strategy';
import { QueuedWriteSessionInterceptor } from './queued-write-session.interceptor';

@Module({
  imports: [
    PassportModule.register({ defaultStrategy: 'jwt', session: false }),
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [AppConfigService],
      useFactory: (config: AppConfigService) => ({
        secret: config.get('JWT_ACCESS_SECRET'),
        signOptions: {
          algorithm: ACCESS_TOKEN_ALGORITHM,
          issuer: config.get('JWT_ISSUER'),
          audience: config.get('JWT_AUDIENCE'),
        },
        verifyOptions: {
          algorithms: [ACCESS_TOKEN_ALGORITHM],
          issuer: config.get('JWT_ISSUER'),
          audience: config.get('JWT_AUDIENCE'),
        },
      }),
    }),
    AuditModule,
    AuthChannelModule,
  ],
  controllers: [AuthenticationController, LegalController],
  providers: [
    AuthenticationService,
    LegalAcceptanceService,
    PasswordService,
    TokenService,
    SessionService,
    VerificationService,
    OtpService,
    LoginAttemptService,
    SessionValidationService,
    { provide: APP_INTERCEPTOR, useClass: QueuedWriteSessionInterceptor },
    JwtStrategy,
    JwtAuthGuard,
    OptionalSessionAuthGuard,
    CsrfGuard,
  ],
  exports: [
    AuthenticationService,
    PasswordService,
    LoginAttemptService,
    TokenService,
    SessionService,
    SessionValidationService,
    JwtAuthGuard,
    CsrfGuard,
    PassportModule,
    JwtModule,
  ],
})
export class AuthenticationModule {}
