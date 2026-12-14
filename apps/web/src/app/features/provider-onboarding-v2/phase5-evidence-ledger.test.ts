import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { PNG } from 'pngjs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  CANONICAL_VIEWPORT,
  MAX_DIFF_PIXEL_RATIO,
  SERVICE_SELECTION_REFERENCE_VERSION,
  PHONE_ENTRY_REFERENCE_FILE,
  PHONE_ENTRY_REFERENCE_VERSION,
  referenceFileForState,
  referenceVersionForState,
  SCREEN_STATES,
  TASK_SCREENS,
  ONBOARDING_REPAIR_REVISION,
  STATUS_RECOVERY_REVISION,
  ENROLLMENT_REVISION,
  REVISED_PRESENTATION_STATES,
  revisionIdForState,
  revisionChecks,
  axeIsClean,
  canonicalCellEvidence,
  canonicalCellPasses,
  countersFrom,
  creditFor,
  persistenceEvidence,
  routeEvidence,
  type TaskScreenFile,
  type Locale,
} from '../../../../e2e/phase5-evidence-ledger';
import { PHASE5_STATES } from '../../../../e2e/phase5-visual-states';

// Sprint 09B.29 Phase 5 — attacking the evidence ledger.
//
// docs/provider-experience-v2/PHASE5_VERIFICATION.md
//
// The ledger exists so that a counter cannot be advanced by editing a list. It
// only achieves that if the artifacts it reads cannot be forged as easily as
// the list was. Its first version could: it trusted a number written into
// JSON, accepted `{}` as a clean accessibility scan, and took a self-authored
// boolean as proof that a test ran without interception.
//
// So these are written as ATTACKS. Each one produces the cheapest possible
// fake that a tired engineer — or a future me — might write by hand, and
// asserts the ledger refuses it. Every test here failed against the first
// implementation; that is the point of having them.
//
// A PNG is a real PNG, a ratio is recomputed rather than read, an axe result
// carries its schema, and route and persistence evidence must agree with the
// run manifest they claim to belong to.

const STATE_BASICS = PHASE5_STATES.find((s) => s.id === 3)!;
const SCREEN: TaskScreenFile = 'BasicsTaskScreen.tsx';

/** A minimal but genuinely valid 1x1 PNG. */
const REAL_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

/**
 * A real, canonical-sized PNG filled with one colour.
 *
 * The 1x1 fixture above is enough to prove "this is not a PNG" refusals, but it
 * cannot reach the checks that matter most: those need two images of the right
 * size whose difference is a KNOWN quantity. Built with pngjs — the same
 * encoder the capture uses — so these are decodable by exactly the path the
 * verifier takes.
 */
function canonicalPng(fill: [number, number, number], differingPixels = 0): Buffer {
  const { width, height } = CANONICAL_VIEWPORT;
  const png = new PNG({ width, height });
  for (let i = 0; i < png.data.length; i += 4) {
    png.data[i] = fill[0];
    png.data[i + 1] = fill[1];
    png.data[i + 2] = fill[2];
    png.data[i + 3] = 255;
  }
  // Paint exactly `differingPixels` pixels in a colour far enough away that
  // pixelmatch counts every one of them.
  for (let n = 0; n < differingPixels; n += 1) {
    const i = n * 4;
    png.data[i] = 255 - fill[0];
    png.data[i + 1] = 255 - fill[1];
    png.data[i + 2] = 255 - fill[2];
  }
  return PNG.sync.write(png);
}

/** Total pixels in one canonical capture — the denominator of every ratio. */
const CANONICAL_PIXELS = CANONICAL_VIEWPORT.width * CANONICAL_VIEWPORT.height;

/** A complete, honest cell: two images differing by `differingPixels`. */
function writeHonestCell(
  dir: string,
  differingPixels: number,
  metricsOver: Record<string, unknown> = {},
): number {
  const expected = canonicalPng([255, 255, 255]);
  const actual = canonicalPng([255, 255, 255], differingPixels);
  writeFileSync(join(dir, 'expected.png'), expected);
  writeFileSync(join(dir, 'actual.png'), actual);

  // A diff image that genuinely marks the changed pixels, so the "marks
  // nothing" check is satisfied and the tests below isolate one variable each.
  const diff = new PNG({ width: CANONICAL_VIEWPORT.width, height: CANONICAL_VIEWPORT.height });
  for (let i = 0; i < diff.data.length; i += 4) {
    const changed = i < differingPixels * 4;
    diff.data[i] = changed ? 255 : 200;
    diff.data[i + 1] = changed ? 40 : 200;
    diff.data[i + 2] = changed ? 40 : 200;
    diff.data[i + 3] = 255;
  }
  writeFileSync(join(dir, 'diff.png'), PNG.sync.write(diff));

  const ratio = differingPixels / CANONICAL_PIXELS;
  writeFileSync(
    join(dir, 'metrics.json'),
    JSON.stringify({
      runId: 'run-honest',
      stateId: STATE_BASICS.id,
      locale: 'en',
      diffPixelRatio: ratio,
      referenceVersion: PHONE_ENTRY_REFERENCE_VERSION,
      ...metricsOver,
    }),
  );
  return ratio;
}

let root: string;

function cell(locale: 'en' | 'ar' = 'en'): string {
  const dir = join(root, STATE_BASICS.slug, locale, '390');
  mkdirSync(dir, { recursive: true });
  return dir;
}

