-- What a counselor expects a lead to buy, and by when. One open row per lead;
-- closed rows are kept as history. Also created on first use by
-- ensureProjectionTable() in src/lib/projectionsServer.ts.
CREATE TABLE IF NOT EXISTS crm_lead_projections (
  id INT AUTO_INCREMENT PRIMARY KEY,
  lead_id INT NOT NULL,
  employee_id INT NOT NULL,
  amount DECIMAL(15,2) NOT NULL,
  currency VARCHAR(10) NOT NULL DEFAULT 'AED',
  projected_date DATE NOT NULL,
  note VARCHAR(500) NULL,
  status ENUM('open','won','lost','cancelled') NOT NULL DEFAULT 'open',
  created_by INT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  closed_at DATETIME NULL,
  closed_by INT NULL,
  INDEX idx_lead_projection_lead (lead_id, status),
  INDEX idx_lead_projection_date (projected_date, status),
  INDEX idx_lead_projection_employee (employee_id)
);
