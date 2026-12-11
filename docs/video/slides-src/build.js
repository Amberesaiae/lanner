// Generates slide HTML files and renders them to ../slides/*.png (1920x1080).
const fs=require('fs'),path=require('path');
const ART='../../../frontend/public/art/';
const css=`@import url('https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,500;12..96,800&family=Instrument+Sans:wght@400;500;600&family=Geist+Mono:wght@400;500&display=swap');
*{box-sizing:border-box;margin:0;padding:0}
body{width:1920px;height:1080px;overflow:hidden;background:#fff;color:#111;font-family:'Instrument Sans',sans-serif;position:relative}
.pad{position:absolute;inset:110px 140px}
h1,h2{font-family:'Bricolage Grotesque';font-weight:800;letter-spacing:-0.045em;line-height:.92}
h2{font-size:104px;max-width:1400px}
.k{font-family:'Geist Mono';font-size:24px;letter-spacing:.08em;text-transform:uppercase;color:#6b6b66;margin-bottom:36px}
.mono{font-family:'Geist Mono'}
.lead{font-size:38px;line-height:1.3;color:#333;max-width:1100px;margin-top:36px}
.foot{position:absolute;left:140px;right:140px;bottom:60px;display:flex;justify-content:space-between;font-family:'Geist Mono';font-size:20px;color:#8a8a84;border-top:2px solid #e6e6e1;padding-top:20px}
.y{background:#f5c518}.hl{box-shadow:inset 0 -.32em 0 #f5c518}
`;
const foot=(n)=>`<div class="foot"><span>LANNER</span><span>${n} / 09</span></div>`;
const S={};
S['01-title']=`<body class="y"><div class="pad">
<div class="k" style="color:#111">Aevum Testnet &middot; chain 44005</div>
<h1 style="font-size:260px">Lanner</h1>
<p style="font-family:'Bricolage Grotesque';font-weight:500;font-size:72px;letter-spacing:-.03em;line-height:1.05;margin-top:40px;max-width:1000px">Let an AI agent pay your supplier invoices. Only inside limits you sign.</p>
</div><img src="${ART}lanner-falcon.png" style="position:absolute;right:140px;top:250px;height:460px;border-radius:56px">
<div class="foot" style="color:#111;border-color:#111"><span>lanner.nora-gh.workers.dev</span><span>01 / 09</span></div></body>`;
S['02-problem']=`<body><div class="pad">
<div class="k">The problem</div>
<h2>One changed wallet address, and the money is gone.</h2>
<div style="display:flex;gap:80px;margin-top:90px">
 <div style="flex:1;border-top:6px solid #111;padding-top:28px"><div style="font-family:'Bricolage Grotesque';font-weight:800;font-size:110px;letter-spacing:-.04em">$83.8M</div><p style="font-size:28px;color:#444;margin-top:12px;line-height:1.35">lost, at minimum, to address poisoning, Jul 2022 to Jun 2024. Attackers favour stablecoins.<br><span class="mono" style="font-size:18px;color:#8a8a84">Tsuchiya et al., USENIX Security 2025</span></p></div>
 <div style="flex:1;border-top:6px solid #111;padding-top:28px"><div style="font-family:'Bricolage Grotesque';font-weight:800;font-size:110px;letter-spacing:-.04em">$55.5B</div><p style="font-size:28px;color:#444;margin-top:12px;line-height:1.35">reported exposed to business email compromise, Oct 2013 to Dec 2023. "Please pay our new account."<br><span class="mono" style="font-size:18px;color:#8a8a84">FBI IC3 PSA I-091124-PSA</span></p></div>
 <div style="flex:1;border-top:6px solid #f5c518;padding-top:28px"><div style="font-family:'Bricolage Grotesque';font-weight:800;font-size:110px;letter-spacing:-.04em">0</div><p style="font-size:28px;color:#444;margin-top:12px;line-height:1.35">payee checks for stablecoin payments. Banks in the EU must verify the payee since Oct 2025.</p></div>
</div>
<p class="lead" style="margin-top:70px">Giving an AI agent the wallet sounds faster, and scarier.</p>
</div><img src="${ART}empty-held-payment.png" style="position:absolute;right:150px;bottom:100px;height:200px">${foot('02')}</body>`;
const box=(t,s,dark)=>`<div style="flex:1;background:${dark?'#111':'#f3f3f0'};color:${dark?'#fff':'#111'};border-radius:28px;padding:40px 36px;height:330px;display:flex;flex-direction:column;justify-content:space-between"><div style="font-family:'Bricolage Grotesque';font-weight:800;font-size:48px;letter-spacing:-.03em;line-height:1">${t}</div><div style="font-size:25px;line-height:1.35;opacity:.8">${s}</div></div>`;
const arr=`<div style="width:70px;display:flex;align-items:center;justify-content:center"><svg width="56" height="24"><path d="M0 12h46M36 2l12 10-12 10" stroke="#111" stroke-width="4" fill="none"/></svg></div>`;
S['03-how']=`<body><div class="pad">
<div class="k">How it works</div>
<h2>Four steps, checked on-chain.</h2>
<div style="display:flex;margin-top:110px">
${box('1&nbsp;Owner signs limits','Per-invoice cap, daily cap, expiry. Pause or revoke any time.')}${arr}
${box('2&nbsp;Payee signs wallet','The supplier registers their own payout wallet from an invoice link.')}${arr}
${box('3&nbsp;Agent pays','Routine invoices go through. Anything odd is held for a person.',true)}${arr}
${box('4&nbsp;Public receipt','Every payment links to the block explorer.')}
</div>
<div style="display:flex;margin-top:28px;font-family:'Geist Mono';font-size:22px;color:#6b6b66"><div style="flex:1">SpritePayRouter</div><div style="width:70px"></div><div style="flex:1">PayeeRegistry</div><div style="width:70px"></div><div style="flex:1">IdentityRegistry &middot; agent</div><div style="width:70px"></div><div style="flex:1">explorer-test.qday.info</div></div>
</div><img src="${ART}success-agent-approved.png" style="position:absolute;right:150px;top:40px;height:310px">${foot('03')}</body>`;
const row=(a,b)=>`<div style="display:flex;border-top:2px solid #e6e6e1;padding:18px 0"><div style="width:440px;font-family:'Bricolage Grotesque';font-weight:800;font-size:40px;letter-spacing:-.03em">${a}</div><div style="flex:1;font-size:30px;color:#333;line-height:1.35">${b}</div></div>`;
S['04-safety']=`<body><div class="pad" style="right:760px">
<div class="k">Safety and controls</div>
<h2 style="font-size:76px">The agent can read anything. It can only spend what you signed.</h2>
<div style="margin-top:60px">
${row('Caps and expiry','1,000 per invoice, 2,500 per day in the demo. Enforced by the contract.')}
${row('Pause and revoke','One tap. Takes effect on-chain at once.')}
${row('Hold rules','Wallet changed, wallet differs, recovery pending, new payee, over limit: held for you.')}
${row('Prompt injection','A fake invoice email cannot raise a limit or swap a wallet.')}
</div></div>
<div style="position:absolute;right:0;top:0;bottom:0;width:640px;background:#f3f3f0;display:flex;align-items:center;justify-content:center"><img src="shots/home.png" style="height:880px;border-radius:44px;box-shadow:0 30px 80px rgba(0,0,0,.18)"></div>
<div class="foot" style="right:780px"><span>LANNER</span><span>04 / 09</span></div></body>`;
S['05-pq']=`<body style="background:#111;color:#fff"><div class="pad">
<div class="k" style="color:#9a9a94">Quantum-safe payee proof</div>
<h2>The supplier proves where to be paid, with a post-quantum signature.</h2>
<div style="display:flex;gap:60px;margin-top:100px">
<div style="flex:1;border-top:4px solid #f5c518;padding-top:24px"><div class="mono" style="font-size:44px">ML-DSA-65</div><p style="font-size:28px;opacity:.75;margin-top:14px">NIST FIPS 204 signature</p></div>
<div style="flex:1;border-top:4px solid #fff;padding-top:24px"><div class="mono" style="font-size:44px">Rust &rarr; WASM</div><p style="font-size:28px;opacity:.75;margin-top:14px">Signed and verified in the browser</p></div>
<div style="flex:1;border-top:4px solid #fff;padding-top:24px"><div class="mono" style="font-size:44px">PayeeProofs</div><p style="font-size:28px;opacity:.75;margin-top:14px">Contract written and tested. Not deployed; the demo simulates the anchor.</p></div>
</div>
<p class="lead" style="color:#cfcfca;margin-top:80px">Funds still move under ECDSA. Quantum-safe applies to the payee's proof.</p>
</div><img src="${ART}success-registered.png" style="position:absolute;right:140px;top:110px;height:340px"><div class="foot" style="border-color:#333"><span>LANNER</span><span>05 / 09</span></div></body>`;
const stat=(n,l)=>`<div style="flex:1"><div style="font-family:'Bricolage Grotesque';font-weight:800;font-size:150px;letter-spacing:-.05em;line-height:1">${n}</div><div style="font-size:28px;color:#444;margin-top:10px">${l}</div></div>`;
S['06-architecture']=`<body><div class="pad">
<div class="k">Architecture</div>
<h2>One Rust policy engine, everywhere it matters.</h2>
<div style="display:flex;gap:18px;margin-top:70px;font-family:'Geist Mono';font-size:26px">
${['Contract checks','Axum server','Cloudflare Worker','Browser (WASM)'].map((x,i)=>`<div style="flex:1;padding:26px;border-radius:20px;${i==0?'background:#f5c518':'background:#f3f3f0'}">${x}</div>`).join('')}
</div>
<div style="display:flex;gap:40px;margin-top:80px">${stat('14+','Rust crates')}${stat('~320','Rust tests')}${stat('165','frontend tests')}${stat('42','Foundry tests')}</div>
<p class="lead" style="margin-top:50px;max-width:1640px;font-size:30px">One payment per (owner, invoice): no double pay. Wallet rotation needs the current wallet's EIP-712 signature; the nonce burns on use. ERC-7730 clear signing. AP2-style mandate export.</p>
</div>${foot('06')}</body>`;
const tx=[['Agent registers identity','0xbb6e69f4...403c0'],['Owner sets agent limits (0.5 / invoice, 1 / day, 30 days)','0xc33d078b...6cbce'],['Agent pays INV-1002, 0.25 tUSD8, under limits','0xee1d2f6d...68f8387'],['Payout wallet A signs rotation to wallet B','0xaee118e2...b730fa'],['Agent pays INV-1005, 0.05 tUSD8, lands in wallet B','0xf92fab54...946d81']];
S['07-onchain']=`<body><div class="pad">
<div class="k">On-chain proof &middot; Aevum Testnet</div>
<h2 style="font-size:92px">Verified contracts. Real transactions.</h2>
<div style="display:flex;gap:24px;margin-top:56px">
${[['PayeeRegistry','0x1E7866FB781F85E66196cC354D58Dc4165Ca93ed'],['SpritePayRouter','0x5CD6c7332Ef056675b4de053eA419bC9311dC15d'],['IdentityRegistry','0xC3c723dD4873A60f52c33C4179dD9906097D95a8']].map(([n,a])=>`<div style="flex:1;background:#f3f3f0;border-radius:20px;padding:26px"><div style="font-family:'Bricolage Grotesque';font-weight:800;font-size:36px;letter-spacing:-.02em">${n}</div><div class="mono" style="font-size:17px;margin-top:12px;color:#333;word-break:break-all">${a}</div><div class="mono" style="font-size:17px;margin-top:10px;color:#6b6b66">Blockscout verified &middot; solc 0.8.24</div></div>`).join('')}
</div>
<div style="margin-top:44px">${tx.map(([a,h])=>`<div style="display:flex;border-top:2px solid #e6e6e1;padding:16px 0;font-size:27px"><div style="flex:1">${a}</div><div class="mono" style="font-size:22px;color:#444">${h}</div></div>`).join('')}</div>
<p style="font-size:26px;color:#444;margin-top:22px"><span class="hl">13 real testnet transactions</span> plus 3 simulated rejections &middot; docs/aevum-proof.tsv</p>
</div>${foot('07')}</body>`;
S['08-business']=`<body><div class="pad">
<div class="k">Business, distribution, roadmap</div>
<h2 style="font-size:92px">Payees free. Owners pay.</h2>
<div style="display:flex;gap:70px;margin-top:70px">
<div style="flex:1"><div class="mono" style="font-size:22px;color:#6b6b66;margin-bottom:18px">WHO PAYS</div><p style="font-size:30px;line-height:1.5">SMB accounts-payable teams<br>Agencies paying freelancers<br>Marketplaces paying sellers</p>
<div class="mono" style="font-size:22px;color:#6b6b66;margin:40px 0 18px">PRICING (UNTESTED)</div><p style="font-size:30px;line-height:1.5">Per-invoice fee or monthly seat.<br>Agent runs metered per owner.</p></div>
<div style="flex:1"><div class="mono" style="font-size:22px;color:#6b6b66;margin-bottom:18px">DISTRIBUTION</div><p style="font-size:30px;line-height:1.5">Wallets: registry check at send time<br>Accounting tools: invoice import<br>Hardware wallets: ERC-7730 clear signing</p></div>
<div style="flex:1;background:#111;color:#fff;border-radius:28px;padding:40px"><div class="mono" style="font-size:22px;color:#f5c518;margin-bottom:18px">TO MAINNET</div><ol style="font-size:27px;line-height:1.45;padding-left:30px"><li>QDay mainnet when live</li><li>ML-DSA on-chain via precompile</li><li>Router v2: pay by payee id</li><li>KMS-backed agent signer</li><li>External audits before real funds</li></ol></div>
</div></div><img src="${ART}success-paid.png" style="position:absolute;right:150px;top:30px;height:250px">${foot('08')}</body>`;
S['09-close']=`<body class="y"><div class="pad">
<div class="k" style="color:#111">Try it now &middot; no login &middot; simulated wallet</div>
<h1 style="font-size:150px;max-width:1150px">Your agent pays. You stay in charge.</h1>
<div class="mono" style="font-size:44px;margin-top:80px">lanner.nora-gh.workers.dev</div>
<div class="mono" style="font-size:34px;margin-top:20px">github.com/Amberesaiae/lanner</div>
</div><img src="${ART}lanner-falcon.png" style="position:absolute;right:140px;top:250px;height:400px;border-radius:48px">
<div class="foot" style="color:#111;border-color:#111"><span>LANNER</span><span>09 / 09</span></div></body>`;

