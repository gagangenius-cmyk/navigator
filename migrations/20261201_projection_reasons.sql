-- Why a sales projection was lost, removed, or moved after its date passed.
-- Applied automatically on first use by ensureProjectionTable() in src/lib/projectionsServer.ts.
ALTER TABLE crm_lead_projections
  ADD COLUMN close_reason VARCHAR(100) NULL,
  ADD COLUMN close_note VARCHAR(500) NULL,
  ADD COLUMN delay_count INT NOT NULL DEFAULT 0,
  ADD COLUMN delay_reason VARCHAR(600) NULL;
