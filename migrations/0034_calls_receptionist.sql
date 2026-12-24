-- AI receptionist (control plane): what the automated assistant took down on a call nobody answered.
-- message is JSON from the take_message tool; empty fields mean the caller didn't say. A person decides what happens next.
ALTER TABLE calls ADD COLUMN handled_by_ai TEXT NOT NULL DEFAULT '';   -- '' | 'shared' | 'own'
ALTER TABLE calls ADD COLUMN message TEXT NOT NULL DEFAULT '{}';
ALTER TABLE calls ADD COLUMN urgent INTEGER NOT NULL DEFAULT 0;
ALTER TABLE calls ADD COLUMN ai_seconds INTEGER NOT NULL DEFAULT 0;
ALTER TABLE calls ADD COLUMN ai_cost REAL NOT NULL DEFAULT 0;           -- estimate in USD from the model's token counts
