/** Current authority for the caller's own subscription/payment surfaces.
 * This describes existing grants; it never creates a grant or activates a rail.
 */
export interface MoneyAccessResponse {
  canReadSelf: boolean;
  canPurchaseSelf: boolean;
}
