import type {
  IntakeAnswers,
  IntakeSpecialty,
  IntakeWorkType,
} from '@homeservicemarketplace/contracts';

import { choiceValues, type IntakeQuestionRule } from './intake-template-helpers';

export const INTAKE_DANGER_VALUES = new Set([
  'smoke_or_fire',
  'electric_shock',
  'gas_smell',
  'water_near_power',
  'unstable_structure',
  'person_trapped',
]);

const dangerPatterns: readonly [string, RegExp, boolean?][] = [
  ['smoke_or_fire', /\b(?:smoke|smoking|fire|flames?)\b|دخان|حريق|لهب/gu],
  ['electric_shock', /\b(?:sparks?|electric(?:al)? shock)\b|شرر|صعق/gu],
  [
    'gas_smell',
    /\b(?:gas (?:leak|smell)|(?:smell|odor) of gas)\b|(?:رائحه|رائحة|ريحه|ريحة)\s+(?:ال)?غاز|تسرب\s+(?:ال)?غاز/gu,
  ],
  [
    'water_near_power',
    /\bwater\s+(?:near|on|around)\s+(?:the\s+)?(?:electric(?:ity|al)?|socket|outlet|wiring)|ماء\s+(?:قرب|بجانب|على)\s+(?:ال)?(?:كهرباء|اسلاك|مقبس)/gu,
  ],
  [
    'unstable_structure',
    /\b(?:about to (?:fall|collapse)|collapsing|falling (?:wall|ceiling|shelf|glass))\b|(?:جزء|سقف|جدار|رف|زجاج)\s+(?:معرض للسقوط|ينهار|يسقط)/gu,
  ],
  [
    'person_trapped',
    /\b(?:someone|person|people|child)\s+(?:is\s+|are\s+)?(?:currently\s+)?trapped\b|(?:شخص|طفل|اشخاص)\s+(?:عالق|محاصر)/gu,
  ],
  [
    'smoke_or_fire',
    /\b(?:burning smell|smell of burning|overheating|hot (?:socket|outlet))\b|(?:رائحة|ريحة)\s+(?:حرق|احتراق)|سخونة\s+شديدة/gu,
    true,
  ],
  ['electric_shock', /\bexposed wires?\b|(?:اسلاك|سلك)\s+(?:مكشوفة|مكشوف)/gu, true],
];

function normalizedObservation(value: string): string {
  return value
    .normalize('NFKC')
    .replace(/[\u064B-\u065F\u0670]/gu, '')
    .replace(/[أإآ]/gu, 'ا')
    .toLowerCase();
}

/** Observations only: an uncertain or hypothetical mention prompts clarification, never a diagnosis. */
export function intakeDangerSignals(description: string): {
  reported: Set<string>;
  uncertain: Set<string>;
} {
  const normalized = normalizedObservation(description);
  const reported = new Set<string>();
  const uncertain = new Set<string>();
  for (const [value, pattern, potential] of dangerPatterns) {
    for (const match of normalized.matchAll(pattern)) {
      const before =
        normalized
          .slice(0, match.index)
          .split(/[.!?;\n]|\b(?:but|however)\b|ولكن|لكن|بل/u)
          .at(-1) ?? '';
      const after = normalized.slice(match.index + match[0].length);
      const equipmentName =
        (/^(?:smoke|fire)$/u.test(match[0]) &&
          /^[\s-]+(?:alarms?|detectors?|sensors?|extinguishers?|sprinklers?|doors?)\b/u.test(
            after,
          )) ||
        (/^(?:دخان|حريق)$/u.test(match[0]) &&
          /(?:حساس|كاشف|انذار|طفاية|طفايات)\s+(?:ال)?$/u.test(before));
      if (equipmentName) continue;
      // Remove only earlier danger words when checking a coordinated denial:
      // "no smoke or sparks" is a denial, "no power and sparks" is not.
      const denialPrefix = dangerPatterns.reduce(
        (prefix, [, words]) => prefix.replace(words, ''),
        before,
      );
      const negated =
        /(?:لا(?:\s+(?:يوجد|توجد|يصدر|تصدر|يظهر|تظهر))?(?:\s+اي)?|لم\s+(?:الاحظ|اشاهد|ار|اجد|اشم)(?:\s+اي)?|بدون|دون|ليس\s+هناك|ما\s*في|no(?:\s+visible)?(?:\s+(?:signs?|evidence)\s+of)?|without|not(?:\s+(?:noticed|seen|observed|smelled|detected|emit|produce)(?:\s+any)?)?)(?:\s*(?:and|or|nor|او|ولا|و|،|,))*\s*$/u.test(
          denialPrefix,
        ) ||
        /^\s+(?:is not|isn't|was not|wasn't)\s+(?:present|visible|observed|reported)\b|^\s+(?:غير موجود|غير ظاهر|لم يلاحظ)/u.test(
          after,
        );
      if (negated) continue;
      // Cleanup of old residue is not a report of an emergency happening now.
      // Qualifiers are adjacent to this occurrence, so another current danger
      // in the same description still retains its independent safety hold.
      const historical =
        /\b(?:old|historical|previous|past)\s*$/u.test(before) ||
        /(?:اثار|بقع|بقايا)\s+(?:ال)?$/u.test(before) ||
        /^\s+(?:stains?|damage|residue|marks?|(?:from\s+)?(?:last\s+(?:year|month|week)|yesterday))\b/u.test(
          after,
        ) ||
        /^\s+(?:قديم|سابق)/u.test(after);
      const unconfirmed =
        potential ||
        historical ||
        /\b(?:maybe|perhaps|possible|might|could|if|unsure|not sure)\b|ربما|قد يكون|لا اعرف|لا اعلم|لست متاكد|غير متاكد|(?:^|\s)(?:هل|اذا)(?:\s|$)|في حال/u.test(
          before,
        ) ||
        /^\s*[?؟]/u.test(after);
      (unconfirmed ? uncertain : reported).add(value);
    }
  }
  return { reported, uncertain };
}

