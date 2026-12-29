-- The line for videos of 3D scenes, ready for every company (worker/src/ops/scenes/farm.ts). Safe to run again, and older images ignore it.
ALTER TABLE IF EXISTS scene_draws ADD COLUMN IF NOT EXISTS why TEXT NOT NULL DEFAULT '';         -- one word, when it failed or was put back: lock fetch draw size send quiet start late
ALTER TABLE IF EXISTS scene_draws ADD COLUMN IF NOT EXISTS user_id TEXT NOT NULL DEFAULT '';     -- who asked, so their phone can say it is ready
ALTER TABLE IF EXISTS scene_draws ADD COLUMN IF NOT EXISTS tries INTEGER NOT NULL DEFAULT 0;     -- how often it was put back after something on our side went wrong
