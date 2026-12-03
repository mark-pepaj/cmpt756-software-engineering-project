-- Up Migration
-- Every user has a date of birth: account creation collects one, and every existing user has been given one.
ALTER TABLE users ALTER COLUMN date_of_birth SET NOT NULL;

-- Down Migration
ALTER TABLE users ALTER COLUMN date_of_birth DROP NOT NULL;