export function descriptionReportsDanger(description: string): boolean {
  return intakeDangerSignals(description).reported.size > 0;
}

/** Category alone is never evidence of danger. Only relevant observations open this question. */
export function contextualHazardQuestion(
  rule: IntakeQuestionRule,
  specialty: IntakeSpecialty,
  workType: IntakeWorkType,
  description: string,
  answers: IntakeAnswers,
  reportedHazards: unknown,
): IntakeQuestionRule | null {
  const signals = intakeDangerSignals(description);
  const relevant = new Set([...signals.reported, ...signals.uncertain]);
  for (const value of Array.isArray(reportedHazards) ? reportedHazards : [reportedHazards]) {
    if (typeof value === 'string' && INTAKE_DANGER_VALUES.has(value)) relevant.add(value);
  }
  const symptoms = new Set(choiceValues(answers.symptom));
  const assets = choiceValues(answers.asset);
  const types = choiceValues(answers.assetType);
  if (['repair', 'maintenance', 'inspect'].includes(workType)) {
    if (
      specialty === 'electrical' &&
      ['breaker_trips', 'loose', 'broken_fixture'].some((symptom) => symptoms.has(symptom))
    ) {
      relevant.add('electric_shock');
      relevant.add('smoke_or_fire');
    }
    if (
      ['ac-repair', 'appliance-repair', 'heaters', 'electronics-medical', 'solar-energy'].includes(
        specialty,
      ) &&
      ['leak', 'water_leak'].some((symptom) => symptoms.has(symptom))
    )
      relevant.add('water_near_power');
    if (
      specialty === 'plumbing' &&
      assets.some((asset) => ['water_heater', 'pump'].includes(asset)) &&
      ['leak', 'water_leak'].some((symptom) => symptoms.has(symptom))
    )
      relevant.add('water_near_power');
    if (
      ['heaters', 'appliance-repair', 'plumbing'].includes(specialty) &&
      types.some((type) => ['gas', 'gas_oven', 'mixed_oven'].includes(type)) &&
      ['not_heating', 'not_starting', 'stops', 'no_hot_water'].some((symptom) =>
        symptoms.has(symptom),
      )
    )
      relevant.add('gas_smell');
    if (
      specialty === 'elevators' &&
      ['stopped', 'door_issue', 'leveling'].some((symptom) => symptoms.has(symptom))
    )
      relevant.add('person_trapped');
    if (
      (specialty === 'masonry' && symptoms.has('loose_surface')) ||
      (specialty === 'heaters' && assets.includes('flue') && symptoms.has('loose'))
    )
      relevant.add('unstable_structure');
  }
  if (!relevant.size) return null;
  return {
    ...rule,
    // Unknown asks for professional confirmation; it never declares an emergency.
    options: rule.options?.filter(
      (option) => ['none', 'unknown'].includes(option.value) || relevant.has(option.value),
    ),
  };
}
