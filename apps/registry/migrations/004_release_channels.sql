ALTER TABLE versions
  ADD COLUMN IF NOT EXISTS channel text NOT NULL DEFAULT 'stable'
  CHECK (channel IN ('stable', 'beta'));

UPDATE versions
SET channel = 'beta'
WHERE channel = 'stable' AND version LIKE '%-%';

CREATE INDEX IF NOT EXISTS versions_package_channel_idx
  ON versions (package_name, channel, hidden, published_at DESC);
