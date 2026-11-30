-- User activity: sessions, active time per day, events, blocks, forced logout and settings.
-- Safe to run more than once. The app also creates these on first use (src/lib/userActivity.ts).

CREATE TABLE IF NOT EXISTS crm_user_sessions (
   id VARCHAR(64) PRIMARY KEY,
   employee_id INT NOT NULL,
   started_at DATETIME NOT NULL,
   last_seen_at DATETIME NOT NULL,
   last_counted_at DATETIME NULL,
   active_seconds INT NOT NULL DEFAULT 0,
   ip_address VARCHAR(64) NULL,
   user_agent VARCHAR(255) NULL,
   last_path VARCHAR(255) NULL,
   ended_at DATETIME NULL,
   end_reason ENUM('logout','forced','blocked') NULL,
   ended_by INT NULL,
   INDEX idx_user_session_employee (employee_id, last_seen_at)
 ) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS crm_user_activity_days (
   employee_id INT NOT NULL,
   activity_date DATE NOT NULL,
   active_seconds INT NOT NULL DEFAULT 0,
   off_hours_seconds INT NOT NULL DEFAULT 0,
   first_seen_at DATETIME NOT NULL,
   last_seen_at DATETIME NOT NULL,
   last_counted_at DATETIME NULL,
   PRIMARY KEY (employee_id, activity_date),
   INDEX idx_user_day_date (activity_date)
 ) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS crm_user_activity_events (
   id BIGINT AUTO_INCREMENT PRIMARY KEY,
   employee_id INT NOT NULL,
   session_id VARCHAR(64) NULL,
   event VARCHAR(30) NOT NULL,
   detail VARCHAR(255) NULL,
   ip_address VARCHAR(64) NULL,
   actor_id INT NULL,
   activity_date DATE NOT NULL,
   created_at DATETIME NOT NULL,
   INDEX idx_user_event_employee (employee_id, activity_date),
   INDEX idx_user_event_date (activity_date, event)
 ) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS crm_user_blocks (
   id INT AUTO_INCREMENT PRIMARY KEY,
   employee_id INT NOT NULL,
   reason VARCHAR(255) NOT NULL,
   blocked_by INT NOT NULL,
   blocked_at DATETIME NOT NULL,
   unblocked_by INT NULL,
   unblocked_at DATETIME NULL,
   INDEX idx_user_block_employee (employee_id, unblocked_at)
 ) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS crm_user_session_cutoffs (
   employee_id INT PRIMARY KEY,
   revoked_before DATETIME NOT NULL
 ) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS crm_user_activity_settings (
   setting_key VARCHAR(40) PRIMARY KEY,
   setting_value VARCHAR(40) NOT NULL
 ) ENGINE=InnoDB;
