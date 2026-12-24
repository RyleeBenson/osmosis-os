-- Fixes from the independent audit of 2026-12-11 (00-hq/audits/2026-12-11-ops-independent-audit.md).
-- Postgres only (PL/pgSQL triggers): production has run on Azure Postgres since 2026-11; the D1 fallback is retired.
-- Runs on the main database, every company schema (scripts/pg-migrate-all.sh) and the demo database. Additive, and safe
-- to run twice.

-- 1. Retries never repeat a write. A client sends an Idempotency-Key with each change; the first response is kept for a
-- day and a repeat of the same key gets the same answer instead of running again (worker/src/idempotency.ts).
CREATE TABLE IF NOT EXISTS idempotency_keys (
  key TEXT NOT NULL,
  user_id TEXT NOT NULL,
  method TEXT NOT NULL,
  path TEXT NOT NULL,
  status INTEGER NOT NULL DEFAULT 0,        -- 0 while the first request is still running
  body TEXT,
  content_type TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, key)
);
CREATE INDEX IF NOT EXISTS idempotency_keys_created ON idempotency_keys(created_at);

-- 2. Sage Intacct export: one batch per request key, a fingerprint of what each exported record looked like, and the
-- confirm-import and void steps (worker/src/ops/accounting.ts).
ALTER TABLE accounting_exports ADD COLUMN IF NOT EXISTS request_key TEXT;
ALTER TABLE accounting_exports ADD COLUMN IF NOT EXISTS correction INTEGER NOT NULL DEFAULT 0;
ALTER TABLE accounting_exports ADD COLUMN IF NOT EXISTS confirmed_at TEXT;
ALTER TABLE accounting_exports ADD COLUMN IF NOT EXISTS confirmed_by TEXT;
ALTER TABLE accounting_exports ADD COLUMN IF NOT EXISTS voided_at TEXT;
ALTER TABLE accounting_exports ADD COLUMN IF NOT EXISTS voided_by TEXT;
ALTER TABLE accounting_exports ADD COLUMN IF NOT EXISTS void_reason TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS accounting_exports_request_key ON accounting_exports(request_key);
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS intacct_fp TEXT;
ALTER TABLE timesheets ADD COLUMN IF NOT EXISTS intacct_fp TEXT;

-- 3. The audit log is append-only and chained. Every new row carries chain_seq (1, 2, 3 … with no gaps), the previous
-- row's hash and its own hash, worked out here in the database, so a changed, removed or inserted-out-of-order row
-- breaks the chain (GET /api/ops/audit/verify). UPDATE, DELETE and TRUNCATE are refused by trigger for every
-- connection. A company that leaves loses its whole schema (DROP SCHEMA), which these triggers do not block.
ALTER TABLE audit ADD COLUMN IF NOT EXISTS chain_seq BIGINT;
ALTER TABLE audit ADD COLUMN IF NOT EXISTS prev_hash TEXT;
ALTER TABLE audit ADD COLUMN IF NOT EXISTS hash TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS audit_chain_seq ON audit(chain_seq);

CREATE OR REPLACE FUNCTION audit_row_hash(prev TEXT, seq BIGINT, a_at TEXT, a_user TEXT, a_actor TEXT, a_role TEXT, a_viewing TEXT, a_via TEXT, a_method TEXT, a_path TEXT, a_status BIGINT, a_area TEXT, a_record TEXT, a_summary TEXT, a_ip TEXT)
RETURNS TEXT LANGUAGE sql IMMUTABLE AS $f$
  SELECT encode(sha256(convert_to(concat_ws(chr(31), coalesce(prev, 'genesis'), seq::text, coalesce(a_at, ''), coalesce(a_user, ''), coalesce(a_actor, ''), coalesce(a_role, ''), coalesce(a_viewing, ''),
    coalesce(a_via, ''), coalesce(a_method, ''), coalesce(a_path, ''), coalesce(a_status::text, ''), coalesce(a_area, ''), coalesce(a_record, ''), coalesce(a_summary, ''), coalesce(a_ip, '')), 'UTF8')), 'hex')
$f$;

CREATE OR REPLACE FUNCTION audit_chain() RETURNS trigger LANGUAGE plpgsql SET search_path FROM CURRENT AS $f$
DECLARE last_seq BIGINT; last_hash TEXT;
BEGIN
  -- One writer at a time per audit table, so two rows never claim the same place in the chain.
  PERFORM pg_advisory_xact_lock(hashtext(TG_TABLE_SCHEMA || '.audit_chain'));
  SELECT chain_seq, hash INTO last_seq, last_hash FROM audit WHERE chain_seq IS NOT NULL ORDER BY chain_seq DESC LIMIT 1;
  NEW.chain_seq := coalesce(last_seq, 0) + 1;
  NEW.prev_hash := last_hash;
  NEW.hash := audit_row_hash(NEW.prev_hash, NEW.chain_seq, NEW.at, NEW.user_id, NEW.actor, NEW.role, NEW.viewing, NEW.via, NEW.method, NEW.path, NEW.status, NEW.area, NEW.record, NEW.summary, NEW.ip);
  RETURN NEW;
END $f$;

