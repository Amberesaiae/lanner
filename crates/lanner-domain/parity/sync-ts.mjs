// Copies the TS domain sources under test from the read-only lanner checkout (default /tmp/lanner-ro).
import { cpSync, mkdirSync } from 'node:fs';
const src = `${process.env.LANNER_RO ?? '/tmp/lanner-ro'}/frontend/src/domain`;
mkdirSync('ts', { recursive: true });
for (const f of ['types', 'amounts', 'engine', 'rules', 'invoice', 'intake', 'diff', 'notices']) cpSync(`${src}/${f}.ts`, `ts/${f}.ts`);