function writePngTrio(dir: string, buffer: Buffer = REAL_PNG): void {
  writeFileSync(join(dir, 'expected.png'), buffer);
  writeFileSync(join(dir, 'actual.png'), buffer);
  writeFileSync(join(dir, 'diff.png'), buffer);
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'phase5-ledger-'));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('the ledger refuses forged VISUAL evidence', () => {
  it('rejects zero-byte PNGs even when all three files exist', () => {
    const dir = cell();
    writePngTrio(dir, Buffer.alloc(0));
    writeFileSync(join(dir, 'metrics.json'), JSON.stringify({ diffPixelRatio: 0 }));

    const evidence = canonicalCellEvidence(root, STATE_BASICS, 'en');
    expect(canonicalCellPasses(evidence)).toBe(false);
  });

  it('rejects a file that is named .png but is not one', () => {
    const dir = cell();
    writePngTrio(dir, Buffer.from('this is not a png, it is a sentence'));
    writeFileSync(join(dir, 'metrics.json'), JSON.stringify({ diffPixelRatio: 0 }));

    expect(canonicalCellPasses(canonicalCellEvidence(root, STATE_BASICS, 'en'))).toBe(false);
  });

  // Sprint 09B.29 Phase 5B — the ledger used to decide on the STORED ratio.
  //
  // The verifier had already decoded both images and recomputed the difference;
  // its findings went into `problems` and `canonicalCellPasses` read none of
  // them. These four are the attacks that exploited that, and each one passed
  // against the previous implementation.

  it('refuses a cell whose RECOMPUTED difference is over budget, whatever the file says', () => {
    const dir = cell();
    // Well past 0.005 of 329,160 pixels, with a metrics file that says so
    // honestly. The ledger must refuse it on the measurement — an honest
    // over-budget cell is still a failing cell.
    const overBudget = Math.ceil(CANONICAL_PIXELS * 0.02);
    writeHonestCell(dir, overBudget);

    const evidence = canonicalCellEvidence(root, STATE_BASICS, 'en');
    expect(evidence.recomputedRatio).toBeGreaterThan(0.005);
    expect(canonicalCellPasses(evidence)).toBe(false);
  });

  it('refuses a cell that UNDERSTATES its difference, which is the cheapest forgery', () => {
    const dir = cell();
    const overBudget = Math.ceil(CANONICAL_PIXELS * 0.02);
    // The images differ by 2%; the metrics file claims a comfortable pass.
    writeHonestCell(dir, overBudget, { diffPixelRatio: 0.0001 });

    const evidence = canonicalCellEvidence(root, STATE_BASICS, 'en');
    expect(evidence.diffPixelRatio).toBe(0.0001);
    expect(evidence.recomputedRatio).toBeGreaterThan(0.005);
    expect(evidence.problems.join(' ')).toMatch(/disagree/);
    expect(canonicalCellPasses(evidence)).toBe(false);
  });

  it('accepts a genuinely passing cell, so the gate is not simply refusing everything', () => {
    const dir = cell();
    // A gate that says no to everything proves nothing about the ones it lets
    // through. This is the control.
    const withinBudget = Math.floor(CANONICAL_PIXELS * 0.001);
    writeHonestCell(dir, withinBudget);

    const evidence = canonicalCellEvidence(root, STATE_BASICS, 'en');
    expect(evidence.problems).toEqual([]);
    expect(evidence.recomputedRatio).toBeLessThanOrEqual(0.005);
    expect(canonicalCellPasses(evidence)).toBe(true);
  });

  it('refuses a cell where the comparison could not be performed at all', () => {
    const dir = cell();
    writeHonestCell(dir, 0);
    // A 1x1 actual cannot be compared against a 390x844 expected. There is no
    // recomputed ratio, and an absence of evidence is not a pass — even though
    // the metrics file still reads 0.
    writeFileSync(join(dir, 'actual.png'), REAL_PNG);

    const evidence = canonicalCellEvidence(root, STATE_BASICS, 'en');
    expect(evidence.recomputedRatio).toBeNull();
    expect(evidence.diffPixelRatio).toBe(0);
    expect(canonicalCellPasses(evidence)).toBe(false);
  });

  it('rejects a NEGATIVE diffPixelRatio, which would pass a naive <= check', () => {
    const dir = cell();
    writePngTrio(dir);
    writeFileSync(join(dir, 'metrics.json'), JSON.stringify({ diffPixelRatio: -1 }));

    expect(canonicalCellPasses(canonicalCellEvidence(root, STATE_BASICS, 'en'))).toBe(false);
  });

  it('rejects a ratio that is not finite', () => {
    const dir = cell();
    writePngTrio(dir);
    writeFileSync(join(dir, 'metrics.json'), '{"diffPixelRatio": 1e999}');

    expect(canonicalCellPasses(canonicalCellEvidence(root, STATE_BASICS, 'en'))).toBe(false);
  });

  it('rejects a ratio above 1, which cannot describe a proportion of pixels', () => {
    const dir = cell();
    writePngTrio(dir);
    writeFileSync(join(dir, 'metrics.json'), JSON.stringify({ diffPixelRatio: 4 }));

    expect(canonicalCellPasses(canonicalCellEvidence(root, STATE_BASICS, 'en'))).toBe(false);
  });

  it('rejects a cell whose metrics claim a state or locale it is not filed under', () => {
    const dir = cell('en');
    writePngTrio(dir);
    writeFileSync(
      join(dir, 'metrics.json'),
      JSON.stringify({ diffPixelRatio: 0, stateId: 99, locale: 'ar' }),
    );

    expect(canonicalCellPasses(canonicalCellEvidence(root, STATE_BASICS, 'en'))).toBe(false);
  });
});

