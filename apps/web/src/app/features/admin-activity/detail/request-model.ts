import type {
  ActivityBid,
  ActivityChat,
  ActivityCase,
  ActivityRequest,
  ActivityPerson,
} from '@homeservicemarketplace/contracts';

/**
 * Request rooms can predate a booking. A booked room must match that exact
 * booking, and a bid can claim it only through the booking's bidId.
 */
export function linksConversation(room: ActivityChat, subject: ActivityBid | ActivityCase) {
  return (
    !!subject.provider.providerId &&
    room.provider.providerId === subject.provider.providerId &&
    room.provider.id === subject.provider.id &&
    room.request.id === subject.request.id &&
    room.request.client.id === subject.request.client.id &&
    (!room.bookingId ||
      (room.bookingId === subject.booking?.id &&
        (!('amount' in subject) || subject.booking.bidId === subject.id)))
  );
}

interface Branch {
  provider: ActivityPerson;
  invited: boolean;
  selected: boolean;
  bids: ActivityBid[];
  chats: ActivityChat[];
  cases: ActivityCase[];
}

/** User accounts may also be customers. Only the provider-profile key joins a branch. */
export function providerBranches(
  job: ActivityRequest,
  bids: ActivityBid[],
  chats: ActivityChat[],
  cases: ActivityCase[],
) {
  const branches = new Map<string, Branch>();
  function branch(provider: ActivityPerson, fallback: string): Branch {
    const key = provider.providerId || fallback;
    if (!branches.has(key))
      branches.set(key, {
        provider,
        invited: false,
        selected: false,
        bids: [],
        chats: [],
        cases: [],
      });
    return branches.get(key)!;
  }
  if (job.invited) branch(job.invited, 'invited').invited = true;
  for (const bid of bids) {
    const row = branch(bid.provider, 'bid:' + bid.id);
    row.bids.push(bid);
    if (bid.id === job.winner?.id) row.selected = true;
  }
  for (const chat of chats) branch(chat.provider, 'chat:' + chat.id).chats.push(chat);
  for (const dispute of cases) branch(dispute.provider, 'case:' + dispute.id).cases.push(dispute);
  return [...branches.values()].sort((a, b) => Number(b.selected) - Number(a.selected));
}

// Never compare legacy units or cross a currency, scale, or pricing boundary.
const basis = (b: ActivityBid) => [b.currency, b.amountScale, b.pricingType].join('|');
export function comparisonGroups(bids: ActivityBid[]) {
  const groups = new Map<string, ActivityBid[]>();
  for (const bid of bids) {
    const key = basis(bid);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(bid);
  }
  return [...groups].map(([key, rows]) => ({
    key,
    rows: rows[0].amountScale == null ? rows : rows.sort((a, b) => a.amount - b.amount),
  }));
}
export function difference(bid: ActivityBid, winner: ActivityBid | null) {
  return !winner || bid.amountScale == null || basis(bid) !== basis(winner)
    ? null
    : bid.amount - winner.amount;
}
