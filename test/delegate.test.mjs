// `specimo check`, `lint` and `import screens` run @specimo/check. A project that installed it must get its own copy,
// not a fresh download of the latest: its version is pinned for a reason, and CI may have no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const CLI = fileURLToPath(new URL('../bin/specimo.mjs', import.meta.url));

test('specimo check uses the @specimo/check installed in the project (its exports do not list package.json)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'specimo-delegate-'));
  const pkg = join(dir, 'node_modules', '@specimo', 'check');
  mkdirSync(join(pkg, 'bin'), { recursive: true });
  mkdirSync(join(pkg, 'src'), { recursive: true });
  writeFileSync(join(pkg, 'package.json'), JSON.stringify({ name: '@specimo/check', version: '9.9.9', type: 'module', exports: { '.': './src/index.js' }, bin: { 'specimo-check': 'bin/specimo-check.js' } }));
  writeFileSync(join(pkg, 'src', 'index.js'), 'export const x = 1;\n');
  writeFileSync(join(pkg, 'bin', 'specimo-check.js'), 'console.log("LOCAL CHECK " + process.argv.slice(2).join(" "));\n');
  // No network: if the CLI falls back to downloading, this fails instead of quietly passing.
  const r = spawnSync(process.execPath, [CLI, 'check', '--screen', 'home'], { cwd: dir, encoding: 'utf8', env: { ...process.env, npm_config_offline: 'true', npm_config_registry: 'http://127.0.0.1:9' } });
  assert.match(r.stdout, /LOCAL CHECK --screen home/, r.stdout + r.stderr);
  assert.equal(r.status, 0);
});
