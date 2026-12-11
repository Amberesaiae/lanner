# Privacy: what Lanner stores, where, and who can read it

Lanner is a testnet prototype. This note says what the code actually does, so you can check it.

## On-chain (public, permanent)
Payee registrations, wallet changes, agent limits (intents), and payments are Aevum transactions. Anyone can read them on the explorer. An invoice is identified on-chain by its id (for example `INV-1002`) turned into 32 bytes. **Do not put names, emails or other personal data in invoice ids.** Public receipts show only what is on-chain: payer, payee wallet, amount, invoice id, time.

## Demo mode (default on the live site)
Everything stays in your browser (`localStorage`): the simulated ledger, your invoices and your business name. Nothing is sent to a server except the policy checks below. Clearing site data removes it.

## Signed-in (chain mode, server)
Stored in Postgres, keyed by your wallet address: business name, agent address, and your invoices (payee name, memo, amount, due date, wallet). Also a sign-in nonce table, an audit log (who did what, when) and agent run records. The server sets one HMAC-signed session cookie (`sp_session`, HttpOnly). Only you (signed in with that wallet) can read or change your business data; the audit log is written by the server.

## Policy API and audit log (Cloudflare Worker)
`/api/decide` and `/api/router-guard` receive the rule inputs (amounts, times, wallet addresses, the payee's change history) and return a decision. Each call is appended to a hash-chained audit log in Cloudflare D1. The log does not include names, memos or emails. `GET /api/audit` is readable by anyone who can reach the Worker. Do not send real customer data to the demo.

## Email intake
If enabled, the pasted invoice text is sent to the configured model provider to draft an invoice (the app's rules run first). The text is not stored by Lanner. Do not paste real customer emails into the demo deployment.

## Never stored
Private keys and seed phrases (the browser wallet signs; the agent key lives in the server's secret store, never in the database or logs), card data, and email addresses. Client error reports (`/api/report`) carry a message, stack and path only: no cookies and no wallet data.

## Your control
Demo data: clear site data. Server data: ask the operator to delete your business rows (on-chain records cannot be deleted).
