-- #173 Personal AI Key — an Admin / Instructor's own Anthropic key, encrypted
-- with USER_SECRETS_KEY (AES-256-GCM, "v1:" + base64(iv|tag|ciphertext)), plus
-- its last four characters for display. Never sent back to a browser.
ALTER TABLE users ADD COLUMN IF NOT EXISTS ai_key_cipher TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS ai_key_last4 TEXT;
