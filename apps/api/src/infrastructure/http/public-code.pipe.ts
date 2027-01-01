import { Injectable, type ArgumentMetadata, type PipeTransform } from '@nestjs/common';
import {
  isValidEntityCode,
  normalizeEntityCode,
  type EntityCodeKind,
} from '@homeservicemarketplace/contracts';
import { PrismaService } from '../prisma/prisma.service';

// Only unambiguous resource path parameters participate. Never transform body
// fields (including webhook and payment references), query data or generic :id.
const pairs = [
  ['requestId', 'serviceRequest'],
  ['bookingId', 'booking'],
  ['intakeDraftId', 'requestIntakeDraft'],
  ['bidId', 'bid'],
  ['conversationId', 'conversation'],
  ['providerProfileId', 'providerProfile'],
  ['disputeId', 'dispute'],
  ['ticketId', 'supportTicket'],
] as const satisfies readonly (readonly [string, EntityCodeKind])[];
const parameters = new Map<string, (typeof pairs)[number][1]>(pairs);

/** Executed after guards. Resolve a label to a key, then let the existing
 * ownership and lifecycle queries enforce access, including on misses. */
@Injectable()
export class PublicCodePipe implements PipeTransform {
  constructor(private readonly prisma: PrismaService) {}
  async transform(value: unknown, metadata: ArgumentMetadata): Promise<unknown> {
    if (
      metadata.type !== 'param' ||
      !metadata.data ||
      typeof value !== 'string' ||
      value.length > 128
    )
      return value;
    const kind = parameters.get(metadata.data);
    if (!kind) return value;
    const publicCode = normalizeEntityCode(value);
    if (!isValidEntityCode(publicCode, kind)) return value;
    const db = this.prisma.client;
    const query = { where: { publicCode }, select: { id: true } } as const;
    const lookup = {
      serviceRequest: () => db.serviceRequest.findUnique(query),
      booking: () => db.booking.findUnique(query),
      requestIntakeDraft: () => db.requestIntakeDraft.findUnique(query),
      bid: () => db.bid.findUnique(query),
      conversation: () => db.conversation.findUnique(query),
      providerProfile: () => db.providerProfile.findUnique(query),
      dispute: () => db.dispute.findUnique(query),
      supportTicket: () => db.supportTicket.findUnique(query),
    };
    const record = await lookup[kind]();
    return record?.id ?? value;
  }
}
