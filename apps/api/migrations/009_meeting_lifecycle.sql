ALTER TABLE meetings ADD COLUMN status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'ended'));
ALTER TABLE meetings ADD COLUMN ended_at timestamptz;
