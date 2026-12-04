#!/usr/bin/env node
// Specimo CLI (DSGN-133). A thin client over the Specimo MCP server: files go straight to disk, so they never pass
// through an agent's context. Zero dependencies, Node 20+.
//
// Token: --token, then $SPECIMO_TOKEN, then ~/.config/specimo/credentials.json (written by `specimo login`, mode 0600).
// API:   --api, then $SPECIMO_API, then .specimo.json in the repo, then https://api.specimo.design.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import readline from 'node:readline';

// `specimo check …` (DSGN-182) lives in @specimo/check (it needs a browser); keep this CLI dependency-free and delegate.
const importScreens = process.argv[2] === 'import' && (process.argv[3] === 'screens' || process.argv[3] === 'mappings' || (process.argv[3] === 'components' && !process.argv.includes('--storybook')));
if (process.argv[2] === 'check' || process.argv[2] === 'lint' || importScreens) {
  // `specimo lint tokens` (DSGN-196) and `specimo import screens` (DSGN-250, needs a browser) are the same package's subcommands.
  const args = process.argv[2] === 'lint' || importScreens ? process.argv.slice(2) : process.argv.slice(3);
  let bin = null;
  try {
    // The package's exports do not list package.json, so resolve its entry and walk up to the package folder.
    let dir = path.dirname(createRequire(path.join(process.cwd(), 'noop.js')).resolve('@specimo/check'));
    while (!existsSync(path.join(dir, 'bin', 'specimo-check.js')) && path.dirname(dir) !== dir) dir = path.dirname(dir);
    if (existsSync(path.join(dir, 'bin', 'specimo-check.js'))) bin = path.join(dir, 'bin', 'specimo-check.js');
  } catch {}
  const r = bin ? spawnSync(process.execPath, [bin, ...args], { stdio: 'inherit' }) : spawnSync(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['-y', '@specimo/check@latest', ...args], { stdio: 'inherit' });
  process.exit(r.status ?? 2);
}

const VERSION = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
const DEFAULT_API = 'https://api.specimo.design';
const TOKEN_FORMATS = ['css', 'scss', 'tailwind', 'json', 'swift', 'compose', 'android', 'react-native'];
const CRED_FILE = path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'specimo', 'credentials.json');
const BLOCK_START = '<!-- specimo:start -->';
const BLOCK_END = '<!-- specimo:end -->';

const HELP = `specimo ${VERSION}: your design system and screens, as files

Usage: specimo <command> [options]

  login --token <adp_…>          Save a project token for this machine (or set SPECIMO_TOKEN)
  init [--file AGENTS.md]        Link this repo: writes .specimo.json and an agent instructions block
  status                         Show the API, project and token scope in use
  context [--sections a,b] [--full]
                                 Print the project's compact design context
  tokens [--format css] [--out <file>]
                                 Write design tokens as code (${TOKEN_FORMATS.join(', ')})
  screens                        List screens with their status
  screen <key> [--out <dir>] [--target react|vue|angular|html|react-native|swiftui|compose] [--version approved|latest|<n>]
                                 Write a screen as code (React: <Name>.tsx + <Name>.css)
  component <key>                Print one component: variants, docs, code mappings
  delete screens|tokens|components <name|pattern>… [--dry-run] [--yes]
                                 Delete several at once; patterns like "color.legacy.*" match by name. Asks before
                                 deleting (scripts pass --yes). Screens and components can be restored for 30 days.
  call <tool> [json-args]        Call any Specimo MCP tool and print the result
  check [--base-url <url>] [--screen <key>]
                                 Compare your running app with the approved designs (uses @specimo/check)
  lint tokens [paths…]           Find hard-coded colours and sizes that should be design tokens
  lint screen <key>|--html file  Which platforms a screen exports to exactly (the portable profile)
  import tokens <files…> [--dry-run] [--platform web] [--source <name>]
                                 Move an existing app's tokens into Specimo (CSS variables, Tailwind config,
                                 DTCG/Style Dictionary JSON, JS/TS token objects); they wait in import review
  import components --base-url <url> --route /styleguide --component button=.btn [--dry-run]
                                 Capture components from the running app (or --storybook <url>); variants from matches
  import screens --base-url <url> --route / --route /events [--dry-run]
                                 Capture screens from the running app and import them as drafts (uses @specimo/check)
  import mappings [--components-file specimo.components.json] [--dry-run]
                                 Propose where each component lives in your code (the file's "code" section)

Options: --token <t>  --api <url>  --json (machine-readable output)  -h, --help  -v, --version
`;