describe('the scoped user repair requires measured revised presentation evidence', () => {
  function revisedCell(
    stateId: number,
    differingPixels = Math.ceil(CANONICAL_PIXELS * 0.02),
    locale: Locale = 'en',
  ) {
    const state = PHASE5_STATES.find((candidate) => candidate.id === stateId)!;
    const dir = join(root, state.slug, locale, '390');
    mkdirSync(dir, { recursive: true });
    writeHonestCell(dir, differingPixels, {
      stateId,
      locale,
      acceptance: revisionIdForState(stateId),
    });
    const proof = {
      revision: revisionIdForState(stateId),
      stateId,
      locale,
      route: state.route,
      runId: 'run-honest',
      viewport: CANONICAL_VIEWPORT,
      lang: locale,
      dir: locale === 'ar' ? 'rtl' : 'ltr',
      documentWidth: 390,
      shell: { x: 0, y: 0, width: 390, height: 844 },
      main: { x: 0, y: 72, width: 390, height: 660 },
      footer: { x: 0, y: 732, width: 390, height: 112 },
      elements: revisionChecks(stateId, locale).map((check, index) => ({
        key: check.key,
        texts: check.texts ? [...check.texts] : Array(check.count).fill(''),
        rects: Array.from({ length: check.count }, () => ({
          x: 16,
          y: check.region === 'footer' ? 744 : stateId === 14 ? 100 + index * 90 : 120,
          width: Math.max(44, check.minWidth),
          height: Math.max(44, check.minHeight),
        })),
      })),
    };
    const write = () => writeFileSync(join(dir, 'revision.json'), JSON.stringify(proof));
    write();
    return {
      state,
      dir,
      proof,
      write,
      passes: () => canonicalCellPasses(canonicalCellEvidence(root, state, locale)),
    };
  }

  it('pins the September, status and December changes to their requested states only', () => {
    expect(REVISED_PRESENTATION_STATES).toEqual([5, 6, 7, 8, 9, 11, 12, 14]);
    expect(
      PHASE5_STATES.filter((state) => revisionChecks(state.id, 'en').length).map(
        (state) => state.id,
      ),
    ).toEqual([5, 6, 7, 8, 9, 11, 12, 14]);
    for (const id of [6, 7, 8, 9]) expect(revisionIdForState(id)).toBe(ONBOARDING_REPAIR_REVISION);
    expect(revisionIdForState(14)).toBe(STATUS_RECOVERY_REVISION);
    for (const id of [5, 11, 12]) expect(revisionIdForState(id)).toBe(ENROLLMENT_REVISION);
    const immutable = PHASE5_STATES.filter((state) => revisionIdForState(state.id) === null);
    expect(immutable.map((state) => state.id)).toEqual([0, 1, 2, 3, 4, 10, 13, 15, 16, 17]);
    expect(immutable).toHaveLength(10);
    expect(MAX_DIFF_PIXEL_RATIO).toBe(0.005);
    for (const id of [-1, 6.5, 18]) expect(revisionIdForState(id)).toBeNull();
  });

  it.each([5, 6, 7, 8, 9, 11, 12, 14])(
    'accepts honest revised state %i without claiming prototype parity',
    (id) => {
      const candidate = revisedCell(id);
      const evidence = canonicalCellEvidence(root, candidate.state, 'en');
      expect(evidence.recomputedRatio).toBeGreaterThan(0.005);
      expect(evidence.revisedPresentationAccepted).toBe(true);
      expect(evidence.problems).toEqual([]);
      expect(candidate.passes()).toBe(true);
    },
  );

  it.each([5, 6, 7, 8, 9, 11, 12, 14])(
    'requires revision evidence for state %i even with a zero pixel diff',
    (id) => {
      const candidate = revisedCell(id, 0);
      rmSync(join(candidate.dir, 'revision.json'));
      expect(candidate.passes()).toBe(false);
    },
  );

  it.each(['{}', 'null', '[]', '{'])(
    'rejects malformed or empty revision evidence: %s',
    (value) => {
      const candidate = revisedCell(6);
      writeFileSync(join(candidate.dir, 'revision.json'), value);
      expect(candidate.passes()).toBe(false);
    },
  );

  it.each([
    ['runId', 'stale-run'],
    ['stateId', 7],
    ['locale', 'ar'],
    ['route', '/wrong-route'],
    ['revision', 'arbitrary-exemption'],
    ['lang', 'ar'],
    ['dir', 'rtl'],
    ['documentWidth', 400],
    ['viewport', { width: 390, height: 845 }],
  ])('rejects incorrect revision %s', (field, value) => {
    const candidate = revisedCell(6);
    Object.assign(candidate.proof, { [field as string]: value });
    candidate.write();
    expect(candidate.passes()).toBe(false);
  });

  it.each([5, 6, 7, 8, 9, 11, 12, 14])(
    'rejects missing required observations for state %i',
    (id) => {
      const candidate = revisedCell(id);
      candidate.proof.elements.pop();
      candidate.write();
      expect(candidate.passes()).toBe(false);
    },
  );

  it('rejects an incomplete week and a plausible but wrong hour', () => {
    const candidate = revisedCell(7);
    candidate.proof.elements.find((element) => element.key === 'day-0')!.texts = [
      'Sunday 02:00–17:00',
    ];
    candidate.write();
    expect(candidate.passes()).toBe(false);
  });

  it('rejects the suggested title when the stored title should be shown', () => {
    const candidate = revisedCell(8);
    candidate.proof.elements[0]!.texts = ['Painter'];
    candidate.write();
    expect(candidate.passes()).toBe(false);
  });

  it('rejects a duplicate observation, a clipped control and a footer overlap', () => {
    const candidate = revisedCell(6);
    candidate.proof.elements.push(candidate.proof.elements[0]!);
    candidate.write();
    expect(candidate.passes()).toBe(false);
    candidate.proof.elements.pop();
    candidate.proof.elements[0]!.rects[0]!.x = -20;
    candidate.write();
    expect(candidate.passes()).toBe(false);
    candidate.proof.elements[0]!.rects[0]!.x = 16;
    candidate.proof.footer.y = 700;
    candidate.write();
    expect(candidate.passes()).toBe(false);
  });

  it('retains image integrity checks for revised cells', () => {
    const candidate = revisedCell(6);
    writeHonestCell(candidate.dir, Math.ceil(CANONICAL_PIXELS * 0.02), {
      stateId: 6,
      acceptance: ONBOARDING_REPAIR_REVISION,
      diffPixelRatio: 0,
    });
    expect(candidate.passes()).toBe(false);
    writeHonestCell(candidate.dir, Math.ceil(CANONICAL_PIXELS * 0.02), {
      stateId: 6,
      acceptance: ONBOARDING_REPAIR_REVISION,
    });
    writeFileSync(join(candidate.dir, 'diff.png'), canonicalPng([255, 255, 255]));
    expect(candidate.passes()).toBe(false);
    writeHonestCell(candidate.dir, Math.ceil(CANONICAL_PIXELS * 0.02), {
      stateId: 6,
      acceptance: ONBOARDING_REPAIR_REVISION,
    });
    writeFileSync(join(candidate.dir, 'actual.png'), REAL_PNG);
    expect(candidate.passes()).toBe(false);
  });

  it('cannot use a revision artifact to exempt an unrelated screen', () => {
    const candidate = revisedCell(3);
    expect(candidate.passes()).toBe(false);
  });

  it.each(['en', 'ar'] as const)(
    'pins exact status recovery labels and geometry in %s',
    (locale) => {
      const candidate = revisedCell(14, undefined, locale);
      expect(candidate.passes()).toBe(true);
      for (const check of revisionChecks(14, locale).filter(
        (item) => item.key !== 'status-review-title' && item.key !== 'status-review-guidance',
      )) {
        expect(check.minWidth).toBe(44);
        expect(check.minHeight).toBe(44);
      }
      candidate.proof.elements.find((item) => item.key === 'status-documents')!.texts = [
        'Preview action-required state',
      ];
      candidate.write();
      expect(candidate.passes()).toBe(false);
    },
  );

  it.each([
    ['revision', ONBOARDING_REPAIR_REVISION],
    ['revision', 'owner-approved'],
    ['runId', 'earlier-run'],
    ['stateId', 17],
    ['locale', 'ar'],
    ['route', '/provider/jobs'],
  ])('refuses status recovery with wrong or stale %s', (field, value) => {
    const candidate = revisedCell(14);
    Object.assign(candidate.proof, { [field]: value });
    candidate.write();
    expect(candidate.passes()).toBe(false);
  });

  it('refuses to apply the status revision to a September repair', () => {
    const candidate = revisedCell(6);
    candidate.proof.revision = STATUS_RECOVERY_REVISION;
    candidate.write();
    expect(candidate.passes()).toBe(false);
  });

  it.each(['{}', 'null', '[]', '{'])('refuses missing observations in status proof %s', (value) => {
    const candidate = revisedCell(14);
    writeFileSync(join(candidate.dir, 'revision.json'), value);
    expect(candidate.passes()).toBe(false);
  });

  it.each(['status-documents', 'status-application', 'status-refresh', 'status-withdraw'])(
    'refuses an undersized or offscreen %s control',
    (key) => {
      const candidate = revisedCell(14);
      const rect = candidate.proof.elements.find((item) => item.key === key)!.rects[0]!;
      rect.height = 43;
      candidate.write();
      expect(candidate.passes()).toBe(false);
      rect.height = 44;
      rect.y = -50;
      candidate.write();
      expect(candidate.passes()).toBe(false);
    },
  );

  it('refuses duplicate or overlapping status actions and displaced footer geometry', () => {
    const candidate = revisedCell(14);
    const button = candidate.proof.elements.find((item) => item.key === 'status-documents')!;
    candidate.proof.elements.push(button);
    candidate.write();
    expect(candidate.passes()).toBe(false);
    candidate.proof.elements.pop();
    const application = candidate.proof.elements.find((item) => item.key === 'status-application')!;
    const originalY = application.rects[0]!.y;
    application.rects[0]!.y = button.rects[0]!.y + 1;
    candidate.write();
    expect(candidate.passes()).toBe(false);
    application.rects[0]!.y = originalY;
    candidate.proof.footer.y -= 20;
    candidate.write();
    expect(candidate.passes()).toBe(false);
  });

  it('refuses forged status metrics, wrong acceptance identity and fake PNGs', () => {
    const candidate = revisedCell(14);
    for (const metrics of [
      { acceptance: STATUS_RECOVERY_REVISION, diffPixelRatio: 0 },
      { acceptance: ONBOARDING_REPAIR_REVISION },
      { acceptance: undefined },
    ]) {
      writeHonestCell(candidate.dir, Math.ceil(CANONICAL_PIXELS * 0.02), {
        stateId: 14,
        ...metrics,
      });
      expect(candidate.passes()).toBe(false);
    }
    writeHonestCell(candidate.dir, Math.ceil(CANONICAL_PIXELS * 0.02), {
      stateId: 14,
      acceptance: STATUS_RECOVERY_REVISION,
    });
    writeFileSync(join(candidate.dir, 'diff.png'), canonicalPng([255, 255, 255]));
    expect(candidate.passes()).toBe(false);
  });

  it('keeps state17 at the unchanged 0.005 threshold despite a forged status revision', () => {
    const candidate = revisedCell(17);
    candidate.proof.revision = STATUS_RECOVERY_REVISION;
    candidate.write();
    expect(revisionChecks(17, 'en')).toEqual([]);
    expect(revisionChecks(17, 'ar')).toEqual([]);
    expect(candidate.passes()).toBe(false);
    writeHonestCell(candidate.dir, Math.floor(CANONICAL_PIXELS * 0.005), { stateId: 17 });
    expect(candidate.passes()).toBe(true);
    writeHonestCell(candidate.dir, Math.ceil(CANONICAL_PIXELS * 0.005) + 1, { stateId: 17 });
    expect(candidate.passes()).toBe(false);
  });
});

