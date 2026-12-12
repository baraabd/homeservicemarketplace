import 'reflect-metadata';
import { RequestMethod } from '@nestjs/common';
import {
  GUARDS_METADATA,
  HEADERS_METADATA,
  METHOD_METADATA,
  VERSION_METADATA,
} from '@nestjs/common/constants';
import { JwtAuthGuard } from '../../iam/authentication/guards/jwt-auth.guard';
import { PermissionsGuard } from '../../iam/authorization/guards/permissions.guard';
import { RolesGuard } from '../../iam/authorization/guards/roles.guard';
import { PERMISSIONS_KEY } from '../../iam/authorization/decorators/permissions.decorator';
import { ROLES_KEY } from '../../iam/authorization/decorators/roles.decorator';
import { ReconciliationController } from './reconciliation.controller';

describe('R34 authenticated HTTP operator boundaries', () => {
  it('requires current administrator and named capability guards', () => {
    expect(Reflect.getMetadata(VERSION_METADATA, ReconciliationController)).toBe('1');
    expect(Reflect.getMetadata(ROLES_KEY, ReconciliationController)).toEqual(['admin']);
    expect(Reflect.getMetadata(GUARDS_METADATA, ReconciliationController)).toEqual([
      JwtAuthGuard,
      RolesGuard,
      PermissionsGuard,
    ]);
  });
  it.each([
    ['runs', RequestMethod.GET, 'money:review:read'],
    ['run', RequestMethod.GET, 'money:review:read'],
    ['exception', RequestMethod.GET, 'money:review:read'],
    ['request', RequestMethod.POST, 'money:reconciliation:run'],
    ['decision', RequestMethod.POST, 'money:reconciliation:review'],
    ['approve', RequestMethod.POST, 'money:reconciliation:approve'],
    ['submitProposal', RequestMethod.POST, 'money:reconciliation:review'],
    ['proposal', RequestMethod.GET, 'money:review:read'],
    ['proposals', RequestMethod.GET, 'money:review:read'],
    ['approveSubmitted', RequestMethod.POST, 'money:reconciliation:approve'],
  ])(
    '%s has an explicit independent grant and private no-store response',
    (name, method, capability) => {
      const handler = Object.getOwnPropertyDescriptor(
        ReconciliationController.prototype,
        name as string,
      )!.value;
      expect(Reflect.getMetadata(METHOD_METADATA, handler)).toBe(method);
      expect(Reflect.getMetadata(PERMISSIONS_KEY, handler)).toEqual([capability]);
      expect(Reflect.getMetadata(HEADERS_METADATA, handler)).toContainEqual({
        name: 'Cache-Control',
        value: 'private, no-store',
      });
    },
  );
});