const { values: opt, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    token: { type: 'string' }, api: { type: 'string' }, format: { type: 'string' }, out: { type: 'string' }, target: { type: 'string' },
    version: { type: 'string' }, sections: { type: 'string' }, full: { type: 'boolean' }, file: { type: 'string' }, json: { type: 'boolean' },
    'dry-run': { type: 'boolean' }, yes: { type: 'boolean', short: 'y' }, platform: { type: 'string' }, source: { type: 'string' }, storybook: { type: 'string' },
    help: { type: 'boolean', short: 'h' }, 'show-version': { type: 'boolean', short: 'v' },
  },
});

const die = (msg, code = 1) => { process.stderr.write(`specimo: ${msg}\n`); process.exit(code); };
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const findUp = (name, dir = process.cwd()) => { for (let d = dir; ; d = path.dirname(d)) { const f = path.join(d, name); if (fs.existsSync(f)) return f; if (path.dirname(d) === d) return null; } };
const repoConfigFile = () => findUp('.specimo.json');
const apiUrl = () => (opt.api || process.env.SPECIMO_API || readJson(repoConfigFile() ?? '')?.api || DEFAULT_API).replace(/\/+$/, '');
const token = () => opt.token || process.env.SPECIMO_TOKEN || readJson(CRED_FILE)?.[apiUrl()]?.token || null;

