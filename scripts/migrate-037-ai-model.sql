-- AI Model (#176): the model a person with a Personal AI Key picked for
-- "สร้างด้วย AI"; NULL = the system default.
ALTER TABLE users ADD COLUMN IF NOT EXISTS ai_model TEXT;
