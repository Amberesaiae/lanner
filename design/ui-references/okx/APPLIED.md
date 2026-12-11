# What SpritePay took from the OKX set, and what it left

Light scheme stays (owner's call); OKX's black ground and pink "negative" colour are not used. Marigold remains the only "look at this" colour.

| OKX pattern | Where in SpritePay | File |
|---|---|---|
| Raised lime centre action in the tab bar (DEX) | "Request" from any tab | `ui/shell.tsx` TabBar |
| "1/2 Get started" card with Skip / primary pill (09) | Home: agent gas, agent identity, first request, fraud check. Steps come from real state | `screens/Home.tsx` GetStarted |
| APY pill beside the asset name (07) | Status chip on every invoice row, id · memo under it | `screens/Home.tsx` InvoiceRow |
| Round action discs (01, 09) | Already on the balance card; the duplicate "Request" became "From email" | `screens/Home.tsx` |
| "Share this image" sheet (08) | Receipt share: a card preview, then Copy / X / WhatsApp / Email / More | `screens/Sheets.tsx` ShareSheet |
| Feature sheets that teach with a live specimen (05, 06) | Review shows the illustration for the reason it stopped (look-alike pair, recovery lock, allowance tap, paused agent) | `screens/Review.tsx` |
| Brand marks for wallets | Create-account sheet lists the wallets the picker really offers (@web3icons/react) | `ui/web3.tsx` |

Not taken: price tickers, sparklines, KOL/meme discovery, yield marketing. None of them serve paying invoices safely.
