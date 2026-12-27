-- Bind each public share link to one of the original SOULPRINT questionnaire modes.
-- Existing links default to the original app's standard deep mode.
ALTER TABLE share_links ADD COLUMN survey_mode TEXT NOT NULL DEFAULT 'deep'
  CHECK (survey_mode IN ('quick', 'deep'));
