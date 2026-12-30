# #326 — bounded relay identity diagnostics

Base: 1ca2d0f12a6d27f06af2ca7bb64ea39b148e267f. Branch: fix/326-relay-identity-diagnostics.
Before: the startup identity request collapsed distinct failures into one generic error; the specific cause of the held deployment is not established. Scope: fixed error categories for the identity request only. No fallback, retries, authentication relaxation, changed retention or deployment permission.
After: transport, HTTP, invalid framing, invalid JSON and mismatched identity are distinguished without response content, URL, credentials or raw exception. Non-identity failure contract unchanged.
Evidence: three added diagnostic tests failed on the original code (local Node 24); 7/7 passed after the change. Node 22.22.1 focused relay/import/encrypted-relay tests 15/15 PASS, syntax and diff check PASS. Hosted CI and live acceptance separate; existing forward HOLD unresolved. No production changes or secret handling.
