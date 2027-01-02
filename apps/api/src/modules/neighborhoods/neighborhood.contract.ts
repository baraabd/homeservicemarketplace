import { z } from 'zod';

export const neighborhoodSlug = z
  .string()
  .max(64)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/u);
const label = z.string().trim().min(1).max(200);
const canonical = z
  .string()
  .max(300)
  .regex(/^https:\/\/bamrak\.com\/cities\/[a-z0-9-]+\/neighborhoods(?:\/[a-z0-9-]+){0,2}$/u);
const link = z.strictObject({
  label,
  href: z
    .string()
    .max(300)
    .regex(/^\/(?:cities|guides)(?:\/[a-z0-9-]+)+$/u),
});
const city = { citySlug: neighborhoodSlug, cityAr: label, canonical };

// Only this allowlist crosses the HTML boundary. Internal approvals, addresses,
// provider IDs, database keys and hidden availability counts never cross it.
export const NeighborhoodDocumentSchema = z.strictObject({
  ...city,
  neighborhoodSlug,
  neighborhoodAr: label,
  serviceSlug: neighborhoodSlug.nullable(),
  serviceAr: label.nullable(),
  titleAr: label,
  descriptionAr: z.string().trim().min(1).max(500),
  contentAr: z.string().trim().min(1).max(16000),
  guidance: z
    .strictObject({
      text: z.string().trim().min(1).max(1200),
      source: label,
      date: z.iso.datetime(),
    })
    .nullable(),
  requestMessageAr: z.string().trim().min(1).max(500).nullable(),
  requestHref: z
    .string()
    .max(300)
    .regex(/^\/r\/customer\/neighborhood(?:\/[a-z0-9-]+){2,3}$/u)
    .nullable(),
  hasVerifiedCoverage: z.boolean(),
  isIndexable: z.boolean(),
  updated: z.iso.datetime(),
  neighbors: z.array(link).max(6),
  services: z.array(link).max(6),
  guides: z.array(link).max(3),
  overviewHref: link.shape.href.nullable(),
  directoryHref: link.shape.href.nullable(),
});

export const NeighborhoodDirectorySchema = z.strictObject({
  ...city,
  links: z.array(link).max(100),
});

export type NeighborhoodDocument = z.infer<typeof NeighborhoodDocumentSchema>;
export type NeighborhoodDirectory = z.infer<typeof NeighborhoodDirectorySchema>;
