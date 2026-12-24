-- Same Idempotency-Key, different body: refused with 422 instead of replaying the first answer (audit 2026-12-11
-- leftover). A fingerprint of the first request's body is kept with the key. Null for uploads (multipart boundaries
-- change between retries) and for keys stored before this column, which are never compared.
ALTER TABLE idempotency_keys ADD COLUMN IF NOT EXISTS body_hash TEXT;
