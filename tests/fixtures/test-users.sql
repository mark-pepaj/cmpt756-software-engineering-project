-- Test accounts for the browser tests. Load this only into a throwaway test database,
-- after running the migrations (npm --prefix packages run migrate -- up). Never load it into the team database.
--
-- Passwords (also used in tests/system/auth.setup.js):
--   requester@idex.test  requester-test-password
--   approver@idex.test   approver-test-password
--   other@idex.test      other-test-password   (a second requester, for checks between users)

INSERT INTO users (first_name, last_name, role, department, company_name, email, phone_number, date_of_birth, password) VALUES
    ('Test', 'Requester', 'External Requester', 'Research', 'Harborline Freight Co.', 'requester@idex.test', '555-0100', '1990-01-01',
     'scrypt$32768$8$1$88FThR56w3vlXvkHUxyURA$KlMlG3rxPYkbwlAj35zM_TsGOtNp-Hk1frzaR8GeoZkkRDEw1otzs8yzAOH-lfFoqtCA0XyquOaPcA881i0Z6Q'),
    ('Test', 'Approver', 'Approver', 'Audit', 'JFM Transportation Inc', 'approver@idex.test', '555-0101', '1985-01-01',
     'scrypt$32768$8$1$4x7jfUlYEx_-Jj-o7DXSlA$DwMSLme7aLzYvc8C6UaN7wGewoZFnBm09MBcBJn1WHOlTmsWG6pnNX9gKfK8AbPVwxxEPpIY9l9n8hGl4h0Biw'),
    ('Other', 'Requester', 'Internal Requester', 'Planning', 'JFM Transportation Inc', 'other@idex.test', '555-0102', '1992-01-01',
     'scrypt$32768$8$1$yTJ9tkifzcfP1Z2F8D9W6w$lWUt1h1MuIe0bCHgwJq1SVnuCQTbDq1Jm8o6Ae0CVpLMN88GvAcYKdYT1oZdQAMCvqw1NvFG1666Hb2GlNDKTw');
