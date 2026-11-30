-- Operations module: configurable stages, checklists per program, assignment settings, cases and history.
-- Safe to run more than once. The app also creates these on first use (src/lib/opsCases.ts) and then
-- loads the starting stages and checklists if the tables are empty; keep the two definitions the same.
-- Client documents stay in the existing crm_client_documents table, shared with the client portal.

CREATE TABLE IF NOT EXISTS crm_ops_case_stages (
   id INT AUTO_INCREMENT PRIMARY KEY,
   name VARCHAR(100) NOT NULL,
   sort_order INT NOT NULL DEFAULT 0,
   color VARCHAR(20) NOT NULL DEFAULT 'gray',
   category ENUM('open','submitted','outcome') NOT NULL DEFAULT 'open',
   is_initial TINYINT(1) NOT NULL DEFAULT 0,
   auto_rule ENUM('docs_pending','docs_partial','docs_complete') NULL,
   requires_documents TINYINT(1) NOT NULL DEFAULT 0,
   is_active TINYINT(1) NOT NULL DEFAULT 1,
   UNIQUE KEY uq_ops_stage_name (name)
 ) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS crm_ops_checklists (
   id INT AUTO_INCREMENT PRIMARY KEY,
   name VARCHAR(150) NOT NULL,
   is_default TINYINT(1) NOT NULL DEFAULT 0,
   is_active TINYINT(1) NOT NULL DEFAULT 1,
   created_by INT NULL,
   created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
   updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
   UNIQUE KEY uq_ops_checklist_name (name)
 ) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS crm_ops_checklist_items (
   id INT AUTO_INCREMENT PRIMARY KEY,
   checklist_id INT NOT NULL,
   item_key VARCHAR(100) NOT NULL,
   label VARCHAR(255) NOT NULL,
   mandatory TINYINT(1) NOT NULL DEFAULT 1,
   accepted_formats VARCHAR(255) NOT NULL DEFAULT 'PDF, JPG, PNG',
   sort_order INT NOT NULL DEFAULT 0,
   UNIQUE KEY uq_ops_item (checklist_id, item_key),
   CONSTRAINT fk_ops_item_checklist FOREIGN KEY (checklist_id) REFERENCES crm_ops_checklists(id) ON DELETE CASCADE
 ) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS crm_ops_program_settings (
   service_id INT PRIMARY KEY,
   checklist_id INT NULL,
   ops_owner_id INT NULL,
   updated_by INT NULL,
   updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
   INDEX idx_ops_program_checklist (checklist_id),
   CONSTRAINT fk_ops_program_checklist FOREIGN KEY (checklist_id) REFERENCES crm_ops_checklists(id) ON DELETE SET NULL
 ) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS crm_ops_settings (
   setting_key VARCHAR(60) PRIMARY KEY,
   setting_value VARCHAR(500) NOT NULL
 ) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS crm_ops_cases (
   id INT AUTO_INCREMENT PRIMARY KEY,
   opportunity_id INT NOT NULL,
   lead_id INT NOT NULL,
   stage_id INT NOT NULL,
   assigned_ops_id INT NULL,
   stage_changed_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
   created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
   updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
   UNIQUE KEY uq_ops_case_opportunity (opportunity_id),
   INDEX idx_ops_case_lead (lead_id),
   INDEX idx_ops_case_owner (assigned_ops_id),
   CONSTRAINT fk_ops_case_stage FOREIGN KEY (stage_id) REFERENCES crm_ops_case_stages(id)
 ) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS crm_ops_case_history (
   id INT AUTO_INCREMENT PRIMARY KEY,
   case_id INT NOT NULL,
   action VARCHAR(30) NOT NULL,
   from_value VARCHAR(150) NULL,
   to_value VARCHAR(150) NULL,
   note TEXT NULL,
   changed_by INT NULL,
   created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
   INDEX idx_ops_history_case (case_id, id),
   CONSTRAINT fk_ops_history_case FOREIGN KEY (case_id) REFERENCES crm_ops_cases(id) ON DELETE CASCADE
 ) ENGINE=InnoDB;
