# PR287: retain early startup failure evidence

## Observed failure and limits

Windows startup job `150643984584`, run `48978041028` attempt 1 on
`62075a7f35cd7a7c97ac3aa8b9c2a1813a1eb5f7`, passed six cases and failed
the production-preview transport-unavailable case before the app selector
mounted. The artifact showed the static bilingual startup recovery screen.
It did not retain the caught bootstrap exception or static request failures.
Ubuntu passed all seven cases. The earlier passing Windows run on `51d9e27e`
built the same `bootstrap-FnkroeOr.js` and `bootstrap-CS-039dL.css`; application
and startup source were unchanged. One local diagnostic reproduction passed.
The original Windows failure's cause remains unproven.

## Diagnostic correction

Both existing transport-unavailable cases now attach startup diagnostics in
`finally`, including an early selector failure. The collector retains at most
32 console/page errors and 64 same-origin document, script or stylesheet events.
Text and paths are bounded to 1,024 characters. URL credentials, query strings
and fragments are removed; response bodies and headers are never read.
The attachment records startup loading, recovery and retry visibility and
the number of dropped records. It makes no additional network request.

Application bytes, the seven-case inventory, assertions, timeouts and retry
policy are unchanged. This corrects missing failure evidence; it does not
claim to fix or explain the original Windows application-start failure.

## Focused validation

- The ordinary production-preview transport-unavailable case passed every
  original assertion in 13.9 seconds and retained its diagnostic attachment.
- A separate, untracked negative control aborted the actual built bootstrap
  module. The unchanged selector assertion failed after its normal 30-second
  limit. The attachment retained the caught dynamic-import `TypeError`, failed
  bootstrap pathname and visible recovery/retry state. A deliberate query/hash
  marker was absent from the diagnostic output. This is diagnostic validation,
  not a passing application acceptance case. The injected control was removed.
- E2E TypeScript, scoped ESLint and formatting passed. Independent review found
  no runtime, assertion or request-behavior change.

Fresh normal startup acceptance and artifacts on both operating systems remain
required for the published head; the earlier failed attempt stays recorded.
