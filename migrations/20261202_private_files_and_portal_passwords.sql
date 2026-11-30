-- Private storage for client documents, and removal of readable portal passwords.
-- Safe to run more than once. The app also creates the table on first upload (src/lib/privateFiles.ts).

CREATE TABLE IF NOT EXISTS crm_private_files (
  id CHAR(36) PRIMARY KEY,
  lead_id INT NOT NULL,
  file_name VARCHAR(255) NOT NULL,
  mime_type VARCHAR(150) NOT NULL,
  size_bytes INT NOT NULL,
  content LONGBLOB NOT NULL,
  uploaded_by_type ENUM('staff','client','link') NOT NULL,
  uploaded_by INT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_private_file_lead (lead_id)
) ENGINE=InnoDB;

-- crm_client_credentials.temporary_password is no longer written or read. Clear anything left in it.
-- The column itself is kept so a previously deployed version does not fail while the new one rolls out.
SET @has := (SELECT COUNT(*) FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'crm_client_credentials' AND column_name = 'temporary_password');
SET @sql := IF(@has > 0, 'UPDATE crm_client_credentials SET temporary_password = NULL WHERE temporary_password IS NOT NULL', 'SELECT 1');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
