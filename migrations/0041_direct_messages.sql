-- Chat between people (Mac app review finding 5a): a conversation is a channel with named members instead of roles.
-- kind 'channel' = seen by roles (as before); 'dm' = two people; 'group' = three or more, with a name.
ALTER TABLE channels ADD COLUMN kind TEXT NOT NULL DEFAULT 'channel';
ALTER TABLE channels ADD COLUMN members TEXT NOT NULL DEFAULT '[]';
