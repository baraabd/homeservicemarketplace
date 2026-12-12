import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import {
  referenceFileForState,
  PHONE_ENTRY_REFERENCE_FILE,
  SERVICE_SELECTION_REFERENCE_FILE,
} from '../../../../e2e/phase5-evidence-ledger';
import { PHASE5_STATES } from '../../../../e2e/phase5-visual-states';

describe('the service design revision is isolated from the historical reference', () => {
  it('selects the new independent reference only for state 4', () => {
    const revised = PHASE5_STATES.filter(
      (state) => referenceFileForState(state.id) === SERVICE_SELECTION_REFERENCE_FILE,
    );
    expect(revised.map((state) => state.id)).toEqual([4]);
    expect(referenceFileForState(3)).toBe(PHONE_ENTRY_REFERENCE_FILE);
    for (const state of PHASE5_STATES.filter((entry) => entry.id !== 3 && entry.id !== 4)) {
      expect(referenceFileForState(state.id)).toBe('provider-onboarding-prototype.html');
    }
  });

  it('preserves the historical prototype content and all unrelated screens', () => {
    const source = readFileSync(
      join(
        dirname(fileURLToPath(import.meta.url)),
        '../../../../../../docs/provider-experience-v2/reference/provider-onboarding-prototype.html',
      ),
      'utf8',
    ).replace(/\r\n/g, '\n');
    // Canonical LF content also works on a Windows checkout using autocrlf.
    expect(createHash('sha256').update(source).digest('hex')).toBe(
      'c5ceb93a1283da2e29904b50d4c8d11745d2ac2e866b9dca6b559235260725b9',
    );
  });
});
