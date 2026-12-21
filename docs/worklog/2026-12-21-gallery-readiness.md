# Gallery readiness · Issue #4

Base: 8e0cdf4825aa30adc4a418927be1fa9e4c5a4637.

Manual batch story/source dates, filter and date correction; retry only failed selected files in the open album; server-side logical media quota and free-space reserve; SQLite online private backup with original hash verification and isolated restore test. Prepared pinned non-root container and loopback-only Compose example for an independently hosted Mini App. No production data, secrets, bot changes or automatic imports. Quotas are logical defaults requiring capacity review. A failed local backup test initially attempted a directory inside the checkout; the guard correctly refused. The corrected test uses an independent temporary directory and passes. Actual deployment, DNS/TLS, native Telegram authentication and real archive capacity/backup acceptance remain open.
