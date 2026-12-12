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
      code: 'NETWORK_ERROR',
      route: '/v1/media/presigned-url',
      operation: 'portfolio_upload',
      onboardingStep: 'PORTFOLIO',
    });
    expect(await validate(dto, { whitelist: true, forbidNonWhitelisted: true })).toEqual([]);
  });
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
