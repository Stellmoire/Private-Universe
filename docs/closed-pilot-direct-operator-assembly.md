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
