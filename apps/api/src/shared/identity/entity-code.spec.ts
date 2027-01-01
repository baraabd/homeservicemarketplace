import { retryPublicCodeCollision } from '@homeservicemarketplace/database';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ENTITY_CODE_ALPHABET,
  ENTITY_CODE_ATTEMPTS,
  ENTITY_CODE_PREFIX,
  extractTwoDigitYear,
  generateEntityCode,
  isValidEntityCode,
  normalizeEntityCode,
  type EntityCodeKind,
} from '@homeservicemarketplace/contracts';

describe('public entity labels', () => {
  const kinds = Object.keys(ENTITY_CODE_PREFIX) as EntityCodeKind[];

  it('keeps the database registry, secure alphabet and bounds aligned', () => {
    const sql = readFileSync(
      join(
        __dirname,
        '../../../../../packages/database/prisma/migrations/20270101080000_public_codes/migration.sql',
      ),
      'utf8',
    );
    expect(new Set(ENTITY_CODE_ALPHABET).size).toBe(31);
    expect(ENTITY_CODE_ALPHABET).not.toMatch(/[01ILO]/);
    expect(new Set(Object.values(ENTITY_CODE_PREFIX)).size).toBe(kinds.length);
    expect(sql).toContain("alphabet CONSTANT text := '" + ENTITY_CODE_ALPHABET + "'");
    expect(sql).toContain('FOR attempt IN 1..' + ENTITY_CODE_ATTEMPTS + ' LOOP');
    const registry = Object.fromEntries(
      Array.from(sql.matchAll(/\('([A-Za-z_]+)', '([A-Z])'\)/gu), ([, table, prefix]) => [
        table === 'registration_leads'
          ? 'registrationLead'
          : table[0].toLowerCase() + table.slice(1),
        prefix,
      ]),
    );
    expect(registry).toEqual(ENTITY_CODE_PREFIX);
  });

  it.each(kinds)('issues the right prefix and initial UTC year for %s', (kind) => {
    const code = generateEntityCode(kind, new Date('2027-01-01T01:30:00+03:00'));
    expect(code.slice(0, 3)).toBe(ENTITY_CODE_PREFIX[kind] + '26');
    expect(code).toMatch(/^[A-Z][0-9]{2}[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$/u);
    expect(isValidEntityCode(code, kind)).toBe(true);
    expect(isValidEntityCode(code, kind === 'user' ? 'serviceRequest' : 'user')).toBe(false);
  });

  it('handles local year boundaries, including leading zeroes', () => {
    const when = new Date('2006-12-31T23:59:59Z');
    expect(extractTwoDigitYear(when)).toBe('06');
    expect(extractTwoDigitYear(when, 'Asia/Damascus')).toBe('07');
  });

  it('repairs accidental separators on input, never during strict validation', () => {
    const input = '  r-27 8k4M\t2p ';
    expect(isValidEntityCode(input)).toBe(false);
    expect(normalizeEntityCode(input)).toBe('R278K4M2P');
    expect(isValidEntityCode(normalizeEntityCode(input), 'serviceRequest')).toBe(true);
    expect(isValidEntityCode(normalizeEntityCode('R27_8K4M2P'))).toBe(false);
  });

  it.each([
    null,
    undefined,
    987654321,
    'u274M9K2X',
    'I272F6J3T',
    'T27-Q5H7D',
    'U274M9K2X\n',
    'U274M9K20',
    'U274M9K21',
    'U274M9K2I',
    'U274M9K2L',
    'U274M9K2O',
    'U2A4M9K2X',
  ])('does not accept an invalid label %p', (invalid) => {
    expect(isValidEntityCode(invalid)).toBe(false);
  });
});

describe('public code transaction boundary', () => {
  it.each([
    { code: '23505', constraint: 'User_publicCode_key' },
    { code: 'P2002', meta: { modelName: 'User', target: ['publicCode'] } },
  ])('restarts the transaction for a %s code collision only', async (failure) => {
    const run = jest.fn().mockRejectedValueOnce(failure).mockResolvedValue('ok');
    await expect(retryPublicCodeCollision(run, 'User')).resolves.toBe('ok');
    expect(run).toHaveBeenCalledTimes(2);
  });
  it.each([
    { code: '23505', constraint: 'User_email_key' },
    { code: 'P2002', meta: { target: ['email'] } },
    { code: 'P2002', meta: { modelName: 'ServiceRequest', target: ['publicCode'] } },
  ])('propagates unrelated unique conflicts', async (failure) => {
    const run = jest.fn().mockRejectedValue(failure);
    await expect(retryPublicCodeCollision(run, 'User')).rejects.toBe(failure);
    expect(run).toHaveBeenCalledTimes(1);
  });
  it('bounds contention retries', async () => {
    const failure = { code: '23505', constraint: 'User_publicCode_key' };
    const run = jest.fn().mockRejectedValue(failure);
    await expect(retryPublicCodeCollision(run, 'User')).rejects.toBe(failure);
    expect(run).toHaveBeenCalledTimes(3);
  });
});
