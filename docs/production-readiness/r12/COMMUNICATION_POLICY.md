# R12 — Communication policy

Rules for the Message, Call and Progress (formerly "Track") actions on booking
screens. Each rule is marked with its status:

- **CONFIRMED** — stated by approved repository evidence (an ADR, a sprint
  review, a contract comment, a database constraint or a guard's documented
  intent), which is named.
- **EXISTING** — what the code does today. No document approves or forbids
  it. R12 keeps it and does not settle it.
- **PROPOSED** — an engineering default added in R12. It is not product
  policy.
- **UNRESOLVED** — a product decision nobody has made. R12 neither implements
  nor forecloses it.

## Paid request conversations

The current product decision covers messaging before a quote, while an offer
is pending, and after acceptance, including travel to the job. The provider
needs an active paid plan. Customers need no separate subscription. The
existing booking rules below apply subject to that condition.

- A room belongs to a request and its two participants. Different requests
  with the same people have separate histories, as do competing providers
  on a single request.
- Before a bid, a provider can open a visible job via
  `POST /v1/provider/conversations/requests/:requestId`. The customer can
  reply after the first message. An empty inquiry stays out of both inboxes.
- A submitted bid leaves discovery. The provider can still open the room
  from My Bids. The request owner can initiate a chat from the offer via
  `POST /v1/me/conversations/bids/:bidId`. The API resolves the other party.
- After acceptance, either booking action reuses the room and its messages.
  The request lifecycle lock serializes simultaneous opens and attachment.
  Another provider cannot use the winning booking to keep messaging.
- The API checks the provider's current eligibility on each open and each new
  send from either side. An expired or free plan permits reading existing
  history only. A replay of an acknowledged send creates no new message.
  A reactivated plan restores messaging if the relationship is still valid.
- `canMessage` on bid and booking views controls the entry point. The latest
  message page carries the server's reply decision, service, phase, request
  reference and privacy-filtered counterpart. No phone or email lookup is
  included. The API does not redact text that participants type.

## Inbox navigation

Both `/provider/messages` and `/home/messages` open the list without selecting
or marking a room read. The room URL appends the conversation ID, including
when opened through a notification. Back and the Messages tab return to the
list. The mobile view shows one room at a time. On larger provider screens
the list remains next to the conversation. Each row includes the service,
a short request reference, latest message and unread count. Switching rooms
resets unsent drafts and retry state to prevent sending text to the wrong
recipient.

## Booking messages

| Rule                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Status                                            | Source                                                                                                                                                                                                                                                                                    |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A booking has at most one live conversation, shared by its customer and provider.                                                                                                                                                                                                                                                                                                                                                                        | CONFIRMED                                         | `docs/sprints/sprint-5.5-review.md`: "`POST /conversations { bookingId }` creates the Conversation + both participants on first access". The partial unique index `Conversation_bookingId_live_unique` allows one live conversation per booking.                                          |
| The first booking open attaches the existing request conversation or creates one if needed.                                                                                                                                                                                                                                                                                                                                                              | CONFIRMED                                         | RequestInquiryPolicy and request-inquiry.integration.spec.ts.                                                                                                                                                                                                                             |
| Opening it again returns the same conversation. Two people opening it at once get the same conversation.                                                                                                                                                                                                                                                                                                                                                 | CONFIRMED (behaviour); proven in R12              | `ConversationsService.getOrCreateForBooking`, the unique index, and the R12 integration tests.                                                                                                                                                                                            |
| The acting user comes from the session. The client sends only `bookingId`.                                                                                                                                                                                                                                                                                                                                                                               | EXISTING                                          | `CreateConversationDto`; unknown fields are refused.                                                                                                                                                                                                                                      |
| `/v1/me/conversations` acts for the SEEKER side only, and `/v1/provider/conversations` for the PROVIDER side only.                                                                                                                                                                                                                                                                                                                                       | CONFIRMED (intent); implemented in R12            | The provider controller's documented rule: a DRAFT, PENDING_REVIEW, SUSPENDED or REJECTED provider "must NOT be able to open or post in booking chats". Before R12, the seeker routes served either side, so a provider refused on the provider routes could still post through `/v1/me`. |
| A non-participant gets 404, the same as for a missing conversation, on open, list, read, send and mark-read.                                                                                                                                                                                                                                                                                                                                             | EXISTING; proven in R12                           | `conversations.service.ts`.                                                                                                                                                                                                                                                               |
| Paid messaging covers SCHEDULED, IN_PROGRESS, COMPLETED and CANCELLED bookings.                                                                                                                                                                                                                                                                                                                                                                          | EXISTING                                          | The paid-plan requirement applies to every status. Existing booking status behavior is unchanged.                                                                                                                                                                                         |
| Suspended, locked, deleted or revoked accounts are refused on every conversation route.                                                                                                                                                                                                                                                                                                                                                                  | EXISTING                                          | `JwtAuthGuard` session validation. There is no person-to-person block feature, and none was invented.                                                                                                                                                                                     |
| The other party is shown by display name, initials and avatar. A seeker appears as first name plus last initial. No phone number, email or address is shown.                                                                                                                                                                                                                                                                                             | CONFIRMED                                         | Provider booking contract: "Direct contact flows through the Conversation surface". The privacy projection in `conversation-projection.ts`. Proven in R12 by a wire-level check.                                                                                                          |
| A message is shown as sent only once the server has acknowledged it. Until then the bubble says "Sending…".                                                                                                                                                                                                                                                                                                                                              | PROPOSED                                          | Honest delivery state. There are no per-message delivered or read receipts, so none is shown.                                                                                                                                                                                             |
| A send may carry an `idempotencyKey` (16–128 characters of `[A-Za-z0-9_-]`). The same key with the same body returns the stored message (`replayed: true`); the same key with a different body is refused (409, `IDEMPOTENCY_KEY_REUSED`). Keys are scoped to the sender in one conversation, and the participant check runs first, so a key grants nothing. Keyless sends behave as before; identical texts with different keys are different messages. | PROPOSED (mechanism); implemented in R12 recovery | Follows the R07 request-creation key convention. The web sends one key per logical message and reuses it only when the unacknowledged message is sent again unchanged. Unique index `Message_conversationId_senderUserId_idempotencyKey_key`.                                             |
| While the seeker's chat is open and visible, it reads the conversation again every 4 s, so a reply appears without reopening. It stops when the chat is closed or hidden, after a read error such as lost access, and when the session ends (the page unmounts).                                                                                                                                                                                         | PROPOSED (cadence); implemented in R12 recovery   | Reuses the provider thread's existing 4 s polling convention. No socket and no new service. The cadence is an engineering default the owner may change.                                                                                                                                   |

