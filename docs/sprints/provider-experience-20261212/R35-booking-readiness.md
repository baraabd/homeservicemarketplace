# Shared R35 booking readiness correction

The provider UX branches use the same joined marketplace certification as the media recovery work. Its navigation to `/home/bookings` previously triggered a persistence reload immediately after document load, before authenticated bootstrap necessarily restored the newly created booking.

The WebKit investigation recorded with `2ec466c119b1deba758ec66b1bb365fc32c945d5` reproduced native `AUTH_SESSION` access-control errors when the production bundle's bootstrap was interrupted by that immediate reload. Waiting for the actual booking card removed those errors in the isolated comparison. That diagnostic evidence establishes the missing test precondition; it does not replace full real-API certification on each current PR head.

These branches now use the same three-line readiness correction: prove the created booking is visible, reload, then keep the existing assertion that the booking is still visible. The subsequent booking/conversation assertions and the complete zero-fault collector are unchanged. No application behavior, timeout, retry, error exclusion, threshold or source-branch ancestry is altered.

The correction is limited to the shared journey test and this note. E2E typechecking and the R35 evidence controls are validated locally; final hosted R35 certification remains required for each published head.
