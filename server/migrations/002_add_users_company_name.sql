-- Up Migration
-- The company each user works for. Account creation does not collect it yet, so the column is nullable.
ALTER TABLE users ADD COLUMN IF NOT EXISTS company_name text;

-- Internal requesters and approvers work for JFM.
UPDATE users SET company_name = 'JFM Transportation Inc'
 WHERE role IN ('Internal Requester', 'Approver');

-- Existing external requesters get made-up partner companies.
UPDATE users SET company_name = 'Harborline Freight Co.' WHERE lower(email) = 'jbieber@example.com';
UPDATE users SET company_name = 'Silverleaf Analytics LLC' WHERE lower(email) = 'mpepaj@example.com';

-- Down Migration
ALTER TABLE users DROP COLUMN IF EXISTS company_name;
