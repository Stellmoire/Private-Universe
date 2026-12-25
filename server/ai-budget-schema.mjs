// #203: personal-only provider-cost accounting. No transcript or credentials.
export const aiBudgetName='ai_budget_requests';
export const AI_BUDGET_MAX_ROWS=4096;
export const AI_BUDGET_MAX_MICROS=1000000000000;
export const aiBudgetTable={
  columns:[['request_id','text'],['profile_id','text'],['currency','text'],['ceiling_micros','integer'],
    ['status','text'],['actual_micros','integer'],['input_tokens','integer'],['output_tokens','integer'],['evidence_sha','text']],
  ddl:`CREATE TABLE ai_budget_requests (
    request_id TEXT PRIMARY KEY CHECK(request_id ~ '^[A-Za-z0-9_-]{1,100}$'),
    profile_id TEXT NOT NULL CHECK(profile_id ~ '^[A-Za-z0-9_-]{1,100}$'),
    currency TEXT NOT NULL CHECK(currency ~ '^[A-Z]{3}$'),
    ceiling_micros BIGINT NOT NULL CHECK(ceiling_micros BETWEEN 0 AND 1000000000000),
    status TEXT NOT NULL CHECK(status IN('pending','uncertain','completed','released','reconciled')),
    actual_micros BIGINT CHECK(actual_micros BETWEEN 0 AND 1000000000000),
    input_tokens BIGINT CHECK(input_tokens BETWEEN 1 AND 2000000),
    output_tokens BIGINT CHECK(output_tokens BETWEEN 1 AND 32768),
    evidence_sha TEXT CHECK(evidence_sha ~ '^[a-f0-9]{64}$'),
    migration_rowid BIGINT UNIQUE,
    CONSTRAINT ai_budget_outcome_check CHECK(
      (status IN('pending','uncertain','released') AND actual_micros IS NULL AND input_tokens IS NULL AND output_tokens IS NULL AND evidence_sha IS NULL)
      OR (status='completed' AND actual_micros IS NOT NULL AND actual_micros<=ceiling_micros AND input_tokens IS NOT NULL AND output_tokens IS NOT NULL AND evidence_sha IS NULL)
      OR (status='reconciled' AND actual_micros IS NOT NULL AND input_tokens IS NULL AND output_tokens IS NULL AND evidence_sha IS NOT NULL)
    )
  )`
};
