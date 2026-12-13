-- Additive extension to guarded HomeNotes schema 7. No user data is
-- rewritten. This table contains no note copies and is deliberately absent
-- from .hnbak. Scope is allocated on first use by a sync-aware client.
CREATE TABLE IF NOT EXISTS device_sync_state (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  scope TEXT NOT NULL UNIQUE CHECK(length(scope) = 64),
  stamp TEXT NOT NULL CHECK(length(stamp) = 32),
  total INTEGER NOT NULL CHECK(total >= 0)
);

-- Restore replaces users (including in Node), even when their numeric ids
-- are reused. Discard the old identity even if a legacy connection has
-- foreign_keys=off, and also when the username or user id changes.
CREATE TRIGGER IF NOT EXISTS device_sync_user_delete AFTER DELETE ON users
BEGIN
  DELETE FROM device_sync_state WHERE user_id = OLD.id;
END;
CREATE TRIGGER IF NOT EXISTS device_sync_user_update AFTER UPDATE OF username,id ON users
WHEN OLD.username IS NOT NEW.username OR OLD.id IS NOT NEW.id
BEGIN
  DELETE FROM device_sync_state WHERE user_id = OLD.id;
END;

-- All note-changing SQL paths, including Node rollback, trash, purge, moves
-- and restores, participate in the same SQLite transaction as this stamp.
-- Timestamp/revision alone cannot detect all these changes. COUNT is seeded
-- once per account. Status checks never need to rescan all note bodies.
CREATE TRIGGER IF NOT EXISTS device_sync_note_insert AFTER INSERT ON notes
BEGIN
  UPDATE device_sync_state SET stamp=lower(hex(randomblob(16))), total=total+1
    WHERE user_id=NEW.user_id;
END;
CREATE TRIGGER IF NOT EXISTS device_sync_note_delete AFTER DELETE ON notes
BEGIN
  UPDATE device_sync_state SET stamp=lower(hex(randomblob(16))), total=total-1
    WHERE user_id=OLD.user_id;
END;
CREATE TRIGGER IF NOT EXISTS device_sync_note_update AFTER UPDATE ON notes
BEGIN
  UPDATE device_sync_state SET stamp=lower(hex(randomblob(16))),
    total=total+(user_id IS NEW.user_id)-(user_id IS OLD.user_id)
    WHERE user_id IN (OLD.user_id,NEW.user_id);
END;
CREATE TRIGGER IF NOT EXISTS device_sync_tag_insert AFTER INSERT ON note_tags
BEGIN
  UPDATE device_sync_state SET stamp=lower(hex(randomblob(16)))
    WHERE user_id=(SELECT user_id FROM notes WHERE id=NEW.note_id);
END;
CREATE TRIGGER IF NOT EXISTS device_sync_tag_delete AFTER DELETE ON note_tags
BEGIN
  UPDATE device_sync_state SET stamp=lower(hex(randomblob(16)))
    WHERE user_id=(SELECT user_id FROM notes WHERE id=OLD.note_id);
END;
CREATE TRIGGER IF NOT EXISTS device_sync_tag_update AFTER UPDATE ON note_tags
BEGIN
  UPDATE device_sync_state SET stamp=lower(hex(randomblob(16)))
    WHERE user_id IN (SELECT user_id FROM notes WHERE id IN (OLD.note_id,NEW.note_id));
END;
CREATE TRIGGER IF NOT EXISTS device_sync_tag_name AFTER UPDATE OF name ON tags
BEGIN
  UPDATE device_sync_state SET stamp=lower(hex(randomblob(16)))
    WHERE user_id IN (SELECT n.user_id FROM notes n JOIN note_tags t ON t.note_id=n.id WHERE t.tag_id=NEW.id);
END;
