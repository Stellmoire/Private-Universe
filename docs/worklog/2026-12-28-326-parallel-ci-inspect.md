# #326 — lightweight multi-lane receipt inspection

Base 14a227d1bfea0774764280e0c619cb161775c4f9. Replaces manual diagnostic
acquisition with one read-only command using the existing authorized GitHub CLI;
no additional workflow, permission, runner or production service. Preserve
the legacy fail-closed reuse boundary. Test exact lane and step coverage,
attempt drift, missing and corrupt artifacts, divergent source and strict
Git object/lock/workflow binding.

Actual #335 PR 52273944753 and main 52274488694 both verified through the new
inspector, all seven jobs and six artifact receipts. Same tree
da953e1d50bf29192387599f1df4e8503bd95d0b. PR 113s wall; main 215s wall.
Extended-browser setup variability explained by FFmpeg apt installation:
14s on PR vs 118s on main, browser tests 59s vs 57s. Do not remove tests or
add infrastructure to compensate for transient package installation latency.

Refreshed #330 and #332 on the new base, actual runs 52274823879 and
52274830500 verified, wall 133s and 129s respectively, exact tested Git
objects and six artifacts each. No reuse, host changes, or deployment authorized.
