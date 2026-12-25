-- Goose wraps each direction and its version record in a transaction.

-- +goose Up
ALTER TABLE grants ADD COLUMN context_scopes text NOT NULL DEFAULT '{"server":true,"group":false,"global":false}';

CREATE TABLE ops_contexts (
  id char(36) NOT NULL PRIMARY KEY,
  owner_id char(36) NOT NULL,
  scope_type varchar(16) NOT NULL CHECK (scope_type IN ('global', 'group', 'server')),
  scope_id varchar(36) NOT NULL DEFAULT '',
  content_markdown text NOT NULL DEFAULT '',
  version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
  updated_by char(36) NOT NULL,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  UNIQUE (owner_id, scope_type, scope_id),
  FOREIGN KEY (owner_id) REFERENCES owners (id) ON DELETE CASCADE,
  FOREIGN KEY (updated_by) REFERENCES owners (id) ON DELETE RESTRICT
);
CREATE INDEX idx_ops_contexts_owner ON ops_contexts (owner_id);
CREATE INDEX idx_ops_contexts_scope ON ops_contexts (scope_type, scope_id);

CREATE TABLE ops_context_revisions (
  id char(36) NOT NULL PRIMARY KEY,
  owner_id char(36) NOT NULL,
  context_id char(36) NOT NULL,
  scope_type varchar(16) NOT NULL CHECK (scope_type IN ('global', 'group', 'server')),
  scope_id varchar(36) NOT NULL DEFAULT '',
  content_markdown text NOT NULL DEFAULT '',
  version bigint NOT NULL CHECK (version > 0),
  updated_by char(36) NOT NULL,
  created_at timestamptz NOT NULL,
  FOREIGN KEY (owner_id) REFERENCES owners (id) ON DELETE CASCADE,
  FOREIGN KEY (context_id) REFERENCES ops_contexts (id) ON DELETE CASCADE,
  FOREIGN KEY (updated_by) REFERENCES owners (id) ON DELETE RESTRICT
);
CREATE INDEX idx_ops_context_revisions_owner ON ops_context_revisions (owner_id);
CREATE INDEX idx_ops_context_revisions_context ON ops_context_revisions (context_id, version);

CREATE TABLE ops_context_proposals (
  id char(36) NOT NULL PRIMARY KEY,
  owner_id char(36) NOT NULL,
  scope_type varchar(16) NOT NULL CHECK (scope_type IN ('global', 'group', 'server')),
  scope_id varchar(36) NOT NULL DEFAULT '',
  base_version bigint NOT NULL DEFAULT 0 CHECK (base_version >= 0),
  proposed_content text NOT NULL DEFAULT '',
  diff text NOT NULL DEFAULT '',
  reason varchar(256) NOT NULL DEFAULT '',
  proposed_by char(36) NOT NULL,
  status varchar(16) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'applied', 'dismissed', 'conflict')),
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  FOREIGN KEY (owner_id) REFERENCES owners (id) ON DELETE CASCADE,
  FOREIGN KEY (proposed_by) REFERENCES owners (id) ON DELETE RESTRICT
);
CREATE INDEX idx_ops_context_proposals_owner_status ON ops_context_proposals (owner_id, status);
CREATE INDEX idx_ops_context_proposals_scope ON ops_context_proposals (scope_type, scope_id);

-- +goose Down
-- Downgrade removes all operations context content, revisions, proposals, and
-- context-sharing permissions. Restore the pre-upgrade recovery point first.
DROP TABLE ops_context_proposals;
DROP TABLE ops_context_revisions;
DROP TABLE ops_contexts;
ALTER TABLE grants DROP COLUMN context_scopes;
