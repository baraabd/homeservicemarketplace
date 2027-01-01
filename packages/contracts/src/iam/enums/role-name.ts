import type { StaffRole } from '../../staff';
// Frontend-safe. Technical staff have an isolated incident-console scope.
export const RoleName = {
  Customer: 'customer',
  Provider: 'provider',
  Admin: 'admin',
  Technical: 'technical',
} as const;
export type RoleName = (typeof RoleName)[keyof typeof RoleName] | StaffRole;
