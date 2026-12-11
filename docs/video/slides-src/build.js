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
.y{background:#f5c518}svg{overflow:visible}.hl{box-shadow:inset 0 -.32em 0 #f5c518}
`;
const foot=(n)=>`<div class="foot"><span>LANNER</span><span>${n} / 09</span></div>`;
const S={};
S['01-title']=`<body class="y"><div class="pad">
<div class="k" style="color:#111">Aevum Testnet &middot; chain 44005</div>
<h1 style="font-size:260px">Lanner</h1>
<p style="font-family:'Bricolage Grotesque';font-weight:500;font-size:72px;letter-spacing:-.03em;line-height:1.05;margin-top:40px;max-width:1000px">Let an AI agent pay your supplier invoices. Only inside limits you sign.</p>
</div><img src="${ART}lanner-falcon.png" style="position:absolute;right:140px;top:250px;height:460px;border-radius:56px">
<div class="foot" style="color:#111;border-color:#111"><span>lanner.nora-gh.workers.dev</span><span>01 / 09</span></div></body>`;
S['09-close']=`<body class="y"><div class="pad">
<div class="k" style="color:#111">Try it now &middot; no login &middot; simulated wallet</div>
<h1 style="font-size:150px;max-width:1150px">Your agent pays. You stay in charge.</h1>
<div class="mono" style="font-size:44px;margin-top:80px">lanner.nora-gh.workers.dev</div>
<div class="mono" style="font-size:34px;margin-top:20px">github.com/Amberesaiae/lanner</div>
</div><img src="${ART}lanner-falcon.png" style="position:absolute;right:140px;top:250px;height:400px;border-radius:48px">
<div class="foot" style="color:#111;border-color:#111"><span>LANNER</span><span>09 / 09</span></div></body>`;

const tx=[['Agent registers identity','0xbb6e69f4...403c0'],['Owner sets agent limits (0.5 / invoice, 1 / day, 30 days)','0xc33d078b...6cbce'],['Agent pays INV-1002, 0.25 tUSD8, under limits','0xee1d2f6d...68f8387'],['Payout wallet A signs rotation to wallet B','0xaee118e2...b730fa'],['Agent pays INV-1005, 0.05 tUSD8, lands in wallet B','0xf92fab54...946d81']];

/* v6: one purpose-made inline-SVG diagram per content slide, same grid on every slide. */
const BR="font-family=\"'Bricolage Grotesque'\" font-weight=\"800\"";
const MO="font-family=\"'Geist Mono'\"";
const IS="font-family=\"'Instrument Sans'\"";
const defs=(id,c)=>`<defs><marker id="${id}" markerWidth="22" markerHeight="22" refX="8" refY="5" orient="auto" markerUnits="userSpaceOnUse" viewBox="0 0 10 10" style="overflow:visible"><path d="M0 0L10 5L0 10z" fill="${c}"/></marker></defs>`;
const H2=(t,s)=>`<h2 style="font-size:${s||76}px;max-width:1640px">${t}</h2>`;
const gapx=`<div style="width:28px"></div>`;
const check=(x,y,r=17)=>`<circle cx="${x}" cy="${y}" r="${r}" fill="#f5c518"/><path d="M${x-r*.45} ${y+r*.02}l${r*.3} ${r*.32}l${r*.6} -${r*.7}" stroke="#111" stroke-width="${r*.22}" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`;

/* 02 problem: look-alike wallet */
const hiAddr=(x,y,txt,last,dark)=>`<rect x="${x+10*26.4+4}" y="${y-38}" width="32" height="54" rx="6" fill="#f5c518"/><text x="${x+4}" y="${y}" ${MO} font-size="44" font-weight="500" fill="${dark?'#fff':'#111'}">${txt}</text><text x="${x+4+10*26.4}" y="${y}" ${MO} font-size="44" font-weight="500" fill="#111">${last}</text>`;
S['02-problem']=`<body><div class="pad">
<div class="k">The problem</div>
${H2('One changed wallet address, and the money is gone.')}
<svg width="1640" height="330" viewBox="0 0 1640 330" style="margin-top:34px;display:block">${defs('a2','#111')}${defs('a2g','#8a8a84')}
<rect x="0" y="95" width="250" height="140" rx="28" fill="#111"/>
<text x="125" y="152" text-anchor="middle" ${BR} font-size="46" fill="#fff">The agent</text>
<text x="125" y="196" text-anchor="middle" ${IS} font-size="26" fill="#cfcfca">pays an invoice</text>
<path d="M250 140 C 330 100, 340 66, 410 66" stroke="#8a8a84" stroke-width="5" stroke-dasharray="14 12" fill="none" marker-end="url(#a2g)"/>
<path d="M250 190 C 330 240, 340 264, 410 264" stroke="#111" stroke-width="8" fill="none" marker-end="url(#a2)"/>
<rect x="430" y="10" width="440" height="112" rx="26" fill="#f3f3f0" stroke="#e6e6e1" stroke-width="2"/>
${hiAddr(462,82,'0x8C33…27b','a')}
<rect x="430" y="208" width="440" height="112" rx="26" fill="#111"/>
${hiAddr(462,280,'0x8C33…27b','b',true)}
<text x="910" y="56" ${BR} font-size="38" fill="#111">Real supplier wallet</text>
<text x="910" y="94" ${IS} font-size="26" fill="#6b6b66">Gets nothing.</text>
<text x="910" y="254" ${BR} font-size="38" fill="#111">Look-alike wallet</text>
<text x="910" y="292" ${IS} font-size="26" fill="#444">Gets the money (example).</text>
<rect x="1290" y="70" width="350" height="190" rx="28" fill="#f5c518"/>
<text x="1322" y="130" ${BR} font-size="40" fill="#111">One character</text>
<text x="1322" y="176" ${IS} font-size="28" fill="#111">apart. Looks the same</text>
<text x="1322" y="214" ${IS} font-size="28" fill="#111">in a wallet app.</text>
</svg>
<div style="display:flex;gap:48px;margin-top:34px">
${[['$83.8M','lost at minimum to address poisoning, Jul 2022 to Jun 2024.','Tsuchiya et al., USENIX Security 2025'],['$55.5B','exposed to business email compromise, Oct 2013 to Dec 2023.','FBI IC3 PSA I-091124-PSA'],['2025','euro-area banks must verify the payee since 9 Oct 2025. Stablecoins: no such check.','ECB, Instant Payments Regulation']].map(([n,t,s],i)=>`<div style="flex:1;border-top:${i==2?'6px solid #f5c518':'4px solid #111'};padding-top:14px"><div style="display:flex;align-items:baseline;gap:20px"><div style="font-family:'Bricolage Grotesque';font-weight:800;font-size:72px;letter-spacing:-.045em;line-height:1;flex:none">${n}</div><div style="font-size:24px;line-height:1.25;color:#333">${t}</div></div><div class="mono" style="font-size:22px;color:#6b6b66;margin-top:8px">${s}</div></div>`).join('')}
</div></div>${foot('02')}</body>`;

/* 03 how: four connected steps */
const stp=(n,img,actor,t,d,c,dark)=>`<div style="flex:1;display:flex;flex-direction:column">
<div style="display:flex;align-items:center;height:76px"><div style="width:76px;height:76px;border-radius:50%;background:#f5c518;display:flex;align-items:center;justify-content:center;font-family:'Bricolage Grotesque';font-weight:800;font-size:44px;flex:none">${n}</div>${n<4?`<div style="flex:1;height:5px;background:#111;margin-left:10px"></div><svg width="22" height="28" style="margin:0 6px 0 -2px;flex:none"><path d="M0 0L22 14L0 28z" fill="#111"/></svg>`:''}</div>
<div style="margin-top:22px;margin-right:${n<4?28:0}px;background:${dark?'#111':'#f3f3f0'};color:${dark?'#fff':'#111'};border-radius:28px;padding:26px 28px 28px;height:520px;display:flex;flex-direction:column">
<div class="mono" style="font-size:22px;letter-spacing:.08em;text-transform:uppercase;color:${dark?'#f5c518':'#6b6b66'}">${actor}</div>
<div style="height:170px;display:flex;align-items:center;justify-content:center;margin:8px 0"><img src="${ART}${img}" style="max-height:170px;max-width:100%;object-fit:contain"></div>
<div style="font-family:'Bricolage Grotesque';font-weight:800;font-size:40px;letter-spacing:-.03em;line-height:1">${t}</div>
<div style="font-size:24px;line-height:1.3;opacity:.85;margin-top:12px">${d}</div>
<div class="mono" style="font-size:22px;margin-top:auto;color:${dark?'#cfcfca':'#444'}">${c}</div></div></div>`;
S['03-how']=`<body><div class="pad">
<div class="k">How it works</div>
${H2('Four steps, checked on-chain.')}
<div style="display:flex;margin-top:40px">
${stp(1,'success-agent-approved.png','Owner','Signs limits','Per-invoice cap, daily cap, expiry. Pause or revoke any time.','Lanner Router')}
${stp(2,'success-registered.png','Payee','Signs wallet','Registers their own payout wallet from an invoice link.','Payee Registry')}
${stp(3,'empty-no-invoices.png','Agent','Pays','Routine invoices go through. Anything odd is held for a person.','Identity Registry',true)}
${stp(4,'success-paid.png','Anyone','Public receipt','Every payment links to the block explorer.','explorer-test.qday.info')}
</div></div>${foot('03')}</body>`;

/* 04 safety: cap gauge + phone */
const coin=(cx,cy)=>`<path d="M${cx-90} ${cy}v22a90 28 0 0 0 180 0v-22z" fill="#d9a90f"/><ellipse cx="${cx}" cy="${cy}" rx="90" ry="28" fill="#f5c518" stroke="#111" stroke-width="3"/><path d="M${cx-90} ${cy}v22a90 28 0 0 0 180 0v-22" fill="none" stroke="#111" stroke-width="3"/><text x="${cx}" y="${cy+9}" text-anchor="middle" ${MO} font-size="26" font-weight="500" fill="#111">t8</text>`;
const seg=Array.from({length:20},(_,i)=>`<rect x="${640+i*28}" y="70" width="22" height="46" rx="6" fill="${i<13?'#f5c518':'#e6e6e1'}"/>`).join('');
S['04-safety']=`<body><div class="pad">
<div class="k">Safety and controls</div>
<h2 style="font-size:68px;max-width:1200px">The agent can read anything. It can only spend what you signed.</h2>
<svg width="1200" height="560" viewBox="0 0 1200 560" style="margin-top:26px;display:block">${defs('a4','#111')}
<text x="0" y="24" ${MO} font-size="22" letter-spacing="1.5" fill="#6b6b66">PER-INVOICE CAP</text>
<line x1="0" y1="500" x2="560" y2="500" stroke="#111" stroke-width="4"/>
${coin(190,440)}${coin(190,406)}${coin(190,372)}${coin(190,338)}
<line x1="0" y1="290" x2="560" y2="290" stroke="#111" stroke-width="4" stroke-dasharray="16 10"/>
<text x="0" y="272" ${BR} font-size="34" fill="#111">Cap: 1,000 per invoice</text>
<ellipse cx="400" cy="150" rx="90" ry="28" fill="#fff" stroke="#111" stroke-width="3" stroke-dasharray="10 8"/><text x="400" y="159" text-anchor="middle" ${MO} font-size="26" fill="#111">t8</text>
<path d="M400 190V262" stroke="#111" stroke-width="5" fill="none" marker-end="url(#a4)"/>
<path d="M400 296C 430 330, 500 300, 520 200" stroke="#111" stroke-width="5" fill="none" stroke-dasharray="12 9" marker-end="url(#a4)"/>
<circle cx="400" cy="290" r="26" fill="#111"/><path d="M390 280l20 20M410 280l-20 20" stroke="#fff" stroke-width="5" stroke-linecap="round"/>
<text x="0" y="74" ${IS} font-size="26" font-weight="600" fill="#111">Over the cap: bounced,</text>
<text x="0" y="106" ${IS} font-size="26" fill="#111">held for you</text>
<text x="640" y="24" ${MO} font-size="22" letter-spacing="1.5" fill="#6b6b66">DAILY CAP</text>
${seg}
<text x="640" y="160" ${BR} font-size="34" fill="#111">2,500 per day</text>
<text x="640" y="196" ${IS} font-size="24" fill="#444">Resets at midnight UTC</text>
<circle cx="700" cy="350" r="64" fill="#fff" stroke="#111" stroke-width="8"/>
<path d="M700 350V306M700 350L732 366" stroke="#111" stroke-width="8" stroke-linecap="round"/><circle cx="700" cy="350" r="7" fill="#f5c518" stroke="#111" stroke-width="3"/>
<path d="M722 270a64 64 0 0 1 42 40" stroke="#f5c518" stroke-width="12" fill="none" stroke-linecap="round"/>
<text x="796" y="342" ${BR} font-size="34" fill="#111">Expiry</text>
<text x="796" y="376" ${IS} font-size="24" fill="#444">Then it simply stops</text>
<rect x="640" y="446" width="136" height="72" rx="36" fill="#111"/><circle cx="740" cy="482" r="26" fill="#f5c518"/><rect x="662" y="472" width="10" height="20" rx="3" fill="#fff"/><rect x="680" y="472" width="10" height="20" rx="3" fill="#fff"/>
<text x="796" y="478" ${BR} font-size="34" fill="#111">Pause or revoke</text>
<text x="796" y="512" ${IS} font-size="24" fill="#444">On-chain, at once</text>
<text x="0" y="548" ${IS} font-size="26" fill="#333">A fake invoice email cannot raise a limit or swap a wallet.</text>
</svg>
<div style="position:absolute;right:0;top:0;width:400px;height:833px;border-radius:64px;background:#111;padding:14px;box-shadow:0 24px 60px rgba(0,0,0,.18)"><div style="width:372px;height:805px;border-radius:50px;overflow:hidden;background:#fff"><img src="shots/home.png" style="width:372px;display:block"></div></div>
</div>${foot('04').replace('class="foot"','class="foot" style="right:140px"')}</body>`;

/* 05 post-quantum pipeline */
const nd=(x,y,w,h,t,l1,l2,l3,fill,fg,sub)=>`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="26" fill="${fill}"/><text x="${x+26}" y="${y+58}" ${BR} font-size="36" fill="${fg}">${t}</text>${[l1,l2,l3].filter(Boolean).map((l,i)=>`<text x="${x+26}" y="${y+100+i*32}" ${IS} font-size="24" fill="${sub}">${l}</text>`).join('')}`;
S['05-pq']=`<body style="background:#111;color:#fff"><div class="pad">
<div class="k" style="color:#9a9a94">Quantum-safe payee proof</div>
${H2('The supplier proves where to be paid, with a post&#8209;quantum signature.')}
<svg width="1640" height="520" viewBox="0 0 1640 520" style="margin-top:34px;display:block">${defs('a5','#f5c518')}${defs('a5g','#8a8a84')}
<text x="0" y="22" ${MO} font-size="22" letter-spacing="1.5" fill="#f5c518">PAYEE PROOF · POST-QUANTUM · NIST FIPS 204</text>
${nd(0,44,350,200,'Payee wallet','The supplier picks','the wallet they want','to be paid at','#1d1d1d','#fff','#cfcfca')}
${nd(430,44,350,200,'Sign ML-DSA-65','In the browser.','Rust → WASM.','No server holds the key.','#f5c518','#111','#111')}
${nd(860,44,350,200,'Proof id','Anchored by PayeeProofs.','Written and tested; the','demo anchor is simulated.','#1d1d1d','#fff','#cfcfca')}
${nd(1290,44,350,200,'Owner verifies','The payee shows','“verified” before the','agent may pay it.','#1d1d1d','#fff','#cfcfca')}
${[350,780,1210].map(x=>`<path d="M${x+6} 144H${x+68}" stroke="#f5c518" stroke-width="6" marker-end="url(#a5)"/>`).join('')}
<line x1="0" y1="296" x2="1640" y2="296" stroke="#333" stroke-width="2"/>
<text x="0" y="344" ${MO} font-size="22" letter-spacing="1.5" fill="#9a9a94">PAYMENT · ECDSA · UNCHANGED</text>
<rect x="0" y="366" width="350" height="110" rx="26" fill="none" stroke="#555" stroke-width="3"/><text x="26" y="432" ${BR} font-size="34" fill="#fff">Owner vault</text>
<rect x="430" y="366" width="350" height="110" rx="26" fill="none" stroke="#555" stroke-width="3"/><text x="456" y="432" ${BR} font-size="34" fill="#fff">tUSD8 transfer</text>
<rect x="860" y="366" width="350" height="110" rx="26" fill="none" stroke="#555" stroke-width="3"/><text x="886" y="432" ${BR} font-size="34" fill="#fff">Verified wallet</text>
${[350,780].map(x=>`<path d="M${x+6} 421H${x+68}" stroke="#8a8a84" stroke-width="6" marker-end="url(#a5g)"/>`).join('')}
<path d="M1465 252V366H1218" stroke="#f5c518" stroke-width="4" stroke-dasharray="12 10" fill="none" marker-end="url(#a5)"/>
<rect x="1290" y="386" width="350" height="104" rx="22" fill="#f5c518"/><text x="1465" y="432" text-anchor="middle" ${BR} font-size="34" fill="#111">Funds still move</text><text x="1465" y="472" text-anchor="middle" ${BR} font-size="34" fill="#111">under ECDSA</text>
</svg></div><div class="foot" style="border-color:#333"><span>LANNER</span><span>05 / 09</span></div></body>`;

/* 06 architecture hub and spoke */
const spoke=(x,y,t)=>`<rect x="${x}" y="${y}" width="420" height="90" rx="24" fill="#f3f3f0" stroke="#111" stroke-width="3"/><text x="${x+210}" y="${y+58}" text-anchor="middle" ${MO} font-size="30" font-weight="500" fill="#111">${t}</text>`;
const stt=(n,l)=>`<div style="flex:1;display:flex;align-items:baseline;gap:16px;border-top:4px solid #111;padding-top:12px"><div style="font-family:'Bricolage Grotesque';font-weight:800;font-size:64px;letter-spacing:-.045em;line-height:1">${n}</div><div style="font-size:24px;color:#444">${l}</div></div>`;
S['06-architecture']=`<body><div class="pad">
<div class="k">Architecture</div>
${H2('One Rust policy engine, everywhere it matters.')}
<svg width="1640" height="350" viewBox="0 0 1640 350" style="margin-top:44px;display:block">
<g stroke="#111" stroke-width="5" fill="none"><path d="M420 65C560 65 600 140 650 160"/><path d="M420 285C560 285 600 210 650 190"/><path d="M1220 65C1080 65 1040 140 990 160"/><path d="M1220 285C1080 285 1040 210 990 190"/></g>
${[[420,65],[420,285],[1220,65],[1220,285]].map(([x,y])=>`<circle cx="${x}" cy="${y}" r="9" fill="#111"/>`).join('')}
${spoke(0,20,'Contract checks')}${spoke(0,240,'Axum server')}${spoke(1220,20,'Cloudflare Worker')}${spoke(1220,240,'Browser (WASM)')}
<rect x="640" y="85" width="360" height="180" rx="36" fill="#f5c518" stroke="#111" stroke-width="5"/>
<text x="820" y="162" text-anchor="middle" ${BR} font-size="46" fill="#111">Rust policy</text>
<text x="820" y="212" text-anchor="middle" ${BR} font-size="46" fill="#111">engine</text>
</svg>
<div style="display:flex;gap:36px;margin-top:44px">${stt('14+','Rust crates')}${stt('~320','Rust tests')}${stt('165','frontend tests')}${stt('42','Foundry tests')}</div>
<p style="margin-top:32px;font-size:26px;line-height:1.35;color:#333">One payment per (owner, invoice): no double pay. Wallet rotation needs the current wallet's EIP-712 signature; the nonce burns on use. ERC-7730 clear signing. AP2-style mandate export.</p>
</div>${foot('06')}</body>`;

/* 07 on-chain: timeline + verified contracts */
const cct=(n,a)=>`<div style="background:#f3f3f0;border-radius:24px;padding:22px 26px;display:flex;gap:18px;align-items:flex-start"><svg width="40" height="40" viewBox="0 0 40 40" style="flex:none;margin-top:4px">${check(20,20,19)}</svg><div><div style="font-family:'Bricolage Grotesque';font-weight:800;font-size:34px;letter-spacing:-.02em;line-height:1.1">${n}</div><div class="mono" style="font-size:18px;margin-top:8px;color:#333;word-break:break-all;line-height:1.3">${a}</div><div class="mono" style="font-size:20px;margin-top:6px;color:#6b6b66">Blockscout verified &middot; solc 0.8.24</div></div></div>`;
S['07-onchain']=`<body><div class="pad">
<div class="k">On-chain proof &middot; Aevum Testnet</div>
${H2('Verified contracts. Real transactions.')}
<div style="display:flex;gap:70px;margin-top:40px">
<div style="flex:1;position:relative;padding-left:56px">
<div style="position:absolute;left:15px;top:14px;bottom:40px;width:5px;background:#111"></div>
${tx.map(([a,h],i)=>`<div style="position:relative;height:98px"><div style="position:absolute;left:-56px;top:6px;width:36px;height:36px;border-radius:50%;background:${i==4?'#f5c518':'#fff'};border:5px solid #111"></div><div style="font-size:27px;line-height:1.2;color:#111">${a}</div><div class="mono" style="display:inline-block;font-size:20px;margin-top:8px;background:#f3f3f0;border-radius:10px;padding:3px 12px;color:#333">${h}</div></div>`).join('')}
</div>
<div style="width:640px;display:flex;flex-direction:column;gap:18px">
${cct('Payee Registry','0x1E7866FB781F85E66196cC354D58Dc4165Ca93ed')}${cct('Lanner Router','0x5CD6c7332Ef056675b4de053eA419bC9311dC15d')}${cct('Identity Registry','0xC3c723dD4873A60f52c33C4179dD9906097D95a8')}
</div></div><p style="font-size:28px;color:#444;margin-top:18px"><span class="hl">13 real testnet transactions</span> plus 3 simulated rejections &middot; docs/aevum-proof.tsv</p></div>${foot('07')}</body>`;

/* 08 business: roadmap path + three columns */
const stops=['QDay mainnet when live','ML-DSA on-chain via precompile','Router v2: pay by payee id','KMS-backed agent signer','External audits before real funds'];
const col=(h,b,acc)=>`<div style="flex:1;border-top:6px solid ${acc?'#f5c518':'#111'};padding-top:16px"><div class="mono" style="font-size:22px;letter-spacing:.08em;text-transform:uppercase;color:#6b6b66">${h}</div><div style="font-size:29px;line-height:1.38;margin-top:10px;color:#222">${b}</div></div>`;
S['08-business']=`<body><div class="pad">
<div class="k">Business, distribution, roadmap</div>
${H2('Payees free. Owners pay.',92)}
<svg width="1640" height="290" viewBox="0 0 1640 290" style="margin-top:34px;display:block">${defs('a8','#111')}
<text x="0" y="28" ${MO} font-size="22" letter-spacing="1.5" fill="#6b6b66">ROADMAP · TO MAINNET</text>
<path d="M40 100H1360" stroke="#111" stroke-width="6" stroke-linecap="round"/>
<path d="M1360 100H1460" stroke="#111" stroke-width="6" stroke-dasharray="4 14" marker-end="url(#a8)"/>
${stops.map((s,i)=>{const x=40+i*330;const w=s.split(' ');const mid=Math.ceil(w.length/2);const l1=w.slice(0,mid).join(' '),l2=w.slice(mid).join(' ');return `<circle cx="${x}" cy="100" r="36" fill="${i==0?'#f5c518':'#fff'}" stroke="#111" stroke-width="6"/><text x="${x}" y="113" text-anchor="middle" ${BR} font-size="36" fill="#111">${i+1}</text><text x="${x-30}" y="190" ${IS} font-size="27" font-weight="500" fill="#111">${l1}</text><text x="${x-30}" y="224" ${IS} font-size="27" font-weight="500" fill="#111">${l2}</text>`}).join('')}
</svg>
<div style="display:flex;gap:56px;margin-top:50px">
${col('Who pays','SMB accounts-payable teams, agencies paying freelancers, marketplaces paying sellers.')}
${col('Pricing (untested)','Per-invoice fee or monthly seat. Agent runs metered per owner.',1)}
${col('Distribution','Wallets: registry check at send time. Accounting tools: invoice import. Hardware wallets: ERC-7730 clear signing.')}
</div></div>${foot('08')}</body>`;
(async()=>{const {chromium}=require(process.env.PW||'playwright');const b=await chromium.launch();const p=await b.newPage({viewport:{width:1920,height:1080}});
for(const [k,v] of Object.entries(S)){const f=path.join(__dirname,k+'.html');fs.writeFileSync(f,`<!doctype html><html><head><meta charset="utf-8"><style>${css}</style></head>${v}</html>`);
await p.goto('file://'+f);await p.evaluate(()=>document.fonts.ready);await p.waitForTimeout(400);await p.screenshot({path:path.join(__dirname,'../slides',k+'.png')});}
await b.close()})();
