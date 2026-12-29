-- How many sign-ups reach each step, by day and by where they came from (worker/src/signup-counts.ts). Main database only.
-- Nothing here says who, which company, or what anybody typed.
CREATE TABLE IF NOT EXISTS signup_counts (
  day TEXT NOT NULL,
  step TEXT NOT NULL,                                -- email | code | workspace | first | prompt | tool
  src TEXT NOT NULL,                                 -- prompts (the prompt library) | demo | other
  n INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, step, src)
);
-- What a new workspace has already been counted for, so each is counted once. A row goes when all three have happened, or after 60 days.
CREATE TABLE IF NOT EXISTS signup_waiting (
  company_id TEXT PRIMARY KEY,                       -- or the sign-up request's id, until its workspace is made
  src TEXT NOT NULL,
  first INTEGER NOT NULL DEFAULT 0,
  prompt INTEGER NOT NULL DEFAULT 0,
  tool INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