/* v2: illustrations as a deliberate right-hand panel or inside each step, large and centred. */
const panel=(img,bg,w,h)=>`<div style="position:absolute;right:0;top:0;bottom:0;width:${w}px;background:${bg};display:flex;align-items:center;justify-content:center"><img src="${ART}${img}" style="height:${h}px;max-width:${w-100}px;object-fit:contain;filter:drop-shadow(0 30px 40px rgba(0,0,0,.18))"></div>`;
const statRow=(n,t,src,accent)=>`<div style="display:flex;align-items:baseline;gap:40px;border-top:${accent?'6px solid #f5c518':'4px solid #111'};padding:14px 0 12px"><div style="width:330px;flex:none;font-family:'Bricolage Grotesque';font-weight:800;font-size:80px;letter-spacing:-.045em;line-height:1">${n}</div><div style="font-size:27px;line-height:1.35;color:#333">${t}${src?`<br><span class="mono" style="font-size:17px;color:#8a8a84">${src}</span>`:''}</div></div>`;
S['02-problem']=`<body><div class="pad" style="right:700px">
<div class="k">The problem</div>
<h2 style="font-size:72px">One changed wallet address, and the money is gone.</h2>
<div style="margin-top:36px">
${statRow('$83.8M','lost, at minimum, to address poisoning, Jul 2022 to Jun 2024. Attackers favour stablecoins.','Tsuchiya et al., USENIX Security 2025')}
${statRow('$55.5B','reported exposed to business email compromise, Oct 2013 to Dec 2023. "Please pay our new account."','FBI IC3 PSA I-091124-PSA')}
${statRow('2025','Euro-area banks have had to verify the payee since 9 Oct 2025. Stablecoin payments have no equivalent check.','ECB, Instant Payments Regulation',true)}
</div>
<p style="font-size:28px;line-height:1.35;color:#333;margin-top:22px;max-width:1000px">Giving an AI agent the wallet sounds faster, and scarier.</p>
</div>${panel('empty-recovery.png','#f3f3f0',700,470)}
<div class="foot" style="right:820px"><span>LANNER</span><span>02 / 09</span></div></body>`;
const step=(img,t,s,dark)=>`<div style="flex:1;background:${dark?'#111':'#f3f3f0'};color:${dark?'#fff':'#111'};border-radius:28px;padding:30px 32px 36px;height:560px;display:flex;flex-direction:column"><div style="height:200px;display:flex;align-items:center;justify-content:center"><img src="${ART}${img}" style="max-height:200px;max-width:100%;object-fit:contain"></div><div style="font-family:'Bricolage Grotesque';font-weight:800;font-size:46px;letter-spacing:-.03em;line-height:1;margin-top:26px">${t}</div><div style="font-size:25px;line-height:1.35;opacity:.8;margin-top:auto">${s}</div></div>`;
S['03-how']=`<body><div class="pad">
<div class="k">How it works</div>
<h2 style="font-size:92px">Four steps, checked on-chain.</h2>
<div style="display:flex;margin-top:44px">
${step('success-agent-approved.png','1&nbsp;Owner signs limits','Per-invoice cap, daily cap, expiry. Pause or revoke any time.')}${arr}
${step('success-registered.png','2&nbsp;Payee signs wallet','The supplier registers their own payout wallet from an invoice link.')}${arr}
${step('empty-no-invoices.png','3&nbsp;Agent pays','Routine invoices go through. Anything odd is held for a person.',true)}${arr}
${step('success-paid.png','4&nbsp;Public receipt','Every payment links to the block explorer.')}
</div>
<div style="display:flex;margin-top:22px;font-family:'Geist Mono';font-size:21px;color:#6b6b66"><div style="flex:1">SpritePayRouter</div><div style="width:70px"></div><div style="flex:1">PayeeRegistry</div><div style="width:70px"></div><div style="flex:1">IdentityRegistry &middot; agent</div><div style="width:70px"></div><div style="flex:1">explorer-test.qday.info</div></div>
</div>${foot('03')}</body>`;
S['05-pq']=`<body style="background:#111;color:#fff"><div class="pad" style="right:700px">
<div class="k" style="color:#9a9a94">Quantum-safe payee proof</div>
<h2 style="font-size:86px">The supplier proves where to be paid, with a post-quantum signature.</h2>
<div style="margin-top:60px">
${[['ML-DSA-65','NIST FIPS 204 signature'],['Rust → WASM','Signed and verified in the browser'],['PayeeProofs','Contract written and tested. Not deployed; the demo simulates the anchor.']].map(([a,b],i)=>`<div style="display:flex;align-items:baseline;gap:30px;border-top:3px solid ${i==0?'#f5c518':'#444'};padding:20px 0"><div class="mono" style="width:340px;flex:none;font-size:36px">${a}</div><div style="font-size:26px;color:#bdbdb8;line-height:1.35">${b}</div></div>`).join('')}
</div>
<p style="font-size:30px;color:#cfcfca;margin-top:34px;max-width:1000px">Funds still move under ECDSA. Quantum-safe applies to the payee's proof.</p>
</div>${panel('success-registered.png','#1b1b1b',700,560)}
<div class="foot" style="border-color:#333;right:820px"><span>LANNER</span><span>05 / 09</span></div></body>`;
S['08-business']=S['08-business'].replace(/<img src="[^"]*success-paid[^>]*>/,'').replace(/font-size:30px;line-height:1\.5/g,'font-size:34px;line-height:1.5').replace('font-size:27px;line-height:1.45','font-size:31px;line-height:1.5');

