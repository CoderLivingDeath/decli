CREATE TABLE IF NOT EXISTS groups (
  id bigserial PRIMARY KEY,
  name text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS group_permissions (
  group_name text NOT NULL REFERENCES groups(name) ON DELETE CASCADE,
  permission text NOT NULL CHECK (permission IN ('publish', 'admin')),
  PRIMARY KEY (group_name, permission)
);

CREATE TABLE IF NOT EXISTS token_groups (
  token_id bigint NOT NULL REFERENCES tokens(id) ON DELETE CASCADE,
  group_name text NOT NULL REFERENCES groups(name) ON DELETE CASCADE,
  PRIMARY KEY (token_id, group_name)
);

CREATE INDEX IF NOT EXISTS token_groups_group_idx ON token_groups (group_name);
