CREATE TABLE outbox_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_type text NOT NULL,
  meeting_id uuid NOT NULL REFERENCES meetings(id),
  actor_id uuid NOT NULL REFERENCES users(id),
  subject_id uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz
);
CREATE INDEX outbox_unpublished_idx ON outbox_events(id) WHERE published_at IS NULL;
