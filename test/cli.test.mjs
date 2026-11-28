// Offline tests: the CLI against a tiny fake MCP server (no Specimo account needed).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, existsSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const BIN = fileURLToPath(new URL('../bin/specimo.mjs', import.meta.url));
const TOKEN = 'adp_test_token_123';
const calls = [];
const tools = {
  get_project_context: () => '# Design context: Demo shop\n\nToken scope: `read`\n',
  export_tokens: ({ format }) => (format === 'css' ? '// tokens.css\n:root { --color-brand: #6d4aff; }\n' : `// tokens.${format}\nx`),
  list_screens: () => [{ key: 'checkout', status: 'approved', route: '/checkout', name: 'Checkout' }],
  export_screen: ({ screen }) => ({
    screen, version: 3, approved: true, componentName: 'Checkout',
    files: [{ path: 'Checkout.tsx', content: 'export default function Checkout() { return null; }\n' }, { path: 'Checkout.css', content: '.checkout{}\n' }],
    mappedComponents: ['button'], inlinedComponents: [], styledComponents: ['pill'], states: ['default'], i18nKeys: [], todos: [],
  }),
};
let server, api;
before(async () => {
  server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c)).on('end', () => {
      if (req.headers.authorization !== `Bearer ${TOKEN}`) { res.writeHead(401).end(); return; }
      const { id, params } = JSON.parse(body);
      calls.push(params.name);
      const fn = tools[params.name];
      const out = fn ? fn(params.arguments ?? {}) : null;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(fn ? { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: typeof out === 'string' ? out : JSON.stringify(out) }] } } : { jsonrpc: '2.0', id, result: { isError: true, content: [{ type: 'text', text: 'unknown tool' }] } }));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  api = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());

const run = (args, { cwd, env = {} } = {}) => new Promise((resolve) => {
  const home = env.HOME ?? mkdtempSync(join(tmpdir(), 'specimo-home-'));
  execFile(process.execPath, [BIN, ...args], { cwd, env: { PATH: process.env.PATH, HOME: home, XDG_CONFIG_HOME: join(home, '.config'), SPECIMO_API: api, ...env } }, (err, stdout, stderr) => resolve({ code: err?.code ?? 0, stdout, stderr, home }));
});

test('--help and -v work without a token', async () => {
  const h = await run(['--help']);
  assert.equal(h.code, 0);
  assert.match(h.stdout, /Usage: specimo <command>/);
  const v = await run(['-v']);
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(v.stdout.trim(), pkg.version, '-v reports the published version');
});

test('without a token it explains how to get one', async () => {
  const r = await run(['screens']);
  assert.notEqual(r.code, 0);
  assert.match(r.stderr, /no token/);
});

test('a rejected token gets a clear message', async () => {
  const r = await run(['screens'], { env: { SPECIMO_TOKEN: 'adp_wrong' } });
  assert.notEqual(r.code, 0);
  assert.match(r.stderr, /rejected/);
});

test('login stores the token privately, outside the repo', async () => {
  const r = await run(['login', '--token', TOKEN]);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /Demo shop/);
  const file = join(r.home, '.config', 'specimo', 'credentials.json');
  assert.ok(existsSync(file), 'credentials file written');
  assert.equal(statSync(file).mode & 0o777, 0o600);
  const s = await run(['screens'], { env: { HOME: r.home } });
  assert.match(s.stdout, /checkout\tapproved\t\/checkout\tCheckout/);
});

test('tokens and screen write files to disk and report a short summary', async () => {
  const cwd = mkdtempSync(join(tmpdir(), 'specimo-repo-'));
  const env = { SPECIMO_TOKEN: TOKEN };
  const t = await run(['tokens', '--format', 'css', '--out', 'src/styles/tokens.css'], { cwd, env });
  assert.equal(t.code, 0, t.stderr);
  assert.match(readFileSync(join(cwd, 'src/styles/tokens.css'), 'utf8'), /--color-brand: #6d4aff/);
  const s = await run(['screen', 'checkout', '--out', 'src/screens'], { cwd, env });
  assert.equal(s.code, 0, s.stderr);
  assert.ok(existsSync(join(cwd, 'src/screens/Checkout.tsx')) && existsSync(join(cwd, 'src/screens/Checkout.css')));
  assert.match(s.stdout, /Imports your components: button/);
  assert.match(s.stdout, /No need to read the files back/);
  assert.doesNotMatch(s.stdout, /export default function/, 'file contents are not printed');
});

test('init links the repo and keeps one idempotent agent block', async () => {
  const cwd = mkdtempSync(join(tmpdir(), 'specimo-repo-'));
  writeFileSync(join(cwd, 'AGENTS.md'), '# Rules\n');
  const env = { SPECIMO_TOKEN: TOKEN };
  assert.equal((await run(['init'], { cwd, env })).code, 0);
  assert.equal((await run(['init'], { cwd, env })).code, 0);
  const md = readFileSync(join(cwd, 'AGENTS.md'), 'utf8');
  assert.equal(md.match(/specimo:start/g).length, 1);
  assert.match(md, /^# Rules/);
  const cfg = JSON.parse(readFileSync(join(cwd, '.specimo.json'), 'utf8'));
  assert.equal(cfg.project, 'Demo shop');
  assert.doesNotMatch(JSON.stringify(cfg) + md, new RegExp(TOKEN), 'token never written into the repo');
});
