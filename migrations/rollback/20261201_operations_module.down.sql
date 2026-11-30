-- Removes the operations module tables and everything configured in them.
-- crm_client_documents is left in place (it belongs to the client portal).
DROP TABLE IF EXISTS crm_ops_case_history;
DROP TABLE IF EXISTS crm_ops_cases;
DROP TABLE IF EXISTS crm_ops_settings;
DROP TABLE IF EXISTS crm_ops_program_settings;
DROP TABLE IF EXISTS crm_ops_checklist_items;
DROP TABLE IF EXISTS crm_ops_checklists;
DROP TABLE IF EXISTS crm_ops_case_stages;
