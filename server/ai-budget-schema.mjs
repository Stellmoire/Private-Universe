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

// #218: independent, optional numeric cache telemetry for completed requests.
// No prompt, response, scope key or provider-side cache identifier.
export const aiCacheName='ai_budget_cache_usage';
export const aiCacheTable={
  columns:[['request_id','text'],['read_tokens','integer'],['write_tokens','integer'],['estimated_micros','integer']],
  ddl:`CREATE TABLE ai_budget_cache_usage (
    request_id TEXT PRIMARY KEY CHECK(request_id ~ '^[A-Za-z0-9_-]{1,100}$'),
    read_tokens BIGINT CHECK(read_tokens BETWEEN 0 AND 32768),
    write_tokens BIGINT CHECK(write_tokens BETWEEN 0 AND 32768),
    estimated_micros BIGINT CHECK(estimated_micros BETWEEN 0 AND 1000000000000),
    migration_rowid BIGINT UNIQUE,
    CONSTRAINT ai_cache_estimate_check CHECK(
      (read_tokens IS NOT NULL AND write_tokens IS NOT NULL AND estimated_micros IS NOT NULL)
      OR ((read_tokens IS NULL OR write_tokens IS NULL) AND estimated_micros IS NULL))
  )`
};
export const aiCacheFK='ALTER TABLE ai_budget_cache_usage ADD CONSTRAINT ai_cache_request_fk FOREIGN KEY(request_id) REFERENCES ai_budget_requests(request_id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED';
