// Drives the real frontend/server/session.ts (vendored, unmodified). One JSON command per stdin line.
//   {op:"sign", session, key}            -> token
//   {op:"verify", token, key, now}       -> session | null
import { readFileSync } from "node:fs";
import { sign, verify } from "./session.ts";
for (const line of readFileSync(0, "utf8").split("\n")) {
  if (!line) continue;
  const c = JSON.parse(line);
  const key = Buffer.from(c.key);
  console.log(JSON.stringify(c.op === "sign" ? sign(c.session, key) : verify(c.token, c.now, key)));
}
