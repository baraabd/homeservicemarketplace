import { randomUUID } from 'node:crypto';

// Keep unique work descriptions and chat probes independent of the contact filter.
// UUID digit runs can look like phone numbers. Map digits to letters outside a–f.
export function marketplaceTextMarker(): string {
  return randomUUID().replace(/\d/g, (digit) => 'ghijklmnop'.charAt(Number(digit)));
}
