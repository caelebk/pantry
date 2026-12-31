PRAGMA foreign_keys = ON;
ALTER TABLE ai_provider_configs
  ADD COLUMN vision_support TEXT NOT NULL DEFAULT 'unknown'
  CHECK (vision_support IN ('yes', 'no', 'unknown'));
