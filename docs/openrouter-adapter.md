# OpenRouter text adapter (#206)

Server-only opt-in profile factory for the fixed OpenRouter Chat Completions HTTPS endpoint. The adapter sends two compiler messages, a concrete model, fixed output bound and one reviewed provider slug; no auto router, model list, tools, provider fallback, redirect, or arbitrary base URL. Requests require supported parameters, deny provider data collection and require ZDR routing. Actual account settings (including safety-retention exclusions), provider terms, model eligibility and handling of private content must be independently reviewed before activation; request parameters are not proof of provider compliance. No key, real model, provider or tariff is configured here.

The bounded UTF-8 SSE parser accepts only valid deltas, expected exact model/provider identity and one successful stop with terminal usage and DONE. No tool calls, refusal fields, truncated/filtered output or third-party error text is forwarded. Reasoning fields are not forwarded. A nonconforming endpoint fails closed, not retried. Some legitimate provider responses may be rejected by these deliberately narrow v1 checks; live compatibility has not been verified. AbortSignal is passed to fetch; external billing can persist after cancellation. No live calls or streaming UI.

Reported cost mode of Model Gateway is explicitly opt-in. The operator must supply a verified model-specific conservative input token upper bound and upper-bound tariffs covering the endpoint's full charges; the existing gateway reserves before dispatch. The OpenRouter usage.cost credit amount is rounded upward to integer USD micro-units for the USD provider-cost ledger, not the user's payment/card cost (fees, taxes and exchange rate excluded). If terminal usage/cost is missing, invalid, or exceeds reservation, settle as uncertain, never assume zero. A synthetic profile's tariff mode remains unchanged. Invoice parity, exact endpoint pricing/credits and tokenizer must be verified before real use. No automatic provider selection, credentials, runtime wiring, paid probe or deployment.

Official contract references (reviewed 2026-12-25):
- https://openrouter.ai/docs/api_reference/streaming
- https://openrouter.ai/docs/guides/routing/provider-selection
- https://openrouter.ai/docs/cookbook/administration/usage-accounting
- https://openrouter.ai/docs/api_reference/errors-and-debugging