## Call

| Rule                                                                                                                                                                   | Status     | Source                                                                                                                                                                                                                       |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| No contract gives a booking participant the other party's phone number.                                                                                                | CONFIRMED  | Provider booking contract ("Direct contact flows through the Conversation surface"); public profile contract ("The marketplace introduces people through the platform"); `docs/sprint-09b9/REDACTED_MARKETPLACE_PREVIEW.md`. |
| The calling model is not decided: an external phone handoff with consent, an in-app calling backend, or no calling.                                                    | UNRESOLVED | No ADR, policy, consent field or telephony provider exists.                                                                                                                                                                  |
| R12 reveals no number and offers no call. Both the job screen and the chat header show that calling is not available and point to Message. Neither says "coming soon". | PROPOSED   | The honest state while the decision is open. Removing the control would decide "no calling", so R12 does not remove it.                                                                                                      |

## Progress (formerly "Track")

| Rule                                                                                                                                                                                                                | Status                        | Source                                                                                                                                             |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| The action shows the booking's recorded progress: its status and timeline events from `GET /v1/me/bookings/:id` and `/timeline`. It is labelled "Progress" ("التقدّم"), not "Track", because it tracks no location. | PROPOSED                      | Only the booking status and timeline are authoritative.                                                                                            |
| No live location, moving marker, ETA, "on the way" or "arrived" state is shown.                                                                                                                                     | CONFIRMED                     | Roadmap R12: "Do not display live-provider location unless a real consented location source and retention policy are implemented". Neither exists. |
| A provider's work-area point or workshop location is not a tracking source.                                                                                                                                         | CONFIRMED                     | R09 geo authority; roadmap.                                                                                                                        |
| The current step is the last step reached. A booking that has not started reads "Scheduled", with "Pro assigned" as its current step.                                                                               | PROPOSED (correctness repair) | Before R12 the first step not yet reached was labelled "Current status", so every scheduled booking claimed to be "In Progress".                   |

## Realtime room (Socket.IO)

| Rule                                                                                                                                                                                                                                                | Status                                                                                  | Source                                                                                                                                                  |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The realtime gateway is off unless `REALTIME_SOCKET_IO` is set. It is off by default and in every deployed configuration; only CI's production-image boot job enables it.                                                                           | EXISTING                                                                                | `env.schema.ts` default `false`; `.env.example`; `ci.yml` Docker boot step. R12 does not enable it.                                                     |
| Joining `conversation:{id}` gives no more than the REST read: a seeker-side participant needs a live session; a provider-side participant also needs `ManageBookings`. Both participants may share the room.                                        | CONFIRMED (REST policy applied to the alternate transport); implemented in R12 recovery | The provider routes' documented rule (see Message). Before R12 the room admitted any participant with a live session, whatever their provider standing. |
| On the existing provider-status event (admin review or verification), sockets leave the conversation rooms they joined as the provider. Rooms joined as a customer on other bookings are kept. Session revocation already disconnects every socket. | CONFIRMED (same axis separation as the provider room); implemented in R12 recovery      | `realtime.gateway.ts` provider-room eviction.                                                                                                           |
| The socket accepts no writes. Sending stays on REST.                                                                                                                                                                                                | EXISTING                                                                                | Gateway design ("Mutations stay on REST").                                                                                                              |

## Fabricated communication state removed in R12

- The seeker chat header's "Online" status with a green dot. No presence
  information exists.
- The seeker messages tab badge, which was the constant `3`. It now shows the
  sum of `unreadCount` across the seeker's conversations, as the server
  computes it.
- The chat header's video button and menu button, and the emoji button,
  none of which did anything.
- The footer "Messaging, calls, and tracking are coming soon".

## Decisions the owner needs to make

1. Whether a cancelled or completed booking's conversation stays writable, and for how long.
2. The calling model. If numbers are ever shared, the consent and revocation rules.
3. Whether booking progress should gain real lifecycle events such as "on the way". That needs a provider action. For a location, it also needs a consented source and a retention policy.
