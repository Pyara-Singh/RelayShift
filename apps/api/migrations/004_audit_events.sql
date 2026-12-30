CREATE TABLE audit_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  meeting_id uuid NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  actor_id uuid NOT NULL REFERENCES users(id),
  event_type text NOT NULL,
  subject_id uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_events_meeting_created_idx ON audit_events(meeting_id, created_at, id);
