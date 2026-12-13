/** Only catalogue data belongs to the evaluator. No names, documents or user-entered profile text. */
export interface SpecialtyTrade {
  slug: string;
  labelEn: string;
  labelAr: string;
  parentId: string | null;
}

export interface SpecialtyAssessment {
  related: boolean;
  safe: boolean;
  confidence: number;
  rationale: string;
}

export interface SpecialtyEvidence {
  approved: SpecialtyTrade[];
  requested: SpecialtyTrade;
}

/** Check the membership that would remain after approval. Replacements
 * hold the same slot and cannot remove a category the provider has lost. */
export function canFitSpecialty(
  approved: readonly string[],
  requested: string,
  replaces: string | null,
  maximum: number | null,
): boolean {
  const held = new Set(approved);
  if (replaces !== null && !held.delete(replaces)) return false;
  held.add(requested);
  return maximum === null || held.size <= maximum;
}

export function sameTradeFamily(evidence: SpecialtyEvidence): boolean {
  // Flat catalogues have no parent tags. These still require an explicit
  // complementary-trade assessment. A known conflicting parent always vetoes AI.
  return (
    evidence.approved.length > 0 &&
    evidence.approved.every((skill) => skill.parentId === evidence.requested.parentId)
  );
}

export function specialtyDecision(
  evidence: SpecialtyEvidence,
  assessment: SpecialtyAssessment | null,
  threshold: number,
  policyClear: boolean,
): 'approved_auto_ai' | 'pending_admin_low_priority' {
  return policyClear &&
    sameTradeFamily(evidence) &&
    assessment?.safe &&
    assessment.related &&
    assessment.confidence >= threshold &&
    assessment.confidence <= 1
    ? 'approved_auto_ai'
    : 'pending_admin_low_priority';
}
