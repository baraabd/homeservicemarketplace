import type { AnnualPlan } from '@homeservicemarketplace/contracts';
import * as resolver from '../../src/modules/annual-plans/annual-plan-resolver';

/** Isolate pre-existing race, geo and work-area fixtures from unrelated
 * commercial limits. Read the actual catalog, changing only the stated
 * options for the suite's synthetic providers. Do not edit the shared
 * catalog or other workers' customers. The annual-map integration tests
 * exercise the unmodified resolver and default limits. */
export function instantMapPlan(
  profilePrefix: string,
  options: Partial<
    Pick<AnnualPlan, 'maxRadiusKm' | 'maxConcurrentActiveJobs' | 'maxSpecialties'>
  > = {},
) {
  if (!profilePrefix) throw new Error('Fixture prefix is required');
  const batch = resolver.resolveAnnualMarketplace;
  const single = resolver.resolveAnnualPlan;
  const configured = (id: string, plan: AnnualPlan) =>
    id.startsWith(profilePrefix) ? { ...plan, mapDelayMinutes: 0, ...options } : plan;
  const reads = jest
    .spyOn(resolver, 'resolveAnnualMarketplace')
    .mockImplementation(async (...args) => {
      const { plans, counts } = await batch(...args);
      return { plans: new Map([...plans].map(([id, plan]) => [id, configured(id, plan)])), counts };
    });
  const read = jest
    .spyOn(resolver, 'resolveAnnualPlan')
    .mockImplementation(async (...args) => configured(args[1], await single(...args)));
  return () => {
    reads.mockRestore();
    read.mockRestore();
  };
}
