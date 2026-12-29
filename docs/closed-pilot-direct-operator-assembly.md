# Direct WaveSpeed pilot: explicit trusted dependency assembly (#222)

This module composes the already reviewed `createDirectPilotDialoguePolicy` and `createPilotInputBudget` without enabling any model. The first closed-owner pilot omits **separate** WaveSpeed Content Moderator Text and local Qwen3Guard calls. The provider may still enforce its own policies. There is no global moderation bypass or reader-facing AI setting.

Import `createReviewedDirectPilotDependencies` from `server/pilot-direct-dependencies.mjs` only from a separately reviewed **private operator entrypoint**, and supply a single exact schema-3 config with `contentHandling: "provider-direct"`, the exact selected personal character and the fixed `wavespeed-luna-full-reservation-v1` tokenizer ID. Supply `framingTokens`, `verifyEvidence`, and `verifyBound`. The two independent verifier functions must evaluate actual current operator evidence for the same reviewed plan (terms, privacy/retention, tariff, exact model and framing, provider-side content handling, accounting and independent restore). They must not be always-true placeholders. The factory supplies **no default verifier** and does not read the environment, credentials, private files, database, network or actual dialogues. It returns frozen `{policy,tokenizer}` suitable as the trusted `aiDependencies` argument to `startVelour` in a separately authorized private entrypoint. The existing `node server/main.mjs` remains disabled by default.

No config, credentials, real phone IDs, raw model content or real user/lore information should enter the public repository. All protected startup file/permission checks and the expiring exact-plan approval still apply. The private operator must verify the model catalog, full billing/caching terms and a conservative UTF-8/framing input upper bound. An accepted key or budget hash is *not* substitute evidence; the conservative budget uses a full input ceiling (rather than a known exact GPT tokenizer) and can conservatively reserve ~0.010548 USD per request for the documented 32768/1024 case. The ceiling is an upper bound to reserve, **not an invoice guarantee**.

Minimal pseudocode **only**, not executable production wiring:

```js
// Inside a separate private, reviewed operator bootstrap—not in this repository:
const aiDependencies=createReviewedDirectPilotDependencies({
  config: reviewedPrivateConfig,
  framingTokens: reviewedFramingAllowance,
  verifyEvidence: async ({plan,signal})=>trustedReviewCurrentEvidence(plan,signal),
  verifyBound: async (bound,{signal})=>trustedReviewCurrentInputBound(bound,signal)
});
// A separately approved startVelour({aiDependencies}) still needs
// protected config/approval/key files and all live prerequisites.
```

Unit tests create synthetic definitions and stubs, prove no side effects on assembly, verify shared plan fingerprints, immutable outputs, missing/mismatched configurations, cancellation, provider-denied review and input-bound refusal. A mocked, in-memory runtime test demonstrates a single WaveSpeed-shaped provider call and durable reserve/settle—**no actual provider, expense or startup**. CI result is only source/test evidence.

Still outside this PR: real trusted verifier implementation, separate signed operator entrypoint, target selection/approval, private protected config/key/approval, verified service deployment/DB backup/recovery, actual WaveSpeed pricing/retention confirmation, explicit spend authorization, and neutral paid smoke. The server and bot are not changed by this patch. The optional local moderation benchmark #244 remains deferred by owner decision.


## Separate supervised invoice mode (owner-approved alternative, #222)

The strict factory above is unchanged. For the specifically approved estimated-reservation alternative, use `createSupervisedDirectPilotDependencies({config,verifyEvidence})` with the exact schema-3 direct config, `profile.tokenizerId = "wavespeed-luna-supervised-invoice-v1"`, `inputMicrosPerMillion >= 480000`, `limitMicros <= 90000`, no lore grant, and additional private object:

```js
supervisedBilling: {
  keyUuid: reviewedDedicatedKeyPublicUuid,
  since: reviewedBillingWindowStartUnixSeconds,
  baselineMicros: verifiedPriorDiagnosticDebitMicroUSD,
  acceptExternalRisk: true
}
```

All four fields are part of the approval fingerprint. `since` must cover all billable use of this dedicated key and be no more than seven days old at runtime; select it before the first diagnostic. The key must be exclusively used by this pilot, with documented access to itemized billing, and its UUID must be independently correlated with the actual credential. Never publish real key UUIDs, evidence, account IDs, or credentials. The existing private startup and 24h approval checks still apply. The actual operator verifier must review the revised financial contract and other existing privacy, target, restore and policy evidence, not manufacture a tokenizer proof.

This alternative admits at most 24,576 bytes of the two-message UTF-8 envelope, reserving the full configured input/output allowance at the more conservative internal tariff (32,768/1,024 and 480,000/1,000,000 microUSD per million gives a 16,262 microUSD reserve). This is an **estimate**, not an upstream enforcement or exact tokenizer. The external account can exceed it; explicit owner risk acceptance is required. No extra lore access, reader scope, model fallback, automatic generation retry or new DB schema.

At startup and after durable reserve, the server reads the dedicated key's itemized debit history using the documented WaveSpeed billing search API. Prior diagnostic total plus actual settled app spend must equal all returned charges. Reads are bounded to 10 pages of 100 rows; reject incomplete, duplicate, malformed or unexpected records (including other models or refunds). The existing ledger allows only one outstanding reservation; the supervised adapter rechecks trusted scope/target/approval and per-turn consent after billing preflight before sending one completion POST. A successful response is not accepted until one new exact-key debit matches the exact response ID or response x-request-id, model, input/output token counts and the reservation. Historical records must remain unchanged, and the total must remain within the internal budget plus reviewed baseline. Only the read-only search may poll briefly for delayed billing. No inference retry. Actual verified microUSD, not the estimate, is settled in the existing durable ledger. Missing, ambiguous, excess or invalid invoices retain an unresolved hold and block future requests, including on restart. A preflight refusal after entering the supervised adapter also retains the hold conservatively; operator reconciliation is required.

The provider's public docs describe the LLM request identifier in billing records but do not establish that it equals Chat Completions response.id or x-request-id for Luna. A separately authorized **neutral, single-dispatch live correlation test** using the dedicated key and these exact checks remains necessary before approving character traffic. No support ticket is required; do not infer identity merely from matching token counts. A successful synthetic test does not prove live correlation. No changes to the stock default-off server entrypoint or protected deployment rights. See https://wavespeed.ai/docs/check-billings and https://wavespeed.ai/docs/llm-service-overview.

## Optional pilot availability boundary (#320)

An explicitly reviewed private launcher may instead call
`startVelour({prepareAIDependencies: async () => { /* verified assembly */ }})`.
All private evidence reads and checks, including the launcher-level expiry check,
must execute **inside** this callback, not before calling the server. Return the
same verified dependency object; never replace the evidence verifier with an
unconditional acceptance. The callback is trusted local code, not an environment
path or remote input. Do not pass both dependency forms.

In pilot mode a rejected assembly or strict AI startup (including stale approval,
provider evidence, target or accounting) disables AI for that server process.
No retry, auto-renewal, automatic activation, budget changes or paid fallback.
The core server retains its independent validation, health, storage and ACL
requirements; absent AI means no AI capability or AI routes. A fixed diagnostic
is logged without private details. Off mode never assembles AI. An invalid mode
or conflicting entrypoint assembly still fails configuration validation.
The stock entrypoint and strict dependency path remain unchanged.

This is source-only support. A private launcher that still throws before calling
the server does not benefit from it. Its actual protected source, cold-start
behavior and both valid and invalid evidence cases require separate operator
review and deployment acceptance. Re-enabling a disabled pilot requires a
separate approved launch; a renewed file alone does not attach a runtime.
