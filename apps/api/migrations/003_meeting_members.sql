CREATE TABLE meeting_members (
  meeting_id uuid NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('host', 'participant')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (meeting_id, user_id)
);
INSERT INTO meeting_members (meeting_id, user_id, role)
SELECT id, owner_id, 'host' FROM meetings WHERE owner_id IS NOT NULL;