/* v3: every content slide uses the same full-width card system as slide 3; no side panels. */
const card=(img,t,body,o={})=>`<div style="flex:1;background:${o.bg||'#f3f3f0'};color:${o.fg||'#111'};border-radius:28px;padding:30px 34px 34px;height:${o.h||560}px;display:flex;flex-direction:column"><div style="height:${o.ah||190}px;display:flex;align-items:center;justify-content:center"><img src="${ART}${img}" style="max-height:${o.ah||190}px;max-width:100%;object-fit:contain"></div><div style="${o.big?"font-family:'Bricolage Grotesque';font-weight:800;font-size:96px;letter-spacing:-.045em;line-height:1":"font-family:'Bricolage Grotesque';font-weight:800;font-size:44px;letter-spacing:-.03em;line-height:1"};margin-top:24px">${t}</div><div style="font-size:${o.fs||25}px;line-height:1.35;opacity:.82;margin-top:auto">${body}</div></div>`;
const gap=`<div style="width:28px"></div>`;
S['02-problem']=`<body><div class="pad">
<div class="k">The problem</div>
<h2 style="font-size:92px">One changed wallet address, and the money is gone.</h2>
<div style="display:flex;margin-top:46px">
${card('empty-recovery.png','$83.8M','At least this much lost to address poisoning, Jul 2022 to Jun 2024. Attackers favour stablecoins.<br><span class="mono" style="font-size:17px;opacity:.7">Tsuchiya et al., USENIX Security 2025</span>',{big:1,h:520})}${gap}
${card('empty-held-payment.png','$55.5B','Reported exposed to business email compromise, Oct 2013 to Dec 2023. "Please pay our new account."<br><span class="mono" style="font-size:17px;opacity:.7">FBI IC3 PSA I-091124-PSA</span>',{big:1,h:520})}${gap}
${card('success-registered.png','2025','Euro-area banks have had to verify the payee since 9 Oct 2025. Stablecoin payments have no equivalent check.<br><span class="mono" style="font-size:17px;opacity:.7">ECB, Instant Payments Regulation</span>',{big:1,h:520,bg:'#f5c518'})}
</div></div>${foot('02')}</body>`;
S['04-safety']=`<body><div class="pad">
<div class="k">Safety and controls</div>
<h2 style="font-size:84px;max-width:1600px">The agent can read anything. It can only spend what you signed.</h2>
<div style="display:flex;margin-top:44px">
${card('success-agent-approved.png','Caps and expiry','1,000 per invoice, 2,500 per day in the demo. Enforced by the contract.',{h:500,ah:170})}${gap}
${card('empty-recovery.png','Pause and revoke','One tap. Takes effect on-chain at once.',{h:500,ah:170})}${gap}
${card('empty-held-payment.png','Hold rules','Wallet changed, wallet differs, recovery pending, new payee, over limit: held for you.',{h:500,ah:170,bg:'#111',fg:'#fff'})}${gap}
${card('empty-no-payees.png','Prompt injection','A fake invoice email cannot raise a limit or swap a wallet.',{h:500,ah:170})}
</div></div>${foot('04')}</body>`;
S['05-pq']=`<body style="background:#111;color:#fff"><div class="pad">
<div class="k" style="color:#9a9a94">Quantum-safe payee proof</div>
<h2 style="font-size:84px;max-width:1650px">The supplier proves where to be paid, with a post-quantum signature.</h2>
<div style="display:flex;margin-top:44px">
${card('success-registered.png','ML-DSA-65','NIST FIPS 204 signature. The supplier signs the wallet they want to be paid at.',{h:500,ah:180,bg:'#1d1d1d',fg:'#fff'})}${gap}
${card('empty-no-payments.png','Rust → WASM','Signed and verified in the browser. No server holds the key.',{h:500,ah:180,bg:'#1d1d1d',fg:'#fff'})}${gap}
${card('empty-no-payees.png','PayeeProofs','Contract written and tested. Not deployed; the demo simulates the anchor.',{h:500,ah:180,bg:'#f5c518',fg:'#111'})}
</div>
<p style="font-size:28px;color:#cfcfca;margin-top:30px">Funds still move under ECDSA. Quantum-safe applies to the payee's proof.</p>
</div><div class="foot" style="border-color:#333"><span>LANNER</span><span>05 / 09</span></div></body>`;

