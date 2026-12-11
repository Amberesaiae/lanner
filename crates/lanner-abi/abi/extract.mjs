// Pins the ABIs from frontend/src/adapters/chain/abi.generated.ts (6c6c05c), which its own sync test
// keeps equal to the solc output of contracts/src. Run: node abi/extract.mjs <path to abi.generated.ts>
import fs from 'node:fs';
const src = fs.readFileSync(process.argv[2], 'utf8');
const here = new URL('.', import.meta.url);
for (const [name, file] of [['routerAbi', 'SpritePayRouter'], ['payeeRegistryAbi', 'PayeeRegistry'], ['identityRegistryAbi', 'IdentityRegistry']]) {
  const m = src.match(new RegExp(`export const ${name} = (\\[[\\s\\S]*?\\n\\]) as const;`));
  if (!m) throw new Error(`${name} not found`);
  fs.writeFileSync(new URL(`${file}.json`, here), JSON.stringify(JSON.parse(m[1]), null, 2) + '\n');
}
