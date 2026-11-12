-- Keep the actor for new notifications; historic notifications deliberately remain unknown.
ALTER TABLE notifications ADD COLUMN actor_union_id text;
