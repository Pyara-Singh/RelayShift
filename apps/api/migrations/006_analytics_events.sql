CREATE TABLE analytics_events (
  event_id bigint PRIMARY KEY,
  event_type text NOT NULL,
  meeting_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  subject_id uuid,
  occurred_at timestamptz NOT NULL,
  processed_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX analytics_events_type_occurred_idx ON analytics_events(event_type, occurred_at);
