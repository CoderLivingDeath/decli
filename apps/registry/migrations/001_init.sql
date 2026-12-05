CREATE TABLE IF NOT EXISTS packages (
  name text PRIMARY KEY,
  description text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS versions (
  package_name text NOT NULL REFERENCES packages(name) ON DELETE CASCADE,
  version text NOT NULL,
  digest text NOT NULL,
  revision text NOT NULL,
  manifest jsonb NOT NULL,
  archive_path text NOT NULL,
  signatures jsonb NOT NULL DEFAULT '[]'::jsonb,
  published_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (package_name, version)
);

CREATE INDEX IF NOT EXISTS versions_package_published_idx
  ON versions (package_name, published_at DESC);

CREATE TABLE IF NOT EXISTS tokens (
  id bigserial PRIMARY KEY,
  name text NOT NULL,
  token_hash text NOT NULL UNIQUE,
  permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz
);
