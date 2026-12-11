import { defineConfig } from './intake-deps/node_modules/vitest/dist/config.js';
export default defineConfig({ test: { include: ['intake.test.ts'], root: __dirname } });
