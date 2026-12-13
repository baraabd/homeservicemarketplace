/** A single membership change. Admin grants use the access review endpoint. */
export interface AdminRoleChange {
  role: 'customer' | 'provider' | 'admin' | 'technical';
  action: 'grant' | 'revoke';
}

export interface UpdateUserRoleRequest extends AdminRoleChange {
  /** Snapshot shown for confirmation. Never used as the source of authority. */
  expectedRoles: string[];
}