/* v4: art on every content slide, chosen for meaning; same card system throughout. */
S['02-problem']=S['02-problem'].replace("card('empty-held-payment.png','$55.5B'","card('empty-no-invoices.png','$55.5B'").replace("card('success-registered.png','2025'","card('empty-no-payees.png','2025'");
S['04-safety']=S['04-safety'].replace("card('empty-no-payees.png','Prompt injection'","card('empty-no-invoices.png','Prompt injection'");
S['05-pq']=S['05-pq'].replace("card('empty-no-payees.png','PayeeProofs'","card('empty-no-payees.png','PayeeProofs'");
S['06-architecture']=`<body><div class="pad">
<div class="k">Architecture</div>
<h2 style="font-size:84px">One Rust policy engine, everywhere it matters.</h2>
<div style="display:flex;margin-top:34px">
${['Contract checks','Axum server','Cloudflare Worker','Browser (WASM)'].map((x,i)=>`<div style="flex:1;background:${i==0?'#f5c518':'#f3f3f0'};border-radius:24px;padding:30px 26px;display:flex;align-items:center;margin-right:${i<3?24:0}px"><div class="mono" style="font-size:25px">${x}</div></div>`).join('')}
</div>
<div style="display:flex;gap:40px;margin-top:44px">${stat('14+','Rust crates')}${stat('~320','Rust tests')}${stat('165','frontend tests')}${stat('42','Foundry tests')}</div>
<p class="lead" style="margin-top:34px;max-width:1640px;font-size:28px">One payment per (owner, invoice): no double pay. Wallet rotation needs the current wallet's EIP-712 signature; the nonce burns on use. ERC-7730 clear signing. AP2-style mandate export.</p>
</div>${foot('06')}</body>`;
const cc=(img,n,a)=>`<div style="flex:1;background:#f3f3f0;border-radius:24px;padding:20px 26px 24px;margin-right:24px;display:flex;gap:22px;align-items:center"><div><div style="font-family:'Bricolage Grotesque';font-weight:800;font-size:34px;letter-spacing:-.02em">${n}</div><div class="mono" style="font-size:15px;margin-top:8px;color:#333;word-break:break-all">${a}</div><div class="mono" style="font-size:15px;margin-top:6px;color:#6b6b66">Blockscout verified &middot; solc 0.8.24</div></div></div>`;
S['07-onchain']=`<body><div class="pad">
<div class="k">On-chain proof &middot; Aevum Testnet</div>
<h2 style="font-size:84px">Verified contracts. Real transactions.</h2>
<div style="display:flex;margin-top:34px;margin-right:-24px">
${cc('success-registered.png','PayeeRegistry','0x1E7866FB781F85E66196cC354D58Dc4165Ca93ed')}${cc('empty-held-payment.png','SpritePayRouter','0x5CD6c7332Ef056675b4de053eA419bC9311dC15d')}${cc('success-agent-approved.png','IdentityRegistry','0xC3c723dD4873A60f52c33C4179dD9906097D95a8')}
</div>
<div style="margin-top:26px">${tx.map(([a,h])=>`<div style="display:flex;border-top:2px solid #e6e6e1;padding:12px 0;font-size:25px"><div style="flex:1">${a}</div><div class="mono" style="font-size:21px;color:#444">${h}</div></div>`).join('')}</div>
<p style="font-size:25px;color:#444;margin-top:16px"><span class="hl">13 real testnet transactions</span> plus 3 simulated rejections &middot; docs/aevum-proof.tsv</p>
</div>${foot('07')}</body>`;
S['08-business']=`<body><div class="pad">
<div class="k">Business, distribution, roadmap</div>
<h2 style="font-size:92px">Payees free. Owners pay.</h2>
<div style="display:flex;margin-top:40px">
${card('success-paid.png','Who pays','SMB accounts-payable teams, agencies paying freelancers, marketplaces paying sellers.<br><br><b>Pricing, untested:</b> per-invoice fee or monthly seat; agent runs metered per owner.',{h:560,ah:170,fs:26})}${gap}
${card('empty-no-payments.png','Distribution','Wallets: registry check at send time.<br>Accounting tools: invoice import.<br>Hardware wallets: ERC-7730 clear signing.',{h:560,ah:170,fs:26})}${gap}
${card('success-agent-approved.png','To mainnet','1. QDay mainnet when live<br>2. ML-DSA on-chain via precompile<br>3. Router v2: pay by payee id<br>4. KMS-backed agent signer<br>5. External audits before real funds',{h:560,ah:170,fs:26,bg:'#111',fg:'#fff'})}
</div></div>${foot('08')}</body>`;

