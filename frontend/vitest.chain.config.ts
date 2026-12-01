import { defineConfig } from 'vitest/config';

/** Runs the same ChainPort conformance suite against the REAL contracts on a local Hardhat node. */
export default defineConfig({
  test: {
    include: ['src/**/*.chain.test.ts'],
    environment: 'node',
    globalSetup: ['tests/chain/global-setup.ts'],
    testTimeout: 60_000,
    hookTimeout: 120_000,
    fileParallelism: false,
  },
});
