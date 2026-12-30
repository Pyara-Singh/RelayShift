CREATE TABLE notifications (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id bigint NOT NULL UNIQUE,
  recipient_id uuid NOT NULL REFERENCES users(id),
  meeting_id uuid NOT NULL REFERENCES meetings(id),
  event_type text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  read_at timestamptz
);
CREATE INDEX notifications_recipient_created_idx ON notifications(recipient_id, created_at DESC, id DESC);
