# IDeX
## Inter-organization Data Exchange.

## Intro
We propose an application designed for convenient and safe data access.
This application allows users to create and verify their account and make requests for temporary data access via API tokens.
An authorized user approves or denies the user's request.

## Run IDeX locally

The organization dataset comes from `public.mta_daily_ridership` in the **MTA Daily Ridership Data: 2020 - 2025** Neon project on its `production` branch.

Add both Neon connection strings to the Git-ignored `.env` file at the repository root. Use `sslmode=verify-full` for both connections.

```dotenv
DATABASE_URL=postgresql://<account-role>:<password>@<idex-neon-host>/IDeX?sslmode=verify-full
ORG_DATABASE_URL=postgresql://<read-only-role>:<password>@<mta-neon-host>/mta_ridership?sslmode=verify-full
REQUEST_TOKEN_KEY=<64-character hex secret shared by the team>
```

`DATABASE_URL` points to the team **IDeX** project on `main` and is used for sign-in, account creation, and password updates. `ORG_DATABASE_URL` points to the **MTA Daily Ridership** project on `production` and is used by GraphQL. Its role needs schema access and `SELECT` on `public.mta_daily_ridership`. The server loads both variables at startup.

```sh
npm --prefix packages ci
npm --prefix packages run migrate -- up
npm --prefix packages start
```

Open [IDeX on localhost](http://127.0.0.1:8000/) and sign in. The home, request, approval, and manage account pages require sign-in. Requesters submit requests on **Request Data** and track them on **View Requests**. Approvers review them on **Data Request Approvals**: select a request, record an explanation and, on approval, choose the data and fields the requester may query. The requester then opens the approved request to view its token or run a GraphQL query.

The GraphQL endpoint is `http://127.0.0.1:8000/graphql`. Send the request's token in the `Authorization: Bearer` header. For example, a token whose grant includes the date and subway ridership fields can run this query.

```sh
curl http://127.0.0.1:8000/graphql \
  -H 'Content-Type: application/json' \
  -H "Authorization: Bearer ${IDEX_TOKEN}" \
  --data '{"query":"{ mtaDailyRidership { date subwaysRidership } }"}'
```

Requests are stored in the IDeX Neon database. Sign in with an Approver account to open **Data Request Approvals**. The inbox shows unassigned requests and requests assigned to that approver. Decisions update `requests.status` from `Submitted` to `Approved` or `Declined`. Requesters can close a request to mark it `Completed` and revoke its token.

`REQUEST_TOKEN_KEY` is a 64-character hex secret. The server uses it to protect the scope and expiry stored with each approval token, and a token only works on a server with the key that created it. Since the team shares one database, everyone should use the same key: one person generates it with `openssl rand -hex 32` and shares it privately, never in the repository. Changing the key invalidates existing tokens.

## Database migrations

The database tables are defined by the numbered SQL files in `server/migrations/`, run by [node-pg-migrate](https://github.com/salsita/node-pg-migrate). Each database records the migrations it has run in its `pgmigrations` table, so `npm --prefix packages run migrate -- up` only runs new ones. To change the tables, add a new numbered file (for example `002_add_request_notes.sql`) with `-- Up Migration` and `-- Down Migration` sections; never edit a migration that has already run.

The team IDeX database was created before migrations were tracked. It has been baselined: `000_create_tables` and `001_add_users_date_of_birth` are recorded as already run.

## Tests

All test files live in `tests/`:

- `tests/unit/`: fast tests with fake databases. Run them with `npm --prefix packages test`.
- `tests/system/`: Playwright browser tests. They sign in as the test accounts once (`auth.setup.js`) and reuse the saved sessions.
- `tests/fixtures/`: test data: the organization dataset and the two test accounts.

The browser tests need a throwaway database, never the team database. GitHub Actions creates one for each run: it runs the migrations, loads `tests/fixtures/test-users.sql` and `tests/fixtures/organization-data.sql`, and sets `DATABASE_URL`, `ORG_DATABASE_URL` and a temporary `REQUEST_TOKEN_KEY`. To run them yourself, do the same against a disposable database (a temporary Neon branch works) and run `npm --prefix packages exec -- playwright install chromium` once, then `npm --prefix packages run test:system`.

## Sign in

Login checks the `users` table through `DATABASE_URL`.

Users sign in with their email. Every user has a password: account creation sets one, and a user added by hand must be given one when the row is inserted. To reset a password, run the script below. It prompts for the new password without echoing.

```sh
npm --prefix packages run set-password -- someone@example.com
```

Passwords are stored as scrypt hashes. Sessions are kept in server memory and last eight hours, so restarting the server signs everyone out. A successful sign-in opens the home page. Set `COOKIE_SECURE=true` when the site is served over HTTPS.

## Create an account

**Create Account** on the login page asks for first and last name, date of birth, phone number, email, company, department, role (Internal Requester or External Requester) and a password of at least 12 characters. Approver accounts can't be created here, and the server rejects them. Internal requesters work for JFM, so choosing that role fills in the company as JFM Transportation Inc and locks it; only external requesters type their own. The server applies the same rule, whatever the browser sends. It posts to `/auth/signup`, which adds a row to the `users` table and signs the new user in. Each email can have only one account.

**Manage Account** (in the header) shows the details given at sign-up: name, date of birth, phone number, email, company, department and role. **Edit** lets the user change their first and last names, phone number, email, department and password, and, for external requesters only, their company; **Save Changes** needs their current password (`PUT /auth/account`). A new password signs out the user's other sessions. Date of birth and role can't be changed here, and neither can the company of an internal requester or approver.

**Forgot Password** asks for an email and posts it to `/auth/forgot-password`, which answers 204 when a user has that email and 404 when none does. No reset email is sent: the page tells the user to ask an administrator, who runs `npm --prefix packages run set-password -- <email>`.

Account creation needs the `date_of_birth` and `company_name` columns, added by migrations `001_add_users_date_of_birth.sql` and `002_add_users_company_name.sql`. Migrations `003_require_users_company_name_and_password.sql` and `004_require_users_date_of_birth.sql` make the company, password and date of birth required.
