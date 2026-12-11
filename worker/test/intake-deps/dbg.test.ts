import { it } from 'vitest';
import { createHmac } from 'node:crypto';
it('dbg', async () => {
  process.env.SESSION_SECRET = 'z'.repeat(40);
  const s = await import('./ref/server/session.ts');
  const t = s.sign({ address: '0x' + '1'.repeat(40), chainId: 44005, exp: Math.floor(Date.now() / 1000) + 600 });
  console.log('tok', t, 'verify', s.verify(t), 'cookie', s.readCookie(`sp_session=${t}`));
  const b = Buffer.from(JSON.stringify({ address: '0x' + '1'.repeat(40), chainId: 44005, exp: Math.floor(Date.now() / 1000) + 600 })).toString('base64url');
  console.log('manual', `${b}.${createHmac('sha256', Buffer.from(process.env.SESSION_SECRET)).digest('base64url')}`);
});
