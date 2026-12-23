# Public alpha API admission

Owner #132; base 1bf33983fc9a8f9cec57c4fe93e5861698312b48. Caddy live route has 17 MB body limit but no verified rate limit. Protect the opt-in public mode with bounded global API and session admission, per-verified-user counters and concurrency; no forwarded identity headers, durable user tracking or changes to ACL/quotas. Default closed mode unchanged. Test deterministic refill, concurrent release, bounded state, API 429, and regression. Enable PUBLIC_READERS only after green CI and controlled production acceptance. No proxy mutation.
