# IDeX
## Inter-organization Data Exchange.

## Intro
We propose an application designed for convenient and safe data access.
This application allows users to create and verify their account and make requests for temporary data access via API tokens.
An authorized user approves or denies the user's request.

## Run the request-to-access demo

The organization dataset comes from `public.mta_daily_ridership` in the **MTA Daily Ridership Data: 2020 - 2025** Neon project on its `production` branch.

Add both Neon connection strings to the Git-ignored `.env` file at the repository root. Use `sslmode=verify-full` for both connections.

```dotenv
DATABASE_URL=postgresql://<account-role>:<password>@<idex-neon-host>/IDeX?sslmode=verify-full
ORG_DATABASE_URL=postgresql://<read-only-role>:<password>@<mta-neon-host>/mta_ridership?sslmode=verify-full
```

`DATABASE_URL` points to the team **IDeX** project on `main` and is used for sign-in, account creation, and password updates. `ORG_DATABASE_URL` points to the **MTA Daily Ridership** project on `production` and is used by GraphQL. Its role needs schema access and `SELECT` on `public.mta_daily_ridership`. The server loads both variables at startup.

```sh
npm ci
npm start
```

Open [IDeX on localhost](http://127.0.0.1:8000/). Use **Open requester demo** to submit a request, then use **Approver Demo** in the same browser tab to review it. Select the request, record an explanation and, on approval, choose the data and fields the requester may query. Return to **View Requests** to see the decision and open the approved request to view its token or run a GraphQL query.

The GraphQL endpoint is `http://127.0.0.1:8000/graphql`. Send the request's token in the `Authorization: Bearer` header. For example, a token whose grant includes the date and subway ridership fields can run this query.

```sh
curl http://127.0.0.1:8000/graphql \
  -H 'Content-Type: application/json' \
  -H "Authorization: Bearer ${IDEX_TOKEN}" \
  --data '{"query":"{ mtaDailyRidership { date subwaysRidership } }"}'
```

The demo links use browser session storage and temporary in-memory grants. Signed-in users submit and view requests in the IDeX Neon database. Sign in with an existing Approver account to open **Data Request Approvals**. The inbox shows unassigned requests and requests assigned to that approver. Decisions update the existing `requests.status` field from `Submitted` to `Approved` or `Declined`. Requesters can close a request to mark it `Completed` and revoke its token.

Set `REQUEST_TOKEN_KEY` in `.env` to a persistent 64-character hex secret. Generate one with `openssl rand -hex 32`. The server uses it to protect the scope and expiry stored with each signed-in approval token. Changing the key invalidates existing tokens.

For browser tests, set `ORG_DATABASE_URL` in the process environment to a disposable PostgreSQL database seeded with the [test fixture](server/sql/organization-data.sql). GitHub Actions provisions and seeds this database for each run.

## Sign in

Login checks the `users` table through `DATABASE_URL`.

Users sign in with their email. New users have no password, so set one before signing in. The script prompts for it without echoing.

```sh
npm run set-password -- someone@example.com
```

Passwords are stored as scrypt hashes. Sessions are kept in server memory and last eight hours, so restarting the server signs everyone out. A successful sign-in opens the home page. Set `COOKIE_SECURE=true` when the site is served over HTTPS.

## Create an account

**Create Account** on the login page asks for first and last name, date of birth, phone number, email, requester role, department and a password of at least 12 characters. It posts to `/auth/signup`, which adds a row to the `users` table and signs the new user in. Each email can have only one account. The database administrator assigns the Approver role.

Account creation needs the `date_of_birth` column. Run each new file in `server/migrations/` once against the database, in order. `001_add_users_date_of_birth.sql` has already been applied to the team database.
