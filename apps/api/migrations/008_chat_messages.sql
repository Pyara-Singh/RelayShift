CREATE TABLE chat_messages (
  id uuid PRIMARY KEY,
  meeting_id uuid NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  sender_id uuid NOT NULL REFERENCES users(id),
  body varchar(500) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX chat_messages_meeting_created_idx ON chat_messages(meeting_id, created_at DESC, id DESC);
