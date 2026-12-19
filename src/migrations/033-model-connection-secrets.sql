ALTER TABLE model_connections ADD COLUMN secret_ciphertext TEXT NOT NULL DEFAULT '';
ALTER TABLE model_connections ADD COLUMN secret_preview TEXT NOT NULL DEFAULT '';

PRAGMA user_version = 33;
