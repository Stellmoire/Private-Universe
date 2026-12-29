# #326 — lane-level shadow evidence without reuse authority

Base edb0d85b2f3e03cdfb6bdc4c28530c006fc1b76f. First eligible real #345
pair (52297232748 / 52297796168) independently verified all 14 jobs
and 12 archives, same tree c5921d7e21b7ac74b69816615f3fa86b43665ca3.
Wall 112/118s, runner 392/361s. Five lane observations match; container
host package digest differs. Whole pair correctly denies reuse.
Bounded slice: report exact differing lane/field names after all existing
source, identity, integrity and freshness checks; preserve full-check
on any mismatch and zero savings. Do not equate observed equality with
pre-execution immutable input proof. No workflow, permissions, runner,
release or production changes.

Validation: 36/36 Python CI tests, Node wrapper, syntax and full unit
317 PASS / 2 conditional SKIP / 0 FAIL, public boundary 539 files PASS.
Actual #345 replay verified all 12 archives again and returned
full-check, with only container/packages differing; other five lanes
observed_equal=true. All authorization flags false, savings zero.