describe('the ledger refuses forged ACCESSIBILITY evidence', () => {
  it('rejects an empty object, which has no violations only because it has nothing', () => {
    const dir = cell();
    writeFileSync(join(dir, 'axe.json'), JSON.stringify({}));

    expect(axeIsClean(root, STATE_BASICS, 'en')).toBe(false);
  });

  it('rejects a result whose violations key is not an array', () => {
    const dir = cell();
    writeFileSync(join(dir, 'axe.json'), JSON.stringify({ violations: 'none' }));

    expect(axeIsClean(root, STATE_BASICS, 'en')).toBe(false);
  });

  it('rejects a result with no recorded axe version or WCAG tags', () => {
    const dir = cell();
    writeFileSync(join(dir, 'axe.json'), JSON.stringify({ violations: [] }));

    expect(axeIsClean(root, STATE_BASICS, 'en')).toBe(false);
  });

  it('rejects a scan that disabled rules or excluded application regions', () => {
    const dir = cell();
    writeFileSync(
      join(dir, 'axe.json'),
      JSON.stringify({
        violations: [],
        testEngine: { name: 'axe-core', version: '4.10.0' },
        toolOptions: {
          runOnly: { values: ['wcag2a', 'wcag2aa'] },
          rules: { 'color-contrast': { enabled: false } },
        },
        url: 'http://localhost/provider/onboarding/BASICS_IDENTITY',
        stateId: 3,
        locale: 'en',
        viewport: { width: 390, height: 844 },
      }),
    );

    expect(axeIsClean(root, STATE_BASICS, 'en')).toBe(false);
  });

  it('accepts a complete, honest, clean scan', () => {
    const dir = cell();
    writeFileSync(
      join(dir, 'axe.json'),
      JSON.stringify({
        violations: [],
        incomplete: [],
        testEngine: { name: 'axe-core', version: '4.10.0' },
        toolOptions: {
          // Every tag the ledger now requires. `wcag21a` was added in Phase 5B
          // alongside the others: 2.2 is cumulative, so a scan that claims 2.2
          // AA while skipping the 2.1 single-A criteria has not run what it
          // says it ran.
          runOnly: {
            type: 'tag',
            values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
          },
        },
        url: 'http://localhost/provider/onboarding/BASICS_IDENTITY',
        stateId: 3,
        locale: 'en',
        viewport: { width: 390, height: 844 },
      }),
    );

    expect(axeIsClean(root, STATE_BASICS, 'en')).toBe(true);
  });
});

