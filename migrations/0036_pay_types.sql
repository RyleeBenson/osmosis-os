-- Pay types (Mac app review finding 13, Rylee 2026-12-05): timesheets assumed everyone is hourly. Each person is now
-- paid by the hour, a salary, a day rate or per job. pay_rates.rate means: hourly $ an hour, salary $ a year,
-- day $ a day worked, job $ a job. Hours are optional for anyone who is not hourly, and they earn no overtime here.
ALTER TABLE pay_rates ADD COLUMN pay_type TEXT NOT NULL DEFAULT 'hourly';
-- Sample data only: show the other pay types on the people a field company would pay that way.
UPDATE pay_rates SET pay_type='salary', rate=92000 WHERE sample=1 AND person_id IN (SELECT id FROM people WHERE sample=1 AND position LIKE '%upervisor%');
UPDATE pay_rates SET pay_type='day', rate=520 WHERE sample=1 AND person_id IN (SELECT id FROM people WHERE sample=1 AND position LIKE 'Picker%');
