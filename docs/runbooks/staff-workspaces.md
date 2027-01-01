# Staff workspaces

## Deployment and account boundaries

Use the [primary administrator procedure](initial-operator-bootstrap.md) before granting work access. Deploy the migrations and the API before the matching web client. Do not copy the owner's ID to a public file. Team grants are independent of the four existing platform roles. Adding permission definitions does not change the explicit administrator allowlist. The migration fails on conflicting role names and never assigns a user.

The verified primary administrator opens `/admin/team`. Invite the employee with a **new work email address**. Add their own WhatsApp mobile number now if they may need it later. The form accepts Syrian local mobile numbers and international numbers. The API stores an international number in the existing unique User contact field. The owner and marketplace accounts remain separate. A pending signup also reserves its contact. On a conflict, correct the highlighted field and review again. For an existing employee with an expired invitation, renew that invitation instead of creating another account.

Check the contact details, sign-in method, roles, expiry and reason. Confirm the decision, then share the staff portal link through a trusted channel. Saving an invitation reserves the account without sending a message. The employee requests a one-time code at sign-in. First proof must be completed within 72 hours and before access expires.

## Sign-in method

The current `auth.otpChannel` setting applies to every staff sign-in. Email uses the work address. WhatsApp requires a mobile number on new invitations. Before switching to WhatsApp, use **Add mobile number** for any existing staff account without one. Check the number carefully. Saving this decision once invalidates the employee's sessions and outstanding codes. It does not replace an existing number, grant roles, verify the number, renew a pending invitation or extend access.

Staff cannot select a different channel. After a change, request a fresh code using the selected contact. Each contact is verified independently and each invitation is accepted only once. If WhatsApp delivery is unavailable, the portal shows a retry action. To restore email sign-in, the primary administrator can select email in authentication settings after verifying their own address. Existing staff sessions are subject to the normal expiry and revocation rules.

The employee portal is `/staff`. Every work API uses the current accepted identity, unexpired membership, current session and exact permission definitions. The portal uses authenticated polling for support. Joining the general staff socket would disclose other users' tickets. The existing dispute workflow is available through separate case permissions. Team changes require the previous version and a reason. Changes revoke sessions and outstanding OTPs. A suspended account has no effective work authority.

| Assignment         | Permitted work                                                                        | Boundary                                                                                                                       |
| ------------------ | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| support_agent      | Opt in, claim, reply, return, resolve, invite an eligible requester to open a dispute | Text only while assigned. A reason is required to see a ten-minute summary. No marketplace messages or inferred booking links. |
| content_manager    | Save and submit unpublished, unsponsored drafts                                       | No publishing, withdrawal, sponsorship or editing of the live version                                                          |
| provider_verifier  | Read case metadata and return eligible cases for correction                           | Assigned or open cases only. No documents, policy changes, self-review or final approval                                       |
| operations_manager | Read booking and request codes, schedule and status                                   | No address, phone, message or receipt                                                                                          |
| data_analyst       | Read 30-day totals                                                                    | No raw sessions, personal details or export                                                                                    |
| internal_auditor   | Read redacted audit events                                                            | Standalone, no raw metadata or mutations                                                                                       |
| accountant         | Match company statement against a pending annual transfer                             | No receipt preview, destination changes or approval                                                                            |
| finance_manager    | Inspect a matched receipt and approve another operator's settlement                   | No self-review, settlement, expiry overrides or refunds                                                                        |
| marketing_manager  | Create links with allowlisted destinations and read aggregate counters                | No visitor records, payment or campaign policy                                                                                 |
| security_officer   | Read redacted security events and request owner review                                | Standalone, alert body excludes free text, no account control                                                                  |
| admin_assistant    | Read the active service catalogue                                                     | No modifications or implicit administration                                                                                    |
| hr_manager         | Read work names, assignments and status                                               | No contact details, account administration or marketplace directory                                                            |

Support and operations may receive **one** of dispute_reader, dispute_reviewer or dispute_appeals. The dispute_evidence add-on needs a dispute scope. The existing workflow still checks participation, rollout, evidence, independence and state. No blanket admin role is granted.

Manual and scanned annual receipts require a second person. Have a separate authorized operator available before accepting manual transfers. The payment owner, the recorder and the reviewer must be distinct. The reviewer must inspect the bound receipt before approval. The ledger decision guard is forward-only. Existing decisions remain historical.

## Acceptance and recovery

1. Confirm the deploy log reports a protected or newly installed owner and the authenticated owner sees the badge and team page. Compare all existing memberships. Never test destructive edits on the production owner.
2. In an isolated environment, verify OTP acceptance, denied cross-area navigation, ticket reassignment, stale edits, session revocation and expiry using the staff integration suites. Confirm both staff and admin settlement separation in the annual payments suites.
3. Before rolling back, pause invitations and suspend every dedicated account through team management. Check zero active staff sessions. Reassign open tickets to live operators in the existing support desk. Preserve the audit log, work identities, membership history and database triggers.
4. An older client can still attempt one-step manual approval. The database refuses those writes. Keep the matching API and web release together and prefer a forward correction. Never downgrade to an API without staff isolation while work accounts can authenticate. Keep the same protected owner configuration.