describe('the ledger refuses forged ROUTE evidence', () => {
  it('rejects a marker that says only that it had no interception', () => {
    const dir = join(root, 'route');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'BasicsTaskScreen.json'), JSON.stringify({ interceptionFree: true }));

    expect(routeEvidence(root, SCREEN).verified).toBe(false);
  });

  it('rejects a marker from a DIFFERENT commit than the run it claims', () => {
    const dir = join(root, 'route');
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, 'BasicsTaskScreen.json'),
      JSON.stringify({
        interceptionFree: true,
        gitSha: 'deadbeefdeadbeefdeadbeefdeadbeefdeadbeef',
        bundleHash: 'abc123',
        apiOrigin: 'http://127.0.0.1:4000',
        flagSource: 'build-env',
        flagValue: true,
        route: '/provider/onboarding/BASICS_IDENTITY',
        exitStatus: 0,
      }),
    );

    // The run manifest says a different SHA, so this marker is stale.
    expect(
      routeEvidence(root, SCREEN, {
        gitSha: 'feedfacefeedfacefeedfacefeedfacefeedface',
        bundleHash: 'abc123',
      }).verified,
    ).toBe(false);
  });

  it('rejects a marker from a different BUNDLE than the run it claims', () => {
    const dir = join(root, 'route');
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, 'BasicsTaskScreen.json'),
      JSON.stringify({
        interceptionFree: true,
        gitSha: 'feedfacefeedfacefeedfacefeedfacefeedface',
        bundleHash: 'STALE',
        apiOrigin: 'http://127.0.0.1:4000',
        flagSource: 'build-env',
        flagValue: true,
        route: '/provider/onboarding/BASICS_IDENTITY',
        exitStatus: 0,
      }),
    );

    expect(
      routeEvidence(root, SCREEN, {
        gitSha: 'feedfacefeedfacefeedfacefeedfacefeedface',
        bundleHash: 'FRESH',
      }).verified,
    ).toBe(false);
  });

  it('rejects a marker whose test did not exit successfully', () => {
    const dir = join(root, 'route');
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, 'BasicsTaskScreen.json'),
      JSON.stringify({
        interceptionFree: true,
        gitSha: 'feedfacefeedfacefeedfacefeedfacefeedface',
        bundleHash: 'FRESH',
        apiOrigin: 'http://127.0.0.1:4000',
        flagSource: 'build-env',
        flagValue: true,
        route: '/provider/onboarding/BASICS_IDENTITY',
        exitStatus: 1,
      }),
    );

    expect(
      routeEvidence(root, SCREEN, {
        gitSha: 'feedfacefeedfacefeedfacefeedfacefeedface',
        bundleHash: 'FRESH',
      }).verified,
    ).toBe(false);
  });

  it('rejects a marker that admits to a mocking mechanism', () => {
    const dir = join(root, 'route');
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, 'BasicsTaskScreen.json'),
      JSON.stringify({
        interceptionFree: true,
        mechanisms: ['page.route'],
        gitSha: 'feedfacefeedfacefeedfacefeedfacefeedface',
        bundleHash: 'FRESH',
        apiOrigin: 'http://127.0.0.1:4000',
        flagSource: 'build-env',
        flagValue: true,
        route: '/provider/onboarding/BASICS_IDENTITY',
        exitStatus: 0,
      }),
    );

    expect(
      routeEvidence(root, SCREEN, {
        gitSha: 'feedfacefeedfacefeedfacefeedfacefeedface',
        bundleHash: 'FRESH',
      }).verified,
    ).toBe(false);
  });
});

