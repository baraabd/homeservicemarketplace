import { z } from 'zod';

import type { MailRenderContext } from '../mail-templates';
import { appUrl } from '../escape';
import { marketplacePath } from './links';
import { renderMarketplaceMessage } from './templates';

// Envelopes contain only an allowed event/recipient combination and opaque
// record IDs. Neither the destination route nor the message is producer input.
const id = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const audience = z.enum(['customer', 'provider', 'admin']);
const reviewers = z.enum(['customer', 'admin']);
export const marketplaceVars = z.union([
  z.object({ event: z.literal('registered'), audience }).strict(),
  z
    .object({
      event: z.literal('registered'),
      audience: z.literal('admin'),
      registeredAs: audience,
    })
    .strict(),
  z.object({ event: z.literal('published'), audience: reviewers, requestId: id }).strict(),
  z
    .object({ event: z.literal('bidReceived'), audience: reviewers, requestId: id, bidId: id })
    .strict(),
  z.object({ event: z.literal('bidAccepted'), audience, requestId: id, bookingId: id }).strict(),
]);

export type MarketplaceVars = z.infer<typeof marketplaceVars>;

export function renderMarketplace(vars: MarketplaceVars, ctx: MailRenderContext) {
  const url = appUrl(ctx.frontendUrl, marketplacePath(vars));
  const { subject, html, text, whatsapp, whatsappBody } = renderMarketplaceMessage({
    ...vars,
    locale: ctx.locale,
    url,
  });
  return { subject, html, text, notice: { text: whatsapp, body: whatsappBody, url } };
}
