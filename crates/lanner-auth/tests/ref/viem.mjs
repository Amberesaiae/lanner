// Real viem 2.x as the reference for EIP-4361 text and personal_sign. One JSON command per stdin line.
//   {op:"create", p}                     -> message text (viem/siwe createSiweMessage)
//   {op:"parse", message}                -> parseSiweMessage(message)
//   {op:"sign", pk, message}             -> { address, signature }
//   {op:"recover", message, signature}   -> address
import { readFileSync } from "node:fs";
import { privateKeyToAccount } from "viem/accounts";
import { createSiweMessage, parseSiweMessage } from "viem/siwe";
import { recoverMessageAddress } from "viem";
const date = (d) => (d ? new Date(d) : undefined);
for (const line of readFileSync(0, "utf8").split("\n")) {
  if (!line) continue;
  const c = JSON.parse(line);
  let out;
  if (c.op === "create") out = createSiweMessage({ ...c.p, issuedAt: date(c.p.issuedAt), expirationTime: date(c.p.expirationTime), notBefore: date(c.p.notBefore) });
  else if (c.op === "parse") out = parseSiweMessage(c.message);
  else if (c.op === "sign") { const a = privateKeyToAccount(c.pk); out = { address: a.address, signature: await a.signMessage({ message: c.message }) }; }
  else if (c.op === "recover") out = await recoverMessageAddress({ message: c.message, signature: c.signature });
  console.log(JSON.stringify(out ?? null));
}
