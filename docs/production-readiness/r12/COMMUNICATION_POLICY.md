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

## In-app request conversations

A customer can ask a provider about their offer or booking on any plan.
A provider with an eligible paid plan may initiate contact, including
before bidding. On the free plan, a provider may only respond after this
customer sends a message about this request, once a bid or booking exists.
Opening a room, inspecting a profile or accepting a bid grants no permission
to initiate contact. Participants can use in-app audio calls during an eligible
offer or active booking. Contact details remain private.

- A room belongs to a request and its two participants. Different requests
  with the same people have separate histories, as do competing providers
  on a single request.
- Before a bid, a paid provider can open a visible job via
  `POST /v1/provider/conversations/requests/:requestId`. The customer can
  reply after the first message. An empty inquiry stays out of both inboxes.
- A submitted bid leaves discovery. The provider can open the room from
  My Bids when permitted. The request owner can initiate a chat via
  `POST /v1/me/conversations/bids/:bidId`. The API resolves the other party.
- After acceptance, either booking action reuses the room and its messages.
  The request lifecycle lock serializes simultaneous opens and attachment.
  Another provider cannot use the winning booking to keep messaging.
- Withdrawing, rejecting or deleting an offer closes that pair's chat and calls.
  A new pending offer on an open request restores the conversation under the
  same plan rules. A new job has its own room and leaves previous work closed.
- The API checks the provider's current eligibility on each open and each new
  send from either side. For a provider without paid initiation rights,
  the server checks for a persisted customer message in this pair's live
  conversation on this request. A message on a competing offer or another
  request never grants reply rights. A replay creates no new message.
- `canMessage` on bid and booking views controls the entry point. The latest
  message page carries the server's `canReply` and `canCall` decisions, service, phase, request
  reference and privacy-filtered counterpart. No phone or email lookup is
  included. When the provider must wait, the server reports
  `CUSTOMER_MESSAGE_REQUIRED`. The chat composer and API reject detected
  contact details and external links. A rejected draft stays editable.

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
| Only SCHEDULED and IN_PROGRESS bookings on a nonterminal request support messaging and calls. A completed or cancelled booking or request leaves the history readable.                                                                                                                                                                                                                                                                                   | CONFIRMED                                         | `RequestInquiryPolicy` checks both statuses. The server locks the booking during sends because completion can precede a request status change.                                                                                                                                            |
| Suspended, locked, deleted or revoked accounts are refused on every conversation route.                                                                                                                                                                                                                                                                                                                                                                  | EXISTING                                          | `JwtAuthGuard` session validation. There is no person-to-person block feature, and none was invented.                                                                                                                                                                                     |
| The other party is shown by display name, initials and avatar. A seeker appears as first name plus last initial. No phone number, email or address is shown.                                                                                                                                                                                                                                                                                             | CONFIRMED                                         | Provider booking contract: "Direct contact flows through the Conversation surface". The privacy projection in `conversation-projection.ts`. Proven in R12 by a wire-level check.                                                                                                          |
| A message is shown as sent only once the server has acknowledged it. Until then the bubble says "Sending…".                                                                                                                                                                                                                                                                                                                                              | PROPOSED                                          | Honest delivery state. There are no per-message delivered or read receipts, so none is shown.                                                                                                                                                                                             |
| A send may carry an `idempotencyKey` (16–128 characters of `[A-Za-z0-9_-]`). The same key with the same body returns the stored message (`replayed: true`); the same key with a different body is refused (409, `IDEMPOTENCY_KEY_REUSED`). Keys are scoped to the sender in one conversation, and the participant check runs first, so a key grants nothing. Keyless sends behave as before; identical texts with different keys are different messages. | PROPOSED (mechanism); implemented in R12 recovery | Follows the R07 request-creation key convention. The web sends one key per logical message and reuses it only when the unacknowledged message is sent again unchanged. Unique index `Message_conversationId_senderUserId_idempotencyKey_key`.                                             |
| While the seeker's chat is open and visible, it reads the conversation again every 4 s, so a reply appears without reopening. It stops when the chat is closed or hidden, after a read error such as lost access, and when the session ends (the page unmounts).                                                                                                                                                                                         | PROPOSED (cadence); implemented in R12 recovery   | Reuses the provider thread's existing 4 s polling convention. No socket and no new service. The cadence is an engineering default the owner may change.                                                                                                                                   |

## Call

| Rule                                                                                                                                                 | Status    | Source                                                                                                                                                                                                                       |
| ---------------------------------------------------------------------------------------------------------------------------------------------------- | --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| No contract gives a booking participant the other party's phone number.                                                                              | CONFIRMED | Provider booking contract ("Direct contact flows through the Conversation surface"); public profile contract ("The marketplace introduces people through the platform"); `docs/sprint-09b9/REDACTED_MARKETPLACE_PREVIEW.md`. |
| Contact stays inside the app. No phone or WhatsApp handoff is offered.                                                                               | CONFIRMED | Customer-led offer and booking conversations.                                                                                                                                                                                |
| In-app audio requires a pending bid or active booking and two eligible participants. A provider with reply-only access may answer a customer's call. | CONFIRMED | `ConversationVoiceAccess` derives the peer from the room and checks current eligibility before signaling.                                                                                                                    |
| A paid inquiry before the first bid supports text only. Answering a call never unlocks messaging.                                                    | EXISTING  | `RequestInquiryPolicy` and `VoiceSignalingService`.                                                                                                                                                                          |
| Call setup needs the realtime gateway and microphone permission. Production requires TURN credentials.                                               | EXISTING  | `voice-ice.ts` issues short-lived credentials for relay-only media in production.                                                                                                                                            |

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
| The realtime gateway requires `REALTIME_SOCKET_IO=true`. REST history and message delivery continue when voice is unavailable.                                                                                                                      | EXISTING                                                                                | `env.schema.ts` and `voice-ice.ts`.                                                                                                                     |
| Joining `conversation:{id}` gives no more than the REST read: a seeker-side participant needs a live session; a provider-side participant also needs `ManageBookings`. Both participants may share the room.                                        | CONFIRMED (REST policy applied to the alternate transport); implemented in R12 recovery | The provider routes' documented rule (see Message). Before R12 the room admitted any participant with a live session, whatever their provider standing. |
| On the existing provider-status event (admin review or verification), sockets leave the conversation rooms they joined as the provider. Rooms joined as a customer on other bookings are kept. Session revocation already disconnects every socket. | CONFIRMED (same axis separation as the provider room); implemented in R12 recovery      | `realtime.gateway.ts` provider-room eviction.                                                                                                           |
| Chat message writes use REST. Voice signaling uses authenticated `voice.command` and `voice.event` on Socket.IO.                                                                                                                                    | EXISTING                                                                                | `RealtimeGateway` and `VoiceSignalingService`.                                                                                                          |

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

1. Whether booking progress should gain real lifecycle events such as "on the way". That needs a provider action. For a location, it also needs a consented source and a retention policy.