/* v5: art only where it carries meaning (slides 1, 3, 5, 9). Dense or data slides stay text-and-numbers. */
const plain=(t,body,o={})=>`<div style="flex:1;background:${o.bg||'#f3f3f0'};color:${o.fg||'#111'};border-radius:28px;padding:36px 36px 40px;height:${o.h||420}px;display:flex;flex-direction:column"><div style="${o.big?"font-family:'Bricolage Grotesque';font-weight:800;font-size:110px;letter-spacing:-.05em;line-height:1":"font-family:'Bricolage Grotesque';font-weight:800;font-size:46px;letter-spacing:-.03em;line-height:1"}">${t}</div><div style="font-size:${o.fs||27}px;line-height:1.38;opacity:.84;margin-top:auto">${body}</div></div>`;
S['02-problem']=`<body><div class="pad">
<div class="k">The problem</div>
<h2 style="font-size:96px">One changed wallet address, and the money is gone.</h2>
<div style="display:flex;margin-top:56px">
${plain('$83.8M','At least this much lost to address poisoning, Jul 2022 to Jun 2024. Attackers favour stablecoins.<br><span class="mono" style="font-size:17px;opacity:.7">Tsuchiya et al., USENIX Security 2025</span>',{big:1,h:470})}${gap}
${plain('$55.5B','Reported exposed to business email compromise, Oct 2013 to Dec 2023. "Please pay our new account."<br><span class="mono" style="font-size:17px;opacity:.7">FBI IC3 PSA I-091124-PSA</span>',{big:1,h:470})}${gap}
${plain('2025','Euro-area banks have had to verify the payee since 9 Oct 2025. Stablecoin payments have no equivalent check.<br><span class="mono" style="font-size:17px;opacity:.7">ECB, Instant Payments Regulation</span>',{big:1,h:470,bg:'#f5c518'})}
</div></div>${foot('02')}</body>`;
S['04-safety']=`<body><div class="pad">
<div class="k">Safety and controls</div>
<h2 style="font-size:84px;max-width:1600px">The agent can read anything. It can only spend what you signed.</h2>
<div style="display:flex;margin-top:56px">
${plain('Caps and expiry','1,000 per invoice, 2,500 per day in the demo. Enforced by the contract.',{h:430})}${gap}
${plain('Pause and revoke','One tap. Takes effect on-chain at once.',{h:430})}${gap}
${plain('Hold rules','Wallet changed, wallet differs, recovery pending, new payee, over limit: held for you.',{h:430,bg:'#111',fg:'#fff'})}${gap}
${plain('Prompt injection','A fake invoice email cannot raise a limit or swap a wallet.',{h:430})}
</div></div>${foot('04')}</body>`;
S['05-pq']=`<body style="background:#111;color:#fff"><div class="pad">
<div class="k" style="color:#9a9a94">Quantum-safe payee proof</div>
<h2 style="font-size:84px;max-width:1650px">The supplier proves where to be paid, with a post-quantum signature.</h2>
<div style="display:flex;margin-top:44px">
${card('success-registered.png','ML-DSA-65','NIST FIPS 204 signature. The supplier signs the wallet they want to be paid at.',{h:500,ah:190,bg:'#1d1d1d',fg:'#fff'})}${gap}
${plain('Rust → WASM','Signed and verified in the browser. No server holds the key.',{h:500,bg:'#1d1d1d',fg:'#fff'})}${gap}
${plain('PayeeProofs','Contract written and tested. Not deployed; the demo simulates the anchor.',{h:500,bg:'#f5c518'})}
</div>
<p style="font-size:28px;color:#cfcfca;margin-top:30px">Funds still move under ECDSA. Quantum-safe applies to the payee's proof.</p>
</div><div class="foot" style="border-color:#333"><span>LANNER</span><span>05 / 09</span></div></body>`;
S['06-architecture']=S['06-architecture'].replace(/<img src="\$\{ART\}empty-no-payees\.png" style="height:96px">/,'').replace(/padding:18px 24px 22px;display:flex;align-items:center;gap:18px/,'padding:28px 24px;display:flex;align-items:center');
S['07-onchain']=S['07-onchain'].replace(/<img src="\$\{ART\}\$\{img\}" style="height:120px;flex:none">/,'');
S['08-business']=`<body><div class="pad">
<div class="k">Business, distribution, roadmap</div>
<h2 style="font-size:92px">Payees free. Owners pay.</h2>
<div style="display:flex;margin-top:50px">
${plain('Who pays','SMB accounts-payable teams, agencies paying freelancers, marketplaces paying sellers.<br><br><b>Pricing, untested:</b> per-invoice fee or monthly seat; agent runs metered per owner.',{h:520,fs:29})}${gap}
${plain('Distribution','Wallets: registry check at send time.<br>Accounting tools: invoice import.<br>Hardware wallets: ERC-7730 clear signing.',{h:520,fs:29})}${gap}
${plain('To mainnet','1. QDay mainnet when live<br>2. ML-DSA on-chain via precompile<br>3. Router v2: pay by payee id<br>4. KMS-backed agent signer<br>5. External audits before real funds',{h:520,fs:29,bg:'#111',fg:'#fff'})}
</div></div>${foot('08')}</body>`;
(async()=>{const {chromium}=require(process.env.PW||'playwright');const b=await chromium.launch();const p=await b.newPage({viewport:{width:1920,height:1080}});
for(const [k,v] of Object.entries(S)){const f=path.join(__dirname,k+'.html');fs.writeFileSync(f,`<!doctype html><html><head><meta charset="utf-8"><style>${css}</style></head>${v}</html>`);
await p.goto('file://'+f);await p.evaluate(()=>document.fonts.ready);await p.waitForTimeout(400);await p.screenshot({path:path.join(__dirname,'../slides',k+'.png')});}
await b.close()})();
