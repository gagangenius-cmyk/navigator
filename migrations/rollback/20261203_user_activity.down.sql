-- Removes all activity history and blocks. Blocked users can sign in again.
DROP TABLE IF EXISTS crm_user_sessions;
DROP TABLE IF EXISTS crm_user_activity_days;
DROP TABLE IF EXISTS crm_user_activity_events;
DROP TABLE IF EXISTS crm_user_blocks;
DROP TABLE IF EXISTS crm_user_session_cutoffs;
DROP TABLE IF EXISTS crm_user_activity_settings;
