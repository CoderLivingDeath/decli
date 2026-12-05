ALTER TABLE packages
  ADD COLUMN IF NOT EXISTS visibility text NOT NULL DEFAULT 'public'
  CHECK (visibility IN ('public', 'internal'));

ALTER TABLE versions
  ADD COLUMN IF NOT EXISTS hidden boolean NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS versions_package_visible_idx
  ON versions (package_name, hidden, published_at DESC);

CREATE TABLE IF NOT EXISTS audit_log (
  id bigserial PRIMARY KEY,
  actor_token_id bigint REFERENCES tokens(id) ON DELETE SET NULL,
  action text NOT NULL,
  package_name text NOT NULL,
  version text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS audit_log_package_idx
  ON audit_log (package_name, created_at DESC);
