-- Up Migration
-- Account creation collects a date of birth. Existing users have none, so the column is nullable.
ALTER TABLE users ADD COLUMN IF NOT EXISTS date_of_birth date;

-- Down Migration
ALTER TABLE users DROP COLUMN IF EXISTS date_of_birth;
