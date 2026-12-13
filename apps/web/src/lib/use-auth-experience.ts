import { useLayoutEffect } from 'react';
import { resolveAuthExperience, type ResolveExperienceInput } from './auth-experience';
import { bindAuthApplication } from './technical/technical-events';

/** Diagnostic context must follow the actual rendered brand, including deep links. */
export function useAuthExperience(input: ResolveExperienceInput) {
  const experience = resolveAuthExperience(input);
  useLayoutEffect(() => bindAuthApplication(experience.id), [experience.id]);
  return experience;
}
