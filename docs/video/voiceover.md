# Lanner demo video: voiceover script

Target length: about 3:20. Read at a calm pace (about 140 words per minute). Short sentences; pause at each full stop.
Criteria tags: UX 15, Demo 10, Docs 10, Innovation 20, Technical 15, Utility 15, Safety 15.

| Time | Visual | Narration | Criterion |
|---|---|---|---|
| 0:00-0:08 | Slide 01-title | This is Lanner. An AI agent pays your supplier invoices. But only inside limits you sign. | Innovation, UX |
| 0:08-0:24 | Slide 02-problem | Invoice fraud is simple. A scammer sends a new wallet address, and the money is gone. Address poisoning alone took more than eighty-three million dollars. Small businesses still pay bills by hand. And giving an AI agent a wallet sounds scary. | Utility |
| 0:24-0:32 | Slide 03-how | Lanner fixes this in four steps. The owner signs limits. The payee signs their wallet. The agent pays. Everyone gets a receipt. | Innovation, UX |
| 0:32-0:40 | App: home screen, Kofi & Co. | Meet Kofi and Co. This is our live demo. No login. The wallet in the demo is simulated. The real proof is on the explorer, and I will show it. | Demo, UX |
| 0:40-0:58 | App: agent limits screen | Kofi sets the rules. One thousand per invoice. Two thousand five hundred per day. An expiry date. He signs once, on-chain. He can pause or revoke the agent with one tap. | Safety, Technical |
| 0:58-1:08 | App: home, "5 held" list | Five invoices are held for Kofi. A wallet changed. A wallet differs. A recovery is pending. A new payee. One is over the limit. The agent does not guess. | Safety, UX |
| 1:08-1:22 | Split screen: owner sends invoice link / payee opens it | Now Kofi sends an invoice link to a supplier. The supplier opens it on their own phone. They register their own payout wallet, on-chain. Only they can change it later. | Innovation, Safety |
| 1:22-1:38 | Split screen: payee adds quantum-safe confirmation; owner sees "verified" | They can also add a quantum-safe confirmation. It uses ML-DSA, the new NIST standard. Our Rust code runs in the browser as WebAssembly. In this demo the on-chain anchor is simulated. On Kofi's side, the payee now shows verified. | Innovation, Technical |
| 1:38-1:52 | App: agent pays routine invoice, receipt | The agent picks a routine invoice. Known payee, signed wallet, under the limit. It pays in tUSD8. Kofi gets a receipt with an explorer link. | Demo, UX |
| 1:52-2:08 | App: over-limit or wallet-changed invoice held; owner reviews | This one is over the limit. The agent holds it. This one has a changed wallet. Held again. Kofi reads the plain reason and decides. Even if an email tells the agent to pay, it cannot go past the limits on-chain. | Safety, Demo |
| 2:08-2:26 | Explorer: three verified contracts, then tx list | Here is the proof on the Aevum testnet. Three contracts, all verified on Blockscout. Thirteen real transactions. You can see the owner set limits, the agent pay under them, and a payment land in a rotated wallet. | Demo, Technical |
| 2:26-2:40 | Slide 04-safety | So the safety model is simple. Caps and expiry. Instant pause and revoke. Hold rules for anything strange. The agent can read anything. It can only spend what you signed. | Safety |
| 2:40-2:54 | Slide 06-architecture | One Rust policy engine runs everywhere: contract checks, server, worker, and browser. About three hundred and twenty Rust tests, one hundred sixty-five frontend tests, and forty-two Foundry tests. One payment per invoice, so no double pay. | Technical, Docs |
| 2:54-3:08 | Slide 08-business | Payees use Lanner for free. Owners pay per invoice or per month. We reach them through wallets, accounting tools and hardware wallets. Next: mainnet when it is live, a KMS signer, and external audits before real money. | Utility |
| 3:08-3:20 | Slide 09-close | Lanner. Your agent pays. You stay in charge. Try it now at lanner dot nora dash gh dot workers dot dev. The code and docs are on GitHub. | UX, Docs |

Optional slide 05-pq and 07-onchain can replace or back the 1:22 and 2:08 segments if a recording fails.

Honesty rules for the narrator: say "testnet" and "simulated wallet"; never say mainnet is live, never say real money moved.
