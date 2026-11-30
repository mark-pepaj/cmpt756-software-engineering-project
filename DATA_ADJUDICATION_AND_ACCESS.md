# Data adjudication and access

This branch connects the existing data request flow to approver review and temporary GraphQL access. It follows the shared adjudication and access use case diagram and the incoming requests, adjudication, token issuance, data access, and token expiration sequence diagrams.

## Approval workflow

- Replaced the hardcoded approval screen with a filterable inbox backed by the shared request service. The inbox includes requests submitted from the requester demo in the same browser tab.
- Added approver checks, request details, potential PII flags, and approval and denial forms. Both decisions require an explanation. Approvals also require a PII determination, a dataset, permitted fields, and an access duration.
- Added decision records and requester notifications. The requester home page links to recent decisions, and request details show the approver's explanation.

## GraphQL access

- Added a Node.js server, a shared dataset catalog, and synthetic organization data. The server issues a bearer token tied to the request, requester, approved dataset and fields, PII permission, and expiration.
- Added owner checks for token retrieval and scope checks for GraphQL selections. Closing a request revokes its grant, and the expiration scheduler deactivates expired grants.
- Added a query form to approved request details and wired the existing close-request flow to the access service.

## Demo entry points and setup

- Added requester and approver links on the login page and an approver link on the requester home page.
- Added Node dependencies and scripts, ignored the local `node_modules/` directory, and documented setup and a sample GraphQL query in `README.md`.
- The demo uses prototype identities, browser session storage for requests, and in-memory server grants. Restarting the server clears issued grants. The request text PII flag uses a keyword heuristic, supplemented by field-level PII checks.

## Verification

- Run `npm ci` and `npm test` for the adjudication and access unit tests and the GraphQL HTTP integration test.
- Run `npx playwright install chromium` and `npm run test:system` for the browser suite. It starts the local Node server and exercises the approval, denial, and token revocation flows.
- GitHub Actions runs these checks on pushes and pull requests and retains browser diagnostics on failure.
