# Demo script (about 3 minutes)

Use demo mode for a rehearsal (`?scenario=fresh`), or chain mode on Aevum for the real thing. Every number below comes from the app, nothing is staged in slides.

| Time | Show | Say |
|---|---|---|
| 0:00 | Welcome carousel | "Invoice fraud starts with one email: *we changed our bank details*. SpritePay makes that email powerless, even for an AI agent." |
| 0:15 | Create account → ConnectKit picker → Setup | "Connect a wallet, name the business. The agent gets its own key, and it can do only what I sign next." |
| 0:35 | Limits sheet → Sign | "500 per invoice, 2,000 a day, 30 days. Two transactions: an allowance and an on-chain intent. I can pause or revoke any time." |
| 0:55 | Home → **Get started** card → *Try the fraud check* → paste the fraud email | "Here is the scam email. Changed bank details, urgency, *keep this between us*, and a line aimed at the AI. All four are flagged, and the wallet in it is only a claim." |
| 1:20 | Invoices → the held one → **Review** ("Looks the same. It isn't.") | "The router has no destination parameter. It can only pay the wallet the payee registered. The two addresses look alike, and the middle is different." |
| 1:40 | Pay sheet: *Checked on the chain* | "Before I sign, the chain dry-runs the payment and names the exact wallet. The button only arms when it's the registered one." |
| 2:00 | A routine invoice from a known payee → **Paid by agent** | "Known payee, inside limits: the agent dry-runs it and pays on its own, with its own key and gas." |
| 2:20 | Receipt → **Share** | "Anyone can verify this from the chain without logging in." |
| 2:35 | Agent → Pause | "One tap and every payment needs a person again." |
| 2:45 | Explorer tab: verified contracts | "Three verified contracts on Aevum, a conformance suite that holds the app to them, and an end-to-end browser test on real contracts." |

## Before going on stage

- `npm run smoke:chain` passes on the machine you present from.
- Deployer and owner wallets have tQDAY; the owner has tUSD8.
- Vercel deployment protection is **off** for the public URL.
- A second browser profile is ready as the payee, if you show the invite live.