describe('the ledger refuses forged PERSISTENCE evidence', () => {
  const saved = {
    serviceAreaCity: 'Aleppo',
    serviceAreaCityId: 'geonames-170063',
    radiusKm: 25,
    availability: [{ dayOfWeek: 1 }, { dayOfWeek: 3 }],
  };

  function writeObservedMarker(overrides: Record<string, unknown> = {}) {
    const dir = join(root, 'persistence');
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, 'ServiceAreaTaskScreen.json'),
      JSON.stringify({
        before: { serviceAreaCity: null, serviceAreaCityId: null },
        after: saved,
        observedAfterReload: saved,
        observedAfterFreshSignIn: saved,
        databaseValues: saved,
        acknowledgedVersion: 8,
        databaseSystemId: 'pg-ephemeral-1',
        ...overrides,
      }),
    );
  }

  it('accepts equal independently observed values whose object keys were recorded in another order', () => {
    writeObservedMarker({
      observedAfterReload: {
        serviceAreaCityId: saved.serviceAreaCityId,
        availability: saved.availability,
        serviceAreaCity: saved.serviceAreaCity,
        radiusKm: saved.radiusKm,
      },
      observedAfterFreshSignIn: {
        radiusKm: saved.radiusKm,
        serviceAreaCityId: saved.serviceAreaCityId,
        serviceAreaCity: saved.serviceAreaCity,
        availability: saved.availability,
      },
    });
    expect(persistenceEvidence(root, 'ServiceAreaTaskScreen.tsx')).toMatchObject({
      verified: true,
      problems: [],
    });
  });

  for (const observation of ['observedAfterReload', 'observedAfterFreshSignIn', 'databaseValues']) {
    it.each([
      ['changed city', { ...saved, serviceAreaCity: 'Damascus' }],
      ['changed city identity', { ...saved, serviceAreaCityId: 'geonames-170654' }],
      [
        'missing field',
        {
          serviceAreaCity: saved.serviceAreaCity,
          radiusKm: saved.radiusKm,
          availability: saved.availability,
        },
      ],
      ['extra field', { ...saved, countryCode: 'SY' }],
      ['changed scalar type', { ...saved, radiusKm: '25' }],
      ['changed array order', { ...saved, availability: [...saved.availability].reverse() }],
    ])(`rejects ${observation} with %s`, (_reason, observed) => {
      writeObservedMarker({ [observation]: observed });
      expect(persistenceEvidence(root, 'ServiceAreaTaskScreen.tsx').verified).toBe(false);
    });
  }

  it('rejects a file of hand-written true booleans', () => {
    const dir = join(root, 'persistence');
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, 'BasicsTaskScreen.json'),
      JSON.stringify({
        hydratesFromServer: true,
        survivesHubNavigation: true,
        survivesHardReload: true,
        survivesFreshSignIn: true,
        realDatabaseAsserted: true,
      }),
    );

    // No observed values, no revision, no database identity: nothing here was
    // measured, it was typed.
    expect(persistenceEvidence(root, SCREEN).verified).toBe(false);
  });

  it('rejects persistence with no acknowledged server revision', () => {
    const dir = join(root, 'persistence');
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, 'BasicsTaskScreen.json'),
      JSON.stringify({
        before: { displayName: 'Old' },
        after: { displayName: 'New' },
        databaseSystemId: 'pg-ephemeral-1',
        observedAfterReload: { displayName: 'New' },
        observedAfterFreshSignIn: { displayName: 'New' },
      }),
    );

    expect(persistenceEvidence(root, SCREEN).verified).toBe(false);
  });

  it('rejects persistence whose reloaded value disagrees with what was saved', () => {
    const dir = join(root, 'persistence');
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, 'BasicsTaskScreen.json'),
      JSON.stringify({
        before: { displayName: 'Old' },
        after: { displayName: 'New' },
        acknowledgedVersion: 7,
        databaseSystemId: 'pg-ephemeral-1',
        observedAfterReload: { displayName: 'Old' },
        observedAfterFreshSignIn: { displayName: 'New' },
        databaseValues: { displayName: 'New' },
      }),
    );

    expect(persistenceEvidence(root, SCREEN).verified).toBe(false);
  });
});

