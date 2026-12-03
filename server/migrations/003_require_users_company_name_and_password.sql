-- Up Migration
-- Every user has a company and a password: account creation collects both.
ALTER TABLE users ALTER COLUMN company_name SET NOT NULL;
ALTER TABLE users ALTER COLUMN password SET NOT NULL;

-- Down Migration
ALTER TABLE users ALTER COLUMN company_name DROP NOT NULL;
ALTER TABLE users ALTER COLUMN password DROP NOT NULL;
