# IDeX
## Inter-organization Data Exchange.

## Intro
We propose an application designed for convenient and safe data access.
This application allows users to create and verify their account and make requests for temporary data access via API tokens.
An authorized user approves or denies the user's request.

## Run the request-to-access demo

The organization dataset comes from `public.mta_daily_ridership` in the **MTA Daily Ridership Data: 2020 - 2025** Neon project on its `production` branch.

Put the read-only Neon role's connection string in a local `.env` file as `ORG_DATABASE_URL`, with `sslmode=verify-full` in the URL. The role needs schema access and `SELECT` on `public.mta_daily_ridership`. The server loads this file at startup.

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

The demo uses sample data and prototype requester and approver identities. Request records are kept in browser session storage. GraphQL grants and tokens live in server memory and expire at the approved time. Restarting the server invalidates tokens from previous approvals. Submit and approve a new request to get a new token.

For browser tests, set `ORG_DATABASE_URL` in the process environment to a disposable PostgreSQL database seeded with the [test fixture](server/sql/organization-data.sql). GitHub Actions provisions and seeds this database for each run.