describe('the ledger refuses MIXED or STALE runs', () => {
  it('rejects evidence whose artifacts come from two different runs', () => {
    const dir = cell();
    writePngTrio(dir);
    writeFileSync(
      join(dir, 'metrics.json'),
      JSON.stringify({ diffPixelRatio: 0, runId: 'run-A', stateId: 3, locale: 'en' }),
    );
    writeFileSync(
      join(dir, 'axe.json'),
      JSON.stringify({
        violations: [],
        runId: 'run-B',
        testEngine: { name: 'axe-core', version: '4.10.0' },
        toolOptions: { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa'] } },
        url: 'http://localhost/x',
        stateId: 3,
        locale: 'en',
        viewport: { width: 390, height: 844 },
      }),
    );

    const credit = creditFor(root, SCREEN, true, { runId: 'run-A' });
    expect(credit.presentationMigrated).toBe(false);
  });
});

describe('counter logic is per-screen and monotonic', () => {
  it('allows a legitimate presentation-only screen', () => {
    // presentation=1, route=0, persistence=0 is an honest intermediate state
    // and must not be treated as a failure.
    const credit = {
      screen: SCREEN,
      presentationMigrated: true,
      productionRouteIntegrated: false,
      realApiPersisted: false,
      missing: { presentation: [], route: ['live route'], persistence: ['database'] },
    };
    const counters = countersFrom([credit]);
    expect(counters.presentationMigrated).toBe(1);
    expect(counters.productionRouteIntegrated).toBe(0);
    expect(counters.realApiPersisted).toBe(0);
  });

  it('never credits persistence for a screen whose presentation is not credited', () => {
    // Persistence without presentation is incoherent: the data survived a
    // reload of a screen that has not been proved to render correctly.
    const dir = join(root, 'persistence');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'BasicsTaskScreen.json'), JSON.stringify({ everything: true }));

    const credit = creditFor(root, SCREEN, false, { runId: 'r' });
    expect(credit.realApiPersisted).toBe(false);
    expect(credit.productionRouteIntegrated).toBe(false);
  });

  it('finds real-API markers in their OWN namespace, not the visual one', () => {
    // Gap G-15, pinned. Presentation evidence is filed under PROVISIONAL_UI by
    // the stubbed visual gate; route and persistence markers are filed under
    // FINAL_REAL_API by the un-stubbed real-API job. `creditFor` used to take
    // ONE root and look for all three there, so the report — which passes the
    // provisional root — searched `PROVISIONAL_UI/route` and found nothing,
    // forever, no matter how much real evidence existed.
    //
    // The counters read 0/6 for exactly as long as that argument was missing,
    // and a counter pinned by path arithmetic is indistinguishable from an
    // honest zero. This test is the difference: markers exist ONLY under the
    // separate root, so it fails if the two are ever conflated again.
    const realApiRoot = join(root, '..', 'FINAL_REAL_API_FIXTURE');
    mkdirSync(join(realApiRoot, 'route'), { recursive: true });
    writeFileSync(
      join(realApiRoot, 'route', 'BasicsTaskScreen.json'),
      JSON.stringify({ marker: 'present' }),
    );

    // Deliberately NOT asserting credit: the marker is a stub and the ledger is
    // right to refuse it. What is asserted is that the ledger LOOKED — a
    // refusal naming the marker's contents proves the file was read, and
    // "route marker missing" proves it was not.
    const credit = creditFor(root, SCREEN, true, {}, realApiRoot);
    expect(credit.missing.route).not.toContain('route marker missing');
    expect(credit.missing.route.length).toBeGreaterThan(0);
  });

  it('still reports a missing marker as missing under the separate root', () => {
    // The other direction, so the test above cannot pass by the ledger having
    // stopped checking.
    const emptyRoot = join(root, '..', 'FINAL_REAL_API_EMPTY');
    mkdirSync(emptyRoot, { recursive: true });
    const credit = creditFor(root, SCREEN, true, {}, emptyRoot);
    expect(credit.missing.route).toContain('route marker missing');
  });

  it('reports what is missing in three independent groups', () => {
    const credit = creditFor(root, SCREEN, false, { runId: 'r' });
    expect(Array.isArray(credit.missing.presentation)).toBe(true);
    expect(Array.isArray(credit.missing.route)).toBe(true);
    expect(Array.isArray(credit.missing.persistence)).toBe(true);
  });
});