let rpcId = 0;
/** One MCP tools/call over Streamable HTTP (the server is stateless and answers with JSON). */
async function call(tool, args = {}) {
  const t = token();
  if (!t) die('no token. Run `specimo login --token <adp_…>` or set SPECIMO_TOKEN (Project → Connect agent in Specimo).');
  let res;
  try {
    res = await fetch(`${apiUrl()}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${t}`, 'user-agent': `specimo-cli/${VERSION}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method: 'tools/call', params: { name: tool, arguments: args } }),
    });
  } catch (e) { die(`cannot reach ${apiUrl()}: ${e.message}`); }
  if (res.status === 401) die('the token was rejected (revoked or expired). Create a new one in Specimo → Project → Connect agent.');
  const raw = await res.text();
  const body = raw.startsWith('event:') || raw.startsWith('data:') ? JSON.parse(raw.split('\n').find((l) => l.startsWith('data:')).slice(5)) : JSON.parse(raw);
  if (body.error) die(body.error.message ?? 'MCP error');
  const text = body.result?.content?.[0]?.text ?? '';
  if (body.result?.isError) die(text.replace(/^MCP error -?\d+:\s*/, ''));
  try { return JSON.parse(text); } catch { return text; }
}

function writeFile(file, content) {
  fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  fs.writeFileSync(file, content);
  return { file, bytes: Buffer.byteLength(content) };
}
const out = (human, data) => process.stdout.write((opt.json ? JSON.stringify(data, null, 2) : human) + '\n');

const AGENT_BLOCK = (project) => `${BLOCK_START}
## Specimo (design system)
This repo is linked to the Specimo project "${project}". Use the \`specimo\` CLI for anything that becomes a file; it
writes straight to disk, so the file never passes through your context:
- \`specimo tokens --format css --out src/styles/tokens.css\` (formats: ${TOKEN_FORMATS.join(', ')})
- \`specimo screen <key> --out src/screens\` (React files for an approved screen; \`--target vue|angular|html\` for those, \`--target react-native\` for React Native, \`--target swiftui\` for iOS, \`--target compose\` for Android; \`--version latest\` for a draft)
- \`specimo context\` (compact design context), \`specimo screens\`, \`specimo component <key>\`
- Moving an existing app into Specimo: you write the tokens, components and screens yourself with the MCP tools (\`specimo call <tool>\`), so a person finds a real design system and screens built from it. The CLI gives you the reference: \`specimo import tokens <files…>\` reads the theme (CSS, Tailwind, DTCG, TS objects, .xcassets, Swift, Android resources, Compose; tidy the result), and \`specimo import screens --base-url … --route /login=login --reference <dir>\` (at \`--viewport mobile\` and \`desktop\`) writes a picture and every element's measured box and styles per screen, sending nothing to Specimo; on native the snapshot folder of the capture helper is the reference. A screen imported as it is (\`specimo import screens\` without \`--reference\`, \`specimo import components\`) is a capture: a quick record or a draft, not the design. Screens and components import as real component instances when the app says which component an element is: write \`id@component:variant\` into the element's id (accessibilityIdentifier, testTag, testID), or map the ids it already has in \`specimo.components.json\` (\`{ "version": 1, "ids": { "login-submit": "button:primary", "*-card": "card" } }\`); \`specimo import mappings\` proposes the file's \`code\` section (where each component lives in code) for a person to approve. Use \`--dry-run\` first
- After a move, check it by eye and with the tool: open each saved screen's preview next to the app's picture, then \`specimo check --base-url … --version latest\` (web, at \`--viewport mobile\` and \`desktop\`) or \`specimo check --native ios|android --snapshots <dir> --version latest\`. A pixel percentage alone is not a verdict: look at weights, underlines, colours and wrapping. Fix differences in the token or component when shared, in the screen otherwise, at most five rounds a screen; the running app is the truth, so never redesign during a move. The full steps are the \`import_from_codebase\` prompt and the guide topic "Moving an existing app".
- \`specimo check --base-url http://localhost:3000 --screen <key>\` before opening a PR that implements a screen: it compares
  the running app with the approved design (keep the \`data-specimo-id\` attributes from exported code; never lower
  severities in .specimo.json to make it pass). If the "Specimo shipped parity" CI job fails, read its
  "For coding agents" block in the job log first: it lists every blocking difference and a fix prompt
An exported screen is complete (fonts, images, component styles): import it and load tokens.css once; don't read the
generated files back or fetch the same screen over MCP. Use the Specimo MCP tools for conversation: reviews, comments,
saving new screen versions. Never copy token values or re-create a screen by hand when the CLI can write it.
${BLOCK_END}`;

/** Prints an import plan (or result) from import_design. */
function printImport(r) {
  const p = r.plan;
  const line = (label, o) => {
    const parts = Object.entries(o).filter(([, v]) => v.length).map(([k, v]) => `${v.length} ${k}`);
    return parts.length ? `  ${label}: ${parts.join(', ')}` : null;
  };
  const lines = [
    `${r.applied ? 'Imported' : 'Plan (dry run, nothing written)'} · ${r.platform}`,
    p.collections?.length ? `  mode collections: + ${p.collections.join(', ')}` : null,
    line('tokens', p.tokens),
    line('components', p.components),
    line('screens', { create: p.screens.create, 'new version': p.screens.version, unchanged: p.screens.unchanged }),
    ...p.blocked.map((b) => `  ✗ ${b.screen}: ${b.nextSteps.join(' ')}`),
    r.report && (r.report.near.length || r.report.unmatched.length) ? `  values: ${r.report.exact} matched a token, ${r.report.near.length} close to one, ${r.report.unmatched.length} without a token` : null,
    r.applied ? '  Review imported tokens and components in Specimo → Design system → Import review.' : '  Run again without --dry-run to import.',
  ].filter(Boolean);
  out(lines.join('\n'), r);
}

const commands = {
  async import() {
    const what = positionals[1];
    if (what === 'tokens') {
      const { readTokenFiles } = await import('../lib/import-tokens.mjs');
      const files = positionals.slice(2);
      if (!files.length) die('usage: specimo import tokens <files…> (e.g. src/styles/tokens.css tailwind.config.ts)');
      for (const f of files) if (!fs.existsSync(f)) die(`no such file: ${f}`);
      let read;
      try { read = readTokenFiles(files); } catch (e) { die(e.message); }
      if (!read.tokens.length) die(`no tokens found in ${files.join(', ')}`);
      const { dropUnresolved } = await import('../lib/import-tokens.mjs');
      const existing = await call('get_tokens', {}).catch(() => null);
      const existingNames = (Array.isArray(existing) ? existing : existing?.tokens ?? []).map((t) => t.name).filter(Boolean);
      const resolved = dropUnresolved(read.tokens, existingNames);
      read.tokens = resolved.tokens;
      if (resolved.skipped.length && !opt.json) process.stdout.write(`  skipped ${resolved.skipped.length} token(s) that point at variables defined elsewhere: ${resolved.skipped.slice(0, 6).map((x) => `${x.name} → ${x.missing.join(', ')}`).join('; ')}${resolved.skipped.length > 6 ? ' …' : ''}\n`);
      const r = await call('import_design', { platform: opt.platform || 'web', source: opt.source || path.basename(process.cwd()), dryRun: !!opt['dry-run'], collections: read.collections.length ? read.collections : undefined, tokens: read.tokens });
      if (!opt.json) process.stdout.write(read.files.map((f) => `  ${f.file}: ${f.count} token(s) (${f.kind})`).join('\n') + '\n');
      return printImport(r);
    }
    if (what === 'components' && opt.storybook) {
      const r = await call('import_storybook', { url: opt.storybook });
      return out(`Importing ${opt.storybook} in the background: a component per story title, a variant per story, waiting in import review. Check progress with: specimo call import_storybook '{"status":true}'`, r);
    }
    die('usage: specimo import tokens <files…> [--dry-run] · specimo import components (--base-url <url> --route <path> --component key=selector | --storybook <url>) · specimo import screens --base-url <url> --route <path>… · specimo import mappings');
  },

  async login() {
    const t = opt.token || positionals[1];
    if (!t || !/^adp_/.test(t)) die('usage: specimo login --token <adp_…>');
    const creds = readJson(CRED_FILE) ?? {};
    creds[apiUrl()] = { token: t, savedAt: new Date().toISOString() };
    fs.mkdirSync(path.dirname(CRED_FILE), { recursive: true, mode: 0o700 });
    fs.writeFileSync(CRED_FILE, JSON.stringify(creds, null, 2), { mode: 0o600 });
    fs.chmodSync(CRED_FILE, 0o600);
    opt.token = t;
    const name = await projectName();
    out(`Saved token for ${apiUrl()} (project "${name}") in ${CRED_FILE}`, { api: apiUrl(), project: name, file: CRED_FILE });
  },

  async init() {
    const name = await projectName();
    const cfg = { api: apiUrl(), project: name };
    writeFile('.specimo.json', JSON.stringify(cfg, null, 2) + '\n');
    const target = opt.file || ['AGENTS.md', 'CLAUDE.md'].find((f) => fs.existsSync(f)) || 'AGENTS.md';
    const prev = fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : '';
    const block = AGENT_BLOCK(name);
    const next = prev.includes(BLOCK_START) ? prev.replace(new RegExp(`${BLOCK_START}[\\s\\S]*?${BLOCK_END}`), block) : `${prev}${prev && !prev.endsWith('\n') ? '\n' : ''}${prev ? '\n' : ''}${block}\n`;
    fs.writeFileSync(target, next);
    out(`Linked to "${name}". Wrote .specimo.json and the agent block in ${target}. The token stays out of the repo.`, { ...cfg, agentsFile: target });
  },

  async status() {
    const ctx = await call('get_project_context');
    const project = ctx.match(/^# Design context: (.+)$/m)?.[1] ?? '?';
    const scope = ctx.match(/Token scope: `([^`]+)`/)?.[1] ?? '?';
    out(`API ${apiUrl()}\nProject ${project}\nToken scope ${scope}`, { api: apiUrl(), project, scope });
  },

  async context() {
    const args = opt.full ? { detail: 'full' } : opt.sections ? { sections: opt.sections.split(',').map((s) => s.trim()) } : {};
    const ctx = await call('get_project_context', args);
    out(ctx, { context: ctx });
  },

  async tokens() {
    const format = opt.format || 'css';
    if (!TOKEN_FORMATS.includes(format)) die(`--format must be one of ${TOKEN_FORMATS.join(', ')}`);
    const text = await call('export_tokens', { format });
    const m = typeof text === 'string' ? text.match(/^(?:\/\/ (\S+)|\/\* (\S+) \*\/)\n([\s\S]*)$/) : null;
    const content = m ? m[3] : String(text);
    const file = opt.out || (m ? m[1] ?? m[2] : `tokens.${format}`);
    const w = writeFile(file, content);
    out(`Wrote ${w.file} (${format}, ${w.bytes} bytes)`, { ...w, format });
  },

  // DSGN-299: delete screens, tokens or components by name or glob pattern, in bulk.
  async delete() {
    const kinds = { screen: 'screens', screens: 'screens', token: 'tokens', tokens: 'tokens', component: 'components', components: 'components' };
    const kind = kinds[positionals[1]];
    const patterns = positionals.slice(2);
    if (!kind || !patterns.length) die('usage: specimo delete screens|tokens|components <name|pattern>… [--dry-run] [--yes]', 2);
    // What exists: names, plus why an item can't be deleted from here.
    let items;
    if (kind === 'screens') {
      const list = await call('list_screens');
      items = (Array.isArray(list) ? list : list.items ?? []).map((x) => ({ name: x.key, blocked: x.status && x.status !== 'draft' ? 'approved: only a person can delete it, in Specimo' : null }));
    } else if (kind === 'tokens') {
      const ds = await call('get_design_system');
      items = (ds.tokens ?? []).map((x) => ({ name: x.name, blocked: x.library ? `from the library "${x.library?.name ?? x.library}": change it there` : null }));
    } else {
      const ds = await call('get_design_system');
      items = (ds.components ?? []).map((x) => ({ name: x.key, blocked: x.library ? `from the library "${x.library?.name ?? x.library}": change it there` : null }));
    }
    const glob = (p) => new RegExp(`^${p.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`);
    const picked = new Map();
    const unmatched = [];
    for (const p of patterns) {
      const re = glob(p);
      const hits = items.filter((i) => re.test(i.name));
      if (!hits.length) unmatched.push(p);
      for (const h of hits) picked.set(h.name, h);
    }
    if (unmatched.length) die(`no ${kind} match ${unmatched.map((u) => `"${u}"`).join(', ')}. Nothing was deleted.`);
    const list = [...picked.values()];
    const blocked = list.filter((i) => i.blocked);
    if (blocked.length) die(`can't delete ${blocked.map((b) => `${b.name} (${b.blocked})`).join('; ')}. Leave ${blocked.length > 1 ? 'them' : 'it'} out. Nothing was deleted.`);
    const names = list.map((i) => i.name);
    const restorable = kind === 'tokens' ? 'Deleted tokens can\'t be restored.' : `Deleted ${kind} can be restored for 30 days (Project settings → Trash).`;
    if (opt['dry-run']) return out(`Would delete ${names.length} ${kind}:\n${names.map((n) => `  ${n}`).join('\n')}\n${restorable}`, { dryRun: true, kind, names });
    if (!opt.yes) {
      if (!process.stdin.isTTY) die(`refusing to delete ${names.length} ${kind} without confirmation: pass --yes (or --dry-run to see the list).`, 2);
      process.stderr.write(`Delete ${names.length} ${kind}?\n${names.map((n) => `  ${n}`).join('\n')}\n${restorable}\n`);
      const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
      // Ctrl-D or closed input counts as "no".
      const answer = await new Promise((r) => { rl.on('close', () => r('')); rl.question('Type "yes" to delete: ', r); });
      rl.close();
      if (answer.trim().toLowerCase() !== 'yes') die('cancelled. Nothing was deleted.', 1);
    }
    const tool = { screens: 'delete_screens', tokens: 'delete_tokens', components: 'delete_components' }[kind];
    const done = [];
    for (let i = 0; i < names.length; i += 200) {
      const chunk = names.slice(i, i + 200);
      const r = await call(tool, kind === 'tokens' ? { names: chunk } : { keys: chunk });
      if (kind === 'tokens') { if ((r.deleted ?? 0) < chunk.length) process.stderr.write(`specimo: ${chunk.length - (r.deleted ?? 0)} of these tokens were already gone\n`); done.push(...chunk); }
      else done.push(...(r.deleted ?? []));
    }
    out(`Deleted ${done.length} ${kind}:\n${done.map((n) => `  ${n}`).join('\n')}\n${restorable}`, { kind, deleted: done });
  },

  async screens() {
    const list = await call('list_screens');
    const rows = (Array.isArray(list) ? list : list.items ?? []).map((s) => `${s.key}\t${s.status}${s.route ? `\t${s.route}` : ''}\t${s.name}`);
    out(rows.join('\n') || 'No screens yet.', list);
  },

  async screen() {
    const key = positionals[1];
    if (!key) die('usage: specimo screen <key> [--out <dir>] [--target react|vue|angular|html|react-native|swiftui|compose] [--version approved|latest|<n>]');
    const version = opt.version ? (/^\d+$/.test(opt.version) ? Number(opt.version) : opt.version) : undefined;
    const r = await call('export_screen', { screen: key, ...(opt.target ? { target: opt.target } : {}), ...(version !== undefined ? { version } : {}) });
    const dir = opt.out || '.';
    const written = r.files.map((f) => writeFile(path.join(dir, f.path), f.content));
    const summary = [
      `Wrote ${written.map((w) => w.file).join(', ')} (screen "${r.screen}" v${r.version}${r.approved ? ', approved' : ', NOT approved'})`,
      r.mappedComponents.length ? `Imports your components: ${r.mappedComponents.join(', ')}` : '',
      r.inlinedComponents.length ? `Inlined (no code mapping yet): ${r.inlinedComponents.join(', ')}` : '',
      r.styledComponents?.length ? `Component styles included: ${r.styledComponents.join(', ')}` : '',
      r.states.length > 1 ? `States: ${r.states.join(', ')} (state prop)` : '',
      r.i18nKeys.length ? `i18n keys: ${r.i18nKeys.length} (t prop)` : '',
      r.todos.length ? `TODO:\n${r.todos.map((t) => `  - ${t}`).join('\n')}` : '',
      ...(['vue', 'angular', 'html'].includes(r.target)
        ? [`Complete: ${written.map((w) => w.file).join(', ')} render the screen as designed, with component styles included. Load the`,
           `design tokens once (specimo tokens --format css --out <path>/tokens.css)${r.todos.length ? ' and resolve the TODOs above' : ''}.`]
        : r.target === 'compose'
        ? [`Complete: ${r.componentName}.kt is the screen in Jetpack Compose; SpecimoSupport.kt holds its shared helpers. Add both to`,
           `the app module and the design tokens once (specimo tokens --format compose --out <dir>/DesignTokens.kt)${r.todos.length ? '; resolve the TODOs above' : ''}.`]
        : r.target === 'swiftui'
        ? [`Complete: ${r.componentName}.swift is the screen in SwiftUI; SpecimoSupport.swift holds its shared helpers. Add both to the`,
           `Xcode target and the design tokens once (specimo tokens --format swift --out <dir>/DesignTokens.swift)${r.todos.length ? '; resolve the TODOs above' : ''}.`]
        : r.target === 'react-native'
        ? [`Complete: ${r.componentName}.tsx (default export) is the screen in React Native primitives with its StyleSheet. Put the`,
           `design tokens next to it once (specimo tokens --format react-native --out <dir>/theme.ts)${r.todos.length ? ' and resolve the TODOs above' : ''}.`]
        : [`Complete: ${r.componentName}.tsx (default export) renders the screen as designed, with fonts, images and component styles`,
           `included. Import it, load tokens.css once (specimo tokens --format css --out <path>/tokens.css)${r.todos.length ? ' and resolve the TODOs above' : ''}.`]),
      'No need to read the files back or fetch the screen over MCP.',
    ].filter(Boolean).join('\n');
    out(summary, { ...r, files: written });
  },

  async component() {
    const key = positionals[1];
    if (!key) die('usage: specimo component <key>');
    const c = await call('get_component', { key });
    out(typeof c === 'string' ? c : JSON.stringify(c, null, 2), c);
  },

  async call() {
    const tool = positionals[1];
    if (!tool) die('usage: specimo call <tool> [json-args]');
    let args = {};
    if (positionals[2]) { try { args = JSON.parse(positionals[2]); } catch { die('json-args must be valid JSON'); } }
    const r = await call(tool, args);
    out(typeof r === 'string' ? r : JSON.stringify(r, null, 2), r);
  },
};

async function projectName() {
  const ctx = await call('get_project_context', { sections: ['brand'] });
  return ctx.match(/^# Design context: (.+)$/m)?.[1] ?? 'unknown';
}

const cmd = positionals[0];
if (opt['show-version']) out(VERSION, { version: VERSION });
else if (opt.help || !cmd) process.stdout.write(HELP);
else if (!commands[cmd]) die(`unknown command "${cmd}". Run specimo --help.`);
else await commands[cmd]();
