# Cloud parameter transport correction — #16

A live identity-only probe showed that JSON requests succeeded while empty multipart getMe returned HTTP 400. Use JSON for parameter-only hosted API requests; keep multipart for sendDocument and retain the established Local Bot API transport. Synthetic regression enforces content type and parameters, rejects multipart for cloud scalar methods, and retains exact document and readback assertions. Node 22.22.1 offline suite: 89/89 passed. Production relay acceptance remains separate; no originals transferred or removed by this code change.
