import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildFixtures, FIXTURE_PATH, ROUTER_FIXTURE_PATH } from '../../scripts/gen-policy-fixtures';

// The TypeScript rules are the oracle: if rules.ts changes, regenerate with
// `npx vite-node scripts/gen-policy-fixtures.ts --write` and the Rust tests will follow.
describe('lanner-policy golden fixtures', () => {
  const f = buildFixtures();
  it('decide.json matches rules.ts', () => {
    expect(JSON.parse(readFileSync(FIXTURE_PATH, 'utf8'))).toEqual(f.decide);
  });
  it('router.json is current', () => {
    expect(JSON.parse(readFileSync(ROUTER_FIXTURE_PATH, 'utf8'))).toEqual(f.router);
  });
  it('covers every hold reason and a payment', () => {
    const seen = new Set(f.decide.map((c) => (c.expected.pay ? 'pay' : c.expected.reason)));
    expect(seen.size).toBe(10);
  });
});
