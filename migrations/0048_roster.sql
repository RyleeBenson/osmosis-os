-- Rostering at scale (large-project companies). A person's time on a project can run on a rotation (for example
-- 14 days on, 7 off, counted from rot_start), start with mobilization days (travel, orientation) and end with
-- demobilization days. Those days hold the person for the project but do not count against what a shift needs.
-- note keeps the reason when a planner rosters someone past the fatigue limit.
ALTER TABLE project_crew ADD COLUMN rot_on INTEGER NOT NULL DEFAULT 0;
ALTER TABLE project_crew ADD COLUMN rot_off INTEGER NOT NULL DEFAULT 0;
ALTER TABLE project_crew ADD COLUMN rot_start TEXT NOT NULL DEFAULT '';
ALTER TABLE project_crew ADD COLUMN mob_days INTEGER NOT NULL DEFAULT 0;
ALTER TABLE project_crew ADD COLUMN demob_days INTEGER NOT NULL DEFAULT 0;
ALTER TABLE project_crew ADD COLUMN note TEXT NOT NULL DEFAULT '';
CREATE INDEX IF NOT EXISTS project_crew_dates ON project_crew(start_date, end_date);
