import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  CreateTechnicalAccountDto,
  ReportTechnicalIncidentDto,
  UpdateTechnicalAccountDto,
  UpdateTechnicalIncidentDto,
} from './technical-monitor.dto';

describe('technical monitor request boundaries', () => {
  it('refuses forged server source, private payloads, validation statuses and arbitrary contexts', async () => {
    const dto = plainToInstance(ReportTechnicalIncidentDto, {
      source: 'SERVER',
      application: 'admin@example.test',
      code: 'DATABASE_RAW_SECRET',
      route: '/v1/media/presigned-url',
      statusCode: 403,
      requestBody: { password: 'must-not-copy' },
      operation: 'arbitrary',
      actorUserId: 'victim',
      diagnosticCode: 'MEDIA_STORAGE_UNAVAILABLE',
    });
    const errors = await validate(dto, { whitelist: true, forbidNonWhitelisted: true });
    expect(new Set(errors.map((error) => error.property))).toEqual(
      new Set([
        'source',
        'application',
        'code',
        'statusCode',
        'requestBody',
        'operation',
        'actorUserId',
        'diagnosticCode',
      ]),
    );
  });
  it('accepts a bounded authenticated frontend failure contract', async () => {
    const dto = plainToInstance(ReportTechnicalIncidentDto, {
      source: 'FRONTEND',
      application: 'PROVIDER',
      code: 'NETWORK_ERROR',
      route: '/v1/media/presigned-url',
      operation: 'portfolio_upload',
      onboardingStep: 'PORTFOLIO',
    });
    expect(await validate(dto, { whitelist: true, forbidNonWhitelisted: true })).toEqual([]);
  });
  it.each([null, 'SEEKER, ADMIN', 'seeker', ['TECHNICAL'], { role: 'ADMIN' }])(
    'rejects malformed or ambiguous origin metadata: %j',
    async (application) => {
      const errors = await validate(
        plainToInstance(ReportTechnicalIncidentDto, {
          source: 'FRONTEND',
          application,
          code: 'NETWORK_ERROR',
          route: '/v1/me/request-intakes/:id',
        }),
        { whitelist: true, forbidNonWhitelisted: true },
      );
      expect(errors.map((error) => error.property)).toEqual(['application']);
    },
  );
  it.each([undefined, 'UNKNOWN', 'SEEKER', 'PROVIDER', 'ADMIN', 'TECHNICAL'])(
    'accepts bounded application metadata and legacy omissions: %s',
    async (application) => {
      expect(
        await validate(
          plainToInstance(ReportTechnicalIncidentDto, {
            source: 'FRONTEND',
            application,
            code: 'NETWORK_ERROR',
            route: '/v1/me/request-intakes/:id',
            operation: 'request_intake_save',
          }),
          { whitelist: true, forbidNonWhitelisted: true },
        ),
      ).toEqual([]);
    },
  );
  it('requires an optimistic version and refuses arbitrary resolution states', async () => {
    const errors = await validate(
      plainToInstance(UpdateTechnicalIncidentDto, { status: 'DONE', expectedVersion: -1 }),
    );
    expect(errors.map((error) => error.property).sort()).toEqual(['expectedVersion', 'status']);
  });
  it('provisioning normalizes email, requires a passphrase, and rejects public role escalation fields', async () => {
    const dto = plainToInstance(CreateTechnicalAccountDto, {
      email: ' TECH@EXAMPLE.TEST ',
      password: 'short',
      firstName: 'Technical',
      lastName: 'Staff',
      role: 'admin',
    });
    expect(dto.email).toBe('tech@example.test');
    const errors = await validate(dto, { whitelist: true, forbidNonWhitelisted: true });
    expect(errors.map((error) => error.property).sort()).toEqual(['password', 'role']);
  });
  it('refuses whitespace-only passwords on creation and reset', async () => {
    const password = ' '.repeat(12);
    const input = {
      email: 'tech@example.test',
      password,
      firstName: 'Technical',
      lastName: 'Staff',
    };
    for (const dto of [
      plainToInstance(CreateTechnicalAccountDto, input),
      plainToInstance(UpdateTechnicalAccountDto, { password }),
    ]) {
      expect((await validate(dto)).map((error) => error.property)).toEqual(['password']);
    }
  });

  it('rejects explicit null account mutations before they reach password hashing or persistence', async () => {
    const errors = await validate(
      plainToInstance(UpdateTechnicalAccountDto, { active: null, password: null }),
    );
    expect(errors.map((error) => error.property).sort()).toEqual(['active', 'password']);
    expect(await validate(plainToInstance(UpdateTechnicalAccountDto, { active: false }))).toEqual(
      [],
    );
    expect(
      await validate(
        plainToInstance(UpdateTechnicalIncidentDto, { expectedVersion: 1, assigneeId: null }),
      ),
    ).toEqual([]);
  });
});