describe('state ownership is exhaustive and cannot silently shrink', () => {
  it('owns exactly the task states, with none missing and none duplicated', () => {
    const owned = Object.values(SCREEN_STATES)
      .flat()
      .sort((a, b) => a - b);
    // The six task controllers own exactly these approved states. Deleting one
    // from SCREEN_STATES must fail here rather than quietly reduce the work.
    expect(owned).toEqual([3, 4, 5, 6, 7, 8, 9, 11, 12, 13]);
    expect(new Set(owned).size).toBe(owned.length);
  });

  it('accounts for every one of the eighteen states, task or not', () => {
    const taskOwned = new Set(Object.values(SCREEN_STATES).flat());
    const nonTask = PHASE5_STATES.filter((s) => !taskOwned.has(s.id)).map((s) => s.id);
    // Activation, synchronisation, both Hubs, status, returned, expired and the
    // active handoff are owned elsewhere — but they are OWNED, not forgotten.
    expect(nonTask).toEqual([0, 1, 2, 10, 14, 15, 16, 17]);
    expect(taskOwned.size + nonTask.length).toBe(18);
  });

  it('maps every task screen to at least one state', () => {
    for (const screen of TASK_SCREENS) {
      expect(SCREEN_STATES[screen].length, screen).toBeGreaterThan(0);
    }
  });
});

describe('the requested service-toggle reference retains the pixel gate', () => {
  const state = PHASE5_STATES.find((entry) => entry.id === 4)!;
  const serviceCell = (referenceVersion: string | undefined, pixels = 20) => {
    const dir = join(root, state.slug, 'en', '390');
    mkdirSync(dir, { recursive: true });
    writeHonestCell(dir, pixels, { stateId: 4, referenceVersion });
    return canonicalCellEvidence(root, state, 'en');
  };

  it('accepts independently verified pixels for the named service reference', () => {
    const evidence = serviceCell(SERVICE_SELECTION_REFERENCE_VERSION);
    expect(canonicalCellPasses(evidence)).toBe(true);
    expect(evidence.revisedPresentationAccepted).toBe(false);
    expect(revisionIdForState(4)).toBeNull();
    expect(revisionChecks(4, 'en')).toEqual([]);
  });

  it.each([undefined, 'HISTORICAL_PROTOTYPE_09B29', STATUS_RECOVERY_REVISION])(
    'refuses a stale or unrelated design identity %s despite matching pixels',
    (referenceVersion) => {
      const evidence = serviceCell(referenceVersion);
      expect(canonicalCellPasses(evidence)).toBe(false);
      expect(evidence.problems).toContain(
        'metrics do not identify the requested service-toggle reference',
      );
    },
  );

  it('refuses real differences above the unchanged 0.005 budget', () => {
    const evidence = serviceCell(
      SERVICE_SELECTION_REFERENCE_VERSION,
      Math.floor(CANONICAL_PIXELS * 0.005) + 1,
    );
    expect(evidence.recomputedRatio).toBeGreaterThan(0.005);
    expect(canonicalCellPasses(evidence)).toBe(false);
  });
});

describe('the requested phone-entry reference retains the pixel gate', () => {
  const phoneCell = (referenceVersion: string | undefined, pixels = 20) => {
    const dir = cell();
    mkdirSync(dir, { recursive: true });
    writeHonestCell(dir, pixels, { referenceVersion });
    return canonicalCellEvidence(root, STATE_BASICS, 'en');
  };

  it('accepts verified pixels only for the independent state-3 reference', () => {
    expect(
      PHASE5_STATES.filter(
        (state) => referenceFileForState(state.id) === PHONE_ENTRY_REFERENCE_FILE,
      ).map((state) => state.id),
    ).toEqual([3]);
    expect(referenceVersionForState(3)).toBe(PHONE_ENTRY_REFERENCE_VERSION);
    expect(referenceVersionForState(4)).toBe(SERVICE_SELECTION_REFERENCE_VERSION);
    expect(referenceVersionForState(2)).toBe('HISTORICAL_PROTOTYPE_09B29');
    const evidence = phoneCell(PHONE_ENTRY_REFERENCE_VERSION);
    expect(canonicalCellPasses(evidence)).toBe(true);
    expect(evidence.revisedPresentationAccepted).toBe(false);
    expect(revisionIdForState(3)).toBeNull();
    expect(revisionChecks(3, 'en')).toEqual([]);
  });

  it.each([
    undefined,
    'PHONE_ENTRY_2026_12',
    'HISTORICAL_PROTOTYPE_09B29',
    SERVICE_SELECTION_REFERENCE_VERSION,
  ])(
    'refuses a stale or unrelated phone design identity %s despite matching pixels',
    (referenceVersion) => {
      const evidence = phoneCell(referenceVersion);
      expect(canonicalCellPasses(evidence)).toBe(false);
      expect(evidence.problems).toContain(
        'metrics do not identify the requested phone-entry reference',
      );
    },
  );

  it('refuses real phone differences above the unchanged 0.005 budget', () => {
    const evidence = phoneCell(
      PHONE_ENTRY_REFERENCE_VERSION,
      Math.floor(CANONICAL_PIXELS * 0.005) + 1,
    );
    expect(evidence.recomputedRatio).toBeGreaterThan(0.005);
    expect(canonicalCellPasses(evidence)).toBe(false);
  });
});