CREATE OR REPLACE FUNCTION audit_append_only() RETURNS trigger LANGUAGE plpgsql AS $f$
BEGIN
  RAISE EXCEPTION 'The audit log is append-only: % is not allowed on %.%', TG_OP, TG_TABLE_SCHEMA, TG_TABLE_NAME USING ERRCODE = '42501';
END $f$;

DROP TRIGGER IF EXISTS audit_chain ON audit;
CREATE TRIGGER audit_chain BEFORE INSERT ON audit FOR EACH ROW EXECUTE FUNCTION audit_chain();
DROP TRIGGER IF EXISTS audit_no_change ON audit;
CREATE TRIGGER audit_no_change BEFORE UPDATE OR DELETE ON audit FOR EACH ROW EXECUTE FUNCTION audit_append_only();
DROP TRIGGER IF EXISTS audit_no_truncate ON audit;
CREATE TRIGGER audit_no_truncate BEFORE TRUNCATE ON audit FOR EACH STATEMENT EXECUTE FUNCTION audit_append_only();

-- 4. Control-plane audit: sign-in codes asked for and used, sessions, sign-outs, memberships, invites, companies.
-- Same append-only rule and chain. Kept in the main database (public schema); actor_id and subject are plain ids, so
-- a company leaving removes its schema and accounts but this record of it stays. Rows older than 400 days may be
-- removed only by the retention job, which sets sr.audit_purge for its own transaction.
CREATE TABLE IF NOT EXISTS platform_audit (
  id BIGSERIAL PRIMARY KEY,
  at TEXT NOT NULL,
  event TEXT NOT NULL,                      -- code.requested | code.refused | code.wrong | signin | signout | membership.* | invite.* | company.*
  actor_id TEXT NOT NULL DEFAULT '',
  subject TEXT NOT NULL DEFAULT '',         -- the company, user or email hash the event is about
  detail TEXT NOT NULL DEFAULT '',
  ip TEXT NOT NULL DEFAULT '',
  chain_seq BIGINT,
  prev_hash TEXT,
  hash TEXT
);
CREATE INDEX IF NOT EXISTS platform_audit_at ON platform_audit(at);
CREATE UNIQUE INDEX IF NOT EXISTS platform_audit_chain_seq ON platform_audit(chain_seq);

CREATE OR REPLACE FUNCTION platform_audit_chain() RETURNS trigger LANGUAGE plpgsql SET search_path FROM CURRENT AS $f$
DECLARE last_seq BIGINT; last_hash TEXT;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext(TG_TABLE_SCHEMA || '.platform_audit_chain'));
  SELECT chain_seq, hash INTO last_seq, last_hash FROM platform_audit WHERE chain_seq IS NOT NULL ORDER BY chain_seq DESC LIMIT 1;
  NEW.chain_seq := coalesce(last_seq, 0) + 1;
  NEW.prev_hash := last_hash;
  NEW.hash := encode(sha256(convert_to(concat_ws(chr(31), coalesce(NEW.prev_hash, 'genesis'), NEW.chain_seq::text, NEW.at, NEW.event, NEW.actor_id, NEW.subject, NEW.detail, NEW.ip), 'UTF8')), 'hex');
  RETURN NEW;
END $f$;

CREATE OR REPLACE FUNCTION platform_audit_guard() RETURNS trigger LANGUAGE plpgsql AS $f$
BEGIN
  IF TG_OP = 'DELETE' AND current_setting('sr.audit_purge', true) = 'retention' AND OLD.at < to_char((now() - interval '400 days') AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS') THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'The platform audit log is append-only: % is not allowed', TG_OP USING ERRCODE = '42501';
END $f$;

DROP TRIGGER IF EXISTS platform_audit_chain ON platform_audit;
CREATE TRIGGER platform_audit_chain BEFORE INSERT ON platform_audit FOR EACH ROW EXECUTE FUNCTION platform_audit_chain();
DROP TRIGGER IF EXISTS platform_audit_no_change ON platform_audit;
CREATE TRIGGER platform_audit_no_change BEFORE UPDATE OR DELETE ON platform_audit FOR EACH ROW EXECUTE FUNCTION platform_audit_guard();
DROP TRIGGER IF EXISTS platform_audit_no_truncate ON platform_audit;
CREATE TRIGGER platform_audit_no_truncate BEFORE TRUNCATE ON platform_audit FOR EACH STATEMENT EXECUTE FUNCTION audit_append_only();

-- 5. Sign-in codes: a cap per email as well as per network, so rotating the network can't buy more guesses.
ALTER TABLE code_requests ADD COLUMN IF NOT EXISTS email TEXT;
CREATE INDEX IF NOT EXISTS code_requests_email ON code_requests(email, at);

-- 6. Sessions: last use, for the idle timeout and the list a person can sign out of.
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS last_seen BIGINT;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS created_at BIGINT;

-- 7. A job log entry sent twice from a phone (reply lost, queue retried) is saved once: the phone's own id per entry.
ALTER TABLE job_log ADD COLUMN IF NOT EXISTS client_id TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS job_log_client_id ON job_log(client_id);

-- 8. Test logins never carry Service Road's platform-owner flag (audit section 2: demo-owner and test-ssi-staff did).
UPDATE users SET role = 'sales' WHERE role = 'owner' AND is_test = 1;
