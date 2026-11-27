-- docsmain 스키마
-- 적용 전 init-db.js 가 CREATE DATABASE 와 USE 를 수행한다.

CREATE TABLE IF NOT EXISTS users (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  username VARCHAR(64) NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  display_name VARCHAR(100) NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_users_username (username)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS folders (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  owner_user_id BIGINT UNSIGNED NOT NULL,
  parent_id BIGINT UNSIGNED NULL,
  name VARCHAR(200) NOT NULL,
  sort_order INT NOT NULL DEFAULT 0,
  deleted_at DATETIME(3) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY idx_folders_owner_parent (owner_user_id, parent_id, deleted_at),
  CONSTRAINT fk_folders_owner FOREIGN KEY (owner_user_id) REFERENCES users (id),
  CONSTRAINT fk_folders_parent FOREIGN KEY (parent_id) REFERENCES folders (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS documents (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  owner_user_id BIGINT UNSIGNED NOT NULL,
  folder_id BIGINT UNSIGNED NULL,
  title VARCHAR(300) NOT NULL,
  doc_type VARCHAR(32) NOT NULL,
  google_url VARCHAR(1000) NULL,
  google_file_id VARCHAR(128) NULL,
  storage_name VARCHAR(255) NULL,
  original_name VARCHAR(300) NULL,
  mime_type VARCHAR(150) NULL,
  file_size BIGINT UNSIGNED NULL,
  content_text LONGTEXT NULL,
  is_favorite TINYINT(1) NOT NULL DEFAULT 0,
  sort_order INT NOT NULL DEFAULT 0,
  deleted_at DATETIME(3) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY idx_documents_owner_folder (owner_user_id, folder_id, deleted_at),
  KEY idx_documents_owner_title (owner_user_id, title),
  CONSTRAINT fk_documents_owner FOREIGN KEY (owner_user_id) REFERENCES users (id),
  CONSTRAINT fk_documents_folder FOREIGN KEY (folder_id) REFERENCES folders (id),
  CONSTRAINT chk_documents_type CHECK (
    doc_type IN (
      'markdown',
      'note',
      'html',
      'google_doc',
      'google_sheet',
      'google_slide',
      'google_file',
      'pdf',
      'image',
      'file'
    )
  )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS user_settings (
  user_id BIGINT UNSIGNED NOT NULL,
  google_client_id VARCHAR(255) NULL,
  google_client_secret_enc TEXT NULL,
  google_api_key_enc TEXT NULL,
  mcp_token_enc TEXT NULL,
  mcp_token_prefix VARCHAR(16) NULL,
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (user_id),
  CONSTRAINT fk_settings_user FOREIGN KEY (user_id) REFERENCES users (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS mcp_tokens (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id BIGINT UNSIGNED NOT NULL,
  token_hash CHAR(64) NOT NULL,
  token_prefix VARCHAR(16) NOT NULL,
  label VARCHAR(100) NOT NULL DEFAULT 'default',
  last_used_at DATETIME(3) NULL,
  revoked_at DATETIME(3) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_mcp_token_hash (token_hash),
  KEY idx_mcp_user (user_id, revoked_at),
  CONSTRAINT fk_mcp_user FOREIGN KEY (user_id) REFERENCES users (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
