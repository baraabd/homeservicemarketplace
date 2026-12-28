export interface DeleteAccountRequest {
  /** A mismatch aborts a stale confirmation after a cross-tab account switch. */
  expectedUserId: string;
  confirmation: 'DELETE' | 'حذف';
}
