# Self-service account deletion

Customers and professionals can open **Settings → Delete account**. A professional without access to the workspace can also use the button below sign-out on the status screen. Both profiles share an identity. The dialog explains the impact on both profiles and any remaining plan time before asking for the Arabic or English confirmation word.

## Request contract

`DELETE /v1/me/account` accepts a JSON body containing `expectedUserId` and `confirmation` (`DELETE` or `حذف`). The authenticated principal owns the command. A different expected ID cancels the command if another tab switched accounts while the dialog was open. Browser sessions require the CSRF token. Staff identities are excluded.

The server checks the original sign-in for the current session family within the last ten minutes. A refresh never resets this time. If the check fails, the dialog offers sign-in again and the user must return to settings to confirm. The client never queues or automatically retries deletion. Only HTTP 204 confirms success.

## Data handling

The account and provider locks serialize deletion with session rotation and marketplace changes. Open service requests, pending quotes on open requests, scheduled or ongoing work, open booking disputes and pending payment reviews or refunds must be resolved first. A completed booking can have an accepted parent request. The booking state determines whether that work remains active.

The transaction revokes all sessions, removes push registrations, credentials and verified contacts, removes saved addresses and unsubmitted drafts, withdraws pending admin applications, clears notification contents and removes the public profile and gallery. Public avatar and portfolio objects are marked for the existing cleanup worker. Monitor that worker separately for confirmed object removal. After commit the security event disconnects active sockets and the app clears the local signed-in state.

The database keeps a disabled, pseudonymized account to preserve historical links. The account no longer has a working contact, password or role. Historical transactions, submitted requests and their snapshots, messages, support history, verification and dispute evidence, legal consent, audit events and financial records remain subject to their own retention policies. The command does not issue refunds or amend the financial ledger. A new registration with the former contact creates a separate account.

## Verification

Run the account-deletion Jest suites with the existing PostgreSQL and Redis integration gates enabled against a disposable migrated development database. The HTTP test uses real OTP sign-in and checks CSRF, open work, cross-device revocation, provider profile retirement and completed booking preservation. The DeleteAccount Vitest suite exercises bilingual confirmation, cancellation, errors, cache invalidation and retry prevention.
