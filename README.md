# IDeX
## Inter-organization Data Exchange.

## Intro
We propose an application designed for convenient and safe data access.
This application allows users to create and verify their account and make requests for temporary data access via API tokens.
An authorized user approves or denies the user's request.

## Run the request-to-access demo

Run [the organization schema and seed script](server/sql/organization-data.sql) in the Neon SQL Editor on your demo branch. It creates the `organization_data` schema and seeds all seven GraphQL datasets.

Use a dedicated Neon database role for the API. Grant it `USAGE` on the `organization_data` schema and `SELECT` on its tables. Put that role's Neon connection string in a local `.env` file as `ORG_DATABASE_URL`, with `sslmode=verify-full` in the URL. The Node server uses the connection string to query the approved fields.

```sh
npm ci
node --env-file=.env server/index.js
```

Open [IDeX on localhost](http://127.0.0.1:8000/). Use **Open requester demo** to submit a request, then use **Approver Demo** in the same browser tab to review it. Select the request, record an explanation and, on approval, choose the data and fields the requester may query. Return to **View Requests** to see the decision and open the approved request to view its token or run a GraphQL query.

The GraphQL endpoint is `http://127.0.0.1:8000/graphql`. Send the request's token in the `Authorization: Bearer` header. For example, a token whose grant includes the `count` field on `supportTickets` can run this query.

```sh
curl http://127.0.0.1:8000/graphql \
  -H 'Content-Type: application/json' \
  -H "Authorization: Bearer ${IDEX_TOKEN}" \
  --data '{"query":"{ supportTickets { count } }"}'
```

The demo uses sample data and prototype requester and approver identities. Request records are kept in browser session storage. GraphQL grants and tokens live in server memory and expire at the approved time. Restarting the server invalidates tokens from previous approvals. Submit and approve a new request to get a new token.

For browser tests, set `ORG_DATABASE_URL` in the process environment to a seeded test database before running `npm run test:system`. GitHub Actions provisions a disposable PostgreSQL database and applies the same seed script.

## Sign in

Login checks the `users` table in the team's Neon Postgres database. Put the connection string in a `.env` file at the repository root, which git ignores. `npm start` loads it.

```sh
DATABASE_URL=postgresql://...
```

Users sign in with their email. New users have no password, so set one before signing in. The script prompts for it without echoing.

```sh
npm run set-password -- someone@example.com
```

Passwords are stored as scrypt hashes. Sessions are kept in server memory and last eight hours, so restarting the server signs everyone out. A successful sign-in opens the home page. Set `COOKIE_SECURE=true` when the site is served over HTTPS.

## Create an account

**Create Account** on the login page asks for first and last name, date of birth, phone number, email, role (Internal Requester, External Requester or Approver), department and a password of at least 12 characters. It posts to `/auth/signup`, which adds a row to the `users` table and signs the new user in. Each email can have only one account.

Account creation needs the `date_of_birth` column. Run each new file in `server/migrations/` once against the database, in order. `001_add_users_date_of_birth.sql` has already been applied to the team database.
