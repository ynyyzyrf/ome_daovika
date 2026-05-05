CREATE TABLE IF NOT EXISTS tables (
  id VARCHAR(36) PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  columns JSON NOT NULL,
  created_by VARCHAR(255) NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `rows` (
  id VARCHAR(36) PRIMARY KEY,
  table_id VARCHAR(36) NOT NULL,
  data JSON NOT NULL,
  created_by VARCHAR(255) NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_rows_table_created (table_id, created_at),
  INDEX idx_rows_table_updated (table_id, updated_at),
  CONSTRAINT fk_rows_table_id FOREIGN KEY (table_id) REFERENCES tables (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS row_orders (
  table_id VARCHAR(36) NOT NULL,
  row_id VARCHAR(36) NOT NULL,
  position INT NOT NULL,
  PRIMARY KEY (table_id, row_id),
  INDEX idx_row_orders_table_position (table_id, position),
  CONSTRAINT fk_row_orders_table_id FOREIGN KEY (table_id) REFERENCES tables (id) ON DELETE CASCADE,
  CONSTRAINT fk_row_orders_row_id FOREIGN KEY (row_id) REFERENCES `rows` (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS table_history (
  id VARCHAR(36) PRIMARY KEY,
  table_id VARCHAR(36) NOT NULL,
  label VARCHAR(255),
  source VARCHAR(255),
  snapshot JSON NOT NULL,
  actor VARCHAR(255),
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_table_history_table_id FOREIGN KEY (table_id) REFERENCES tables (id) ON DELETE CASCADE,
  INDEX idx_table_history_created (table_id, created_at),
  INDEX idx_table_history_actor (table_id, actor, created_at),
  INDEX idx_table_history_source (table_id, source, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS user_settings (
  id VARCHAR(36) PRIMARY KEY,
  username VARCHAR(255) NOT NULL,
  role VARCHAR(50),
  permissions JSON,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY idx_username (username)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS table_members (
  id VARCHAR(36) PRIMARY KEY,
  table_id VARCHAR(36) NOT NULL,
  username VARCHAR(255) NOT NULL,
  role VARCHAR(20) NOT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY idx_table_username (table_id, username),
  INDEX idx_username (username),
  CONSTRAINT fk_table_members_table_id FOREIGN KEY (table_id) REFERENCES tables (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS table_role_policies (
  id VARCHAR(36) PRIMARY KEY,
  table_id VARCHAR(36) NOT NULL,
  role VARCHAR(20) NOT NULL,
  policy JSON NOT NULL,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY idx_table_role (table_id, role),
  CONSTRAINT fk_table_role_policies_table_id FOREIGN KEY (table_id) REFERENCES tables (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS system_users (
  username VARCHAR(255) PRIMARY KEY,
  display_name VARCHAR(255) NULL,
  first_seen_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  last_seen_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO system_users (username, display_name)
VALUES ('admin', 'admin')
ON DUPLICATE KEY UPDATE display_name = VALUES(display_name);
