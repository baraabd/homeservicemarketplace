/** A single membership change. Admin grants use the access review endpoint. */
export interface AdminRoleChange {
  role:
    | 'customer'
    | 'provider'
    | 'admin'
    | 'technical'
    | 'dispute_reader'
    | 'dispute_reviewer'
    | 'dispute_appeals'
    | 'dispute_evidence';
  action: 'grant' | 'revoke';
}

export interface UpdateUserRoleRequest extends AdminRoleChange {
  /** Snapshot shown for confirmation. Never used as the source of authority. */
  expectedRoles: string[];
}
