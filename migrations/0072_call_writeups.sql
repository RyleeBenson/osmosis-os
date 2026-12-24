-- Call write-ups: an answered call that rang through the company line is recorded with notice, written out and summed up.
-- Off for every line until its owner turns it on. phone_lines and calls live in the control plane (main database);
-- the IF EXISTS keeps this safe on the company schemas.
ALTER TABLE IF EXISTS phone_lines ADD COLUMN IF NOT EXISTS writeups INTEGER NOT NULL DEFAULT 0;
ALTER TABLE IF EXISTS phone_lines ADD COLUMN IF NOT EXISTS writeup_days INTEGER NOT NULL DEFAULT 30;  -- the recording is deleted after this many days; the words stay
ALTER TABLE IF EXISTS calls ADD COLUMN IF NOT EXISTS writeup TEXT NOT NULL DEFAULT '';               -- '' | declined (pressed 1) | recorded | writing | done | failed
ALTER TABLE IF EXISTS calls ADD COLUMN IF NOT EXISTS writeup_tries INTEGER NOT NULL DEFAULT 0;
ALTER TABLE IF EXISTS calls ADD COLUMN IF NOT EXISTS recording_until TEXT NOT NULL DEFAULT '';       -- UTC ISO; '' = kept until the company leaves
ALTER TABLE IF EXISTS calls ADD COLUMN IF NOT EXISTS capture_id TEXT NOT NULL DEFAULT '';            -- the job draft started from this call
