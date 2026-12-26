-- Follow-up quick picks: a follow-up can be due at a time of day, and repeat.
-- due_time '' = the morning reminder as before; 'HH:MM' = remind at that local time (the 15-minute job sends it).
-- repeat_every '' = once; '12h', '24h', '1d', '7d', '14d' = when it is marked done, the next one is made one gap later.
ALTER TABLE tasks ADD COLUMN due_time TEXT NOT NULL DEFAULT '';
ALTER TABLE tasks ADD COLUMN repeat_every TEXT NOT NULL DEFAULT '';
