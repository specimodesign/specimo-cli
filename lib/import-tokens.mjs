// `specimo import tokens` (DSGN-248, E13): read design tokens from a codebase, deterministically, with no
// dependencies. Each reader returns { tokens: [{ name, type, value, modes?, source }], collections: [{ name, modes }] }
// in Specimo's token shape (dotted names; aliases as {other.token}; per-mode values keyed "collection:mode").
//
// Web: CSS custom properties (:root, dark blocks, Tailwind v4 @theme), tailwind.config.*, DTCG / Style Dictionary JSON,
// JS/TS token objects. React Native, iOS and Android readers are added alongside (DSGN-252/257/261).
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import os from 'node:os';
import { readXcassets, readSwift, readAndroidXml, readKotlin, mergeNight } from './import-native-tokens.mjs';

// ── classification ───────────────────────────────────────────────────────────
const COLOR_RE = /^(#[0-9a-f]{3,8}|rgba?\([^)]*\)|hsla?\([^)]*\)|oklch\([^)]*\)|oklab\([^)]*\)|transparent|currentcolor)$/i;
const LENGTH_RE = /^-?[\d.]+(px|rem|em|pt|dp|%)?$/;
export const isColor = (v) => COLOR_RE.test(String(v).trim());

/** Specimo token type from a dotted name and a value: color, spacing, radius, shadow, font, typography or other. */
export function typeOf(name, value) {
  const n = name.toLowerCase();
  const v = String(value).trim();
  if (/^\{.+\}$/.test(v)) return null; // aliases take the target's type (resolved later)
  if (isColor(v)) return 'color';
  if (/weight|opacity|z.?index|duration|easing|ratio|scale|breakpoint/.test(n) && !/[a-z]{2,}$/i.test(v.replace(/px|rem|em|ms|s$/, ''))) return 'other';
  if (/shadow|elevation/.test(n)) return 'shadow';
  if (/radi(us|i)|rounded|corner/.test(n) && LENGTH_RE.test(v)) return 'radius';
  if (/font.?(family|face)|^font\.(sans|serif|mono|body|heading|display)|typeface/.test(n) || (/font/.test(n) && /[a-z]/i.test(v) && !LENGTH_RE.test(v) && !/^\d+$/.test(v))) return 'font';
  if (/font.?size|text.?size|font.?weight|line.?height|letter.?spacing|leading|tracking/.test(n) || ((/^typography\.|^text\.|^type\./.test(n)) && LENGTH_RE.test(v))) return 'typography';
  if (/space|spacing|gap|padding|margin|inset|size|width|height|gutter/.test(n) && LENGTH_RE.test(v)) return 'spacing';
  if (LENGTH_RE.test(v) && v !== '0') return 'spacing';
  return 'other';
}

const cleanName = (s) =>
  s
    .replace(/^--/, '')
    .replace(/([a-z0-9])([A-Z])/g, '$1.$2')
    .toLowerCase()
    .replace(/[-_\s/]+/g, '.')
    .replace(/[^a-z0-9.]/g, '')
    .replace(/\.+/g, '.')
    .replace(/^\.|\.$/g, '');
export const tokenName = (parts) => cleanName(Array.isArray(parts) ? parts.filter((p) => p !== 'DEFAULT' && p !== '$value').join('.') : parts);

/** Fill in alias types from their targets; drop tokens Specimo can't hold (empty, functions, too long). */
function finish(tokens) {
  const byName = new Map(tokens.map((t) => [t.name, t]));
  const out = [];
  for (const t of tokens) {
    if (!t.name || t.name.length > 96 || t.value === '' || t.value === undefined || String(t.value).length > 500) continue;
    let type = t.type;
    for (let seen = 0, cur = t; !type && seen < 10; seen++) {
      const target = String(cur.value).match(/^\{(.+)\}$/)?.[1];
      cur = target && byName.get(target);
      if (!cur) break;
      type = cur.type ?? typeOf(cur.name, cur.value);
    }
    type = type ?? 'other';
    // Specimo's spacing and radius tokens are lengths with a unit (or 0, calc(), var(), an alias).
    const v = String(t.value).trim();
    if ((type === 'spacing' || type === 'radius') && !/^\{.+\}$/.test(v) && !/^(0|-?[\d.]+(px|rem|em|%|vh|vw|pt)|calc\(.*\)|var\(.*\)|clamp\(.*\)|min\(.*\)|max\(.*\))$/.test(v)) type = 'other';
    out.push({ ...t, type, value: String(t.value) });
  }
  return out;
}

// ── CSS custom properties ────────────────────────────────────────────────────
const MODE_SELECTORS = [
  { re: /\[data-theme=["']?([a-z0-9-]+)["']?\]/i, collection: 'theme' },
  { re: /\[data-mode=["']?([a-z0-9-]+)["']?\]/i, collection: 'theme' },
  { re: /(?:^|\s|,)\.(dark|light|dim|high-contrast)\b/i, collection: 'theme' },
  { re: /\[data-density=["']?([a-z0-9-]+)["']?\]/i, collection: 'density' },
];

/** Blocks of `--x: y` declarations with their selector (handles nesting inside @media / @layer / @theme). */
function cssBlocks(css) {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const blocks = [];
  const stack = [];
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '{') {
      stack.push({ selector: text.slice(start, i).trim(), body: i + 1 });
      start = i + 1;
    } else if (ch === '}') {
      const open = stack.pop();
      if (open) {
        const body = text.slice(open.body, i);
        const own = body.replace(/\{[^{}]*\}/g, '');
        const decls = [...own.matchAll(/(--[a-zA-Z0-9_-]+)\s*:\s*([^;]+);?/g)].map((m) => [m[1], m[2].trim()]);
        if (decls.length) blocks.push({ selector: open.selector, parents: stack.map((s) => s.selector), decls });
      }
      start = i + 1;
    } else if (ch === ';' && !stack.length) start = i + 1;
  }
  return blocks;
}

export function readCss(text, source) {
  const base = new Map();
  const modes = new Map(); // name → { "theme:dark": v }
  const collections = new Map();
  for (const b of cssBlocks(text)) {
    const ctx = [b.selector, ...b.parents].join(' ');
    let mode = null;
    if (/prefers-color-scheme:\s*dark/i.test(ctx)) mode = { collection: 'theme', mode: 'dark' };
    for (const m of MODE_SELECTORS) {
      const hit = b.selector.match(m.re);
      if (hit) mode = { collection: m.collection, mode: hit[1].toLowerCase() };
    }
    for (const [prop, raw] of b.decls) {
      const name = tokenName(prop);
      const value = raw.replace(/var\(\s*(--[a-zA-Z0-9_-]+)\s*\)/g, (_, v) => `{${tokenName(v)}}`).replace(/\s*!important$/, '');
      if (mode && !(mode.collection === 'theme' && mode.mode === 'light')) {
        if (!collections.has(mode.collection)) collections.set(mode.collection, new Set([mode.collection === 'theme' ? 'light' : 'default']));
        collections.get(mode.collection).add(mode.mode);
        modes.set(name, { ...(modes.get(name) ?? {}), [`${mode.collection}:${mode.mode}`]: value });
      } else if (!base.has(name) || /:root|@theme|html/.test(ctx)) base.set(name, value);
    }
  }
  const tokens = [...base.entries()].map(([name, value]) => ({ name, type: typeOf(name, value), value, source, ...(modes.has(name) ? { modes: modes.get(name) } : {}) }));
  return { tokens: finish(tokens), collections: [...collections.entries()].map(([name, ms]) => ({ name, modes: [...ms] })) };
}

// ── DTCG / Style Dictionary JSON ─────────────────────────────────────────────
const DTCG_TYPE = { color: 'color', dimension: 'spacing', spacing: 'spacing', sizing: 'spacing', borderRadius: 'radius', radius: 'radius', fontFamily: 'font', fontFamilies: 'font', shadow: 'shadow', boxShadow: 'shadow', fontSize: 'typography', fontSizes: 'typography', fontWeight: 'typography', fontWeights: 'typography', lineHeight: 'typography', lineHeights: 'typography', typography: 'typography' };

export function readTokenJson(doc, source) {
  const tokens = [];
  const walk = (node, parts, inheritedType) => {
    if (!node || typeof node !== 'object') return;
    const type = node.$type ?? node.type ?? inheritedType;
    const value = node.$value ?? (typeof node.value !== 'object' || node.value === null ? node.value : undefined) ?? (node.value && typeof node.value === 'object' && !Array.isArray(node.value) && Object.keys(node).some((k) => k === 'type') ? node.value : undefined);
    if (value !== undefined && (node.$value !== undefined || (node.value !== undefined && typeof node.value !== 'object') || (typeof node.value === 'object' && node.type))) {
      const name = tokenName(parts);
      const v = typeof value === 'object' ? shadowOrComposite(value) : String(value).replace(/\{([^}]+)\}/g, (_, r) => `{${tokenName(r)}}`);
      if (v !== null) tokens.push({ name, type: DTCG_TYPE[type] ?? typeOf(name, v), value: v, source });
      return;
    }
    for (const [k, child] of Object.entries(node)) if (!k.startsWith('$')) walk(child, [...parts, k], type);
  };
  walk(doc, [], undefined);
  return { tokens: finish(tokens), collections: [] };
}
function shadowOrComposite(v) {
  const one = (s) => (s && typeof s === 'object' && ('offsetX' in s || 'x' in s) ? `${s.offsetX ?? s.x ?? 0} ${s.offsetY ?? s.y ?? 0} ${s.blur ?? 0} ${s.spread ?? 0} ${s.color ?? 'rgba(0,0,0,0.1)'}`.replace(/(^|\s)(\d+)(?=\s)/g, '$1$2px') : null);
  if (Array.isArray(v)) { const parts = v.map(one); return parts.every(Boolean) ? parts.join(', ') : null; }
  return one(v);
}

// ── JS/TS modules (token objects, tailwind.config.*) ─────────────────────────
// React Native theme files import react-native, Expo, Tamagui, Restyle…; in Node those are replaced by stand-ins
// whose factories return their input (StyleSheet.create(x) → x, createTokens(x) → x, Platform.select → the iOS value).
const STUBBED = /^(react|react-native|react-native-.+|@react-native\/.+|expo|expo-.+|@expo\/.+|tamagui|@tamagui\/.+|@shopify\/restyle|nativewind|styled-components\/native|@emotion\/native|@gluestack-ui\/.+|@gluestack-style\/.+)$/;
const STUB_SOURCE = `const id = (x) => x;
export const StyleSheet = { create: id, flatten: (s) => (Array.isArray(s) ? Object.assign({}, ...s.filter(Boolean)) : s), compose: (a, b) => ({ ...a, ...b }), hairlineWidth: 1, absoluteFill: {}, absoluteFillObject: {} };
export const Platform = { OS: 'ios', Version: 18, isPad: false, select: (o) => (o.ios !== undefined ? o.ios : o.native !== undefined ? o.native : o.default) };
export const Dimensions = { get: () => ({ width: 390, height: 844, scale: 3, fontScale: 1 }), addEventListener: () => ({ remove() {} }) };
export const PixelRatio = { get: () => 3, getFontScale: () => 1, roundToNearestPixel: id, getPixelSizeForLayoutSize: id };
export const Appearance = { getColorScheme: () => 'light', addChangeListener: () => ({ remove() {} }) };
export const I18nManager = { isRTL: false };
export const createTokens = id, createTamagui = id, createTheme = id, createFont = id, createMedia = id, createThemes = id, createBox = () => null, createText = () => null, createConfig = id, createStyle = id;
export const styled = () => () => null, css = id, cssInterop = id, remapProps = id;
export const View = 'View', Text = 'Text', Image = 'Image', Pressable = 'Pressable', ScrollView = 'ScrollView', TextInput = 'TextInput', TouchableOpacity = 'TouchableOpacity';
export const useColorScheme = () => 'light', useWindowDimensions = () => ({ width: 390, height: 844, scale: 3, fontScale: 1 }), useTheme = () => ({});
export const createContext = () => ({}), useState = (v) => [v, () => {}], useMemo = (f) => f(), useCallback = id, useEffect = () => {}, forwardRef = id, memo = id, Fragment = 'Fragment';
export default { StyleSheet, Platform, Dimensions, PixelRatio, Appearance, createTokens, createTamagui, createTheme, createFont, styled };`;

let loaderFile = null;
function stubLoader() {
  if (loaderFile) return loaderFile;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'specimo-import-'));
  const hooks = path.join(dir, 'hooks.mjs');
  fs.writeFileSync(hooks, `const RE = ${STUBBED};\nconst SRC = ${JSON.stringify(STUB_SOURCE)};\nexport async function resolve(s, c, next) { return RE.test(s) ? { url: 'specimo-stub:' + s, shortCircuit: true } : next(s, c); }\nexport async function load(u, c, next) { return u.startsWith('specimo-stub:') ? { format: 'module', source: SRC, shortCircuit: true } : next(u, c); }\n`);
  loaderFile = path.join(dir, 'register.mjs');
  fs.writeFileSync(loaderFile, `import { register } from 'node:module';\nregister(${JSON.stringify(pathToFileURL(hooks).href)});\n`);
  return loaderFile;
}

/** Imports a JS or TS module and returns its exports (TS via Node's type stripping; RN libraries stubbed). */
export function loadModule(file) {
  const abs = path.resolve(file);
  const script = `import(${JSON.stringify(pathToFileURL(abs).href)}).then(m => process.stdout.write(JSON.stringify(m, (k, v) => typeof v === 'function' ? undefined : v))).catch(e => { process.stderr.write(String(e && e.message || e)); process.exit(1); })`;
  const base = ['--no-warnings', '--import', pathToFileURL(stubLoader()).href, '--input-type=module', '-e', script];
  const args = /\.(ts|mts|cts|tsx)$/.test(abs) ? ['--experimental-strip-types', ...base] : base;
  const r = spawnSync(process.execPath, args, { cwd: path.dirname(abs), encoding: 'utf8', maxBuffer: 50 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`couldn't load ${file}: ${(r.stderr || '').split('\n')[0]}`);
  return JSON.parse(r.stdout || '{}');
}

/** Leaves of a plain object as tokens: { colors: { brand: { 500: '#..' } } } → color.brand.500. */
export function readObject(obj, source, prefix = []) {
  const tokens = [];
  const walk = (node, parts) => {
    if (node === null || node === undefined) return;
    // Motion (durations, springs, easings) is not a size: a 150 ms fade is 150, never 150px.
    const motion = parts.some((p) => /^(motion|animation|animations|transition|transitions|duration|durations|delay|easing|easings|spring|springs)$/i.test(p)) || /(Ms|Duration|Delay|damping|stiffness|mass|velocity)$/.test(parts.at(-1) ?? '');
    // A React Native shadow recipe is one shadow, not five numbers.
    if (typeof node === 'object' && !Array.isArray(node) && ('shadowOffset' in node || 'shadowRadius' in node) && ('shadowColor' in node || 'shadowOpacity' in node)) {
      const hex = String(node.shadowColor ?? '#000').trim().replace(/^#/, '');
      const full = hex.length === 3 ? hex.split('').map((c) => c + c).join('') : hex;
      const rgb = /^[0-9a-f]{6}$/i.test(full) ? [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16)) : [0, 0, 0];
      const name = tokenName([...prefix, ...parts]);
      tokens.push({ name, type: 'shadow', value: `${Number(node.shadowOffset?.width ?? 0)}px ${Number(node.shadowOffset?.height ?? 0)}px ${Number(node.shadowRadius ?? 0)}px rgba(${rgb.join(', ')}, ${Number(node.shadowOpacity ?? 1)})`, source });
      return;
    }
    if (typeof node === 'string' || typeof node === 'number') {
      const value = typeof node === 'number' && !motion && !/weight|opacity|z.?index|ratio|scale/i.test(parts.join('.')) ? `${node}px` : String(node);
      const name = tokenName([...prefix, ...parts]);
      tokens.push({ name, type: motion ? 'other' : typeOf(name, value), value, source });
      return;
    }
    if (Array.isArray(node)) {
      if (node.every((x) => typeof x === 'string')) {
        const name = tokenName([...prefix, ...parts]);
        // fontFamily: ['Inter', 'sans-serif']; fontSize: ['14px', { lineHeight: '20px' }] keeps the first entry.
        const value = /font.?family|^font\.(sans|serif|mono)/i.test(name) || parts[0] === 'fontFamily' ? node.map((f) => (/\s/.test(f) && !/^["']/.test(f) ? `"${f}"` : f)).join(', ') : node[0];
        tokens.push({ name, type: parts[0] === 'fontFamily' ? 'font' : typeOf(name, value), value, source });
      } else if (typeof node[0] === 'string') walk(node[0], parts);
      return;
    }
    if (typeof node === 'object') for (const [k, v] of Object.entries(node)) walk(v, [...parts, k]);
  };
  walk(obj, []);
  return finish(tokens);
}

const TAILWIND_KEYS = { colors: 'color', spacing: 'space', borderRadius: 'radius', fontFamily: 'font.family', fontSize: 'font.size', fontWeight: 'font.weight', lineHeight: 'line.height', boxShadow: 'shadow', letterSpacing: 'letter.spacing' };
export function readTailwindConfig(cfg, source) {
  const theme = cfg?.default?.theme ?? cfg?.theme ?? {};
  const merged = { ...theme, ...(theme.extend ?? {}) };
  const tokens = [];
  for (const [key, prefix] of Object.entries(TAILWIND_KEYS)) {
    const section = { ...(theme[key] && typeof theme[key] === 'object' ? theme[key] : {}), ...(merged[key] && typeof merged[key] === 'object' ? merged[key] : {}) };
    const fixed = Object.fromEntries(Object.entries(section).filter(([, v]) => typeof v !== 'function'));
    for (const t of readObject(fixed, source, prefix.split('.'))) {
      tokens.push({ ...t, type: key === 'colors' ? (isColor(t.value) ? 'color' : t.type) : key === 'borderRadius' ? 'radius' : key === 'spacing' ? 'spacing' : key === 'fontFamily' ? 'font' : key === 'boxShadow' ? 'shadow' : key.startsWith('font') || key === 'lineHeight' || key === 'letterSpacing' ? 'typography' : t.type });
    }
  }
  return { tokens: finish(tokens), collections: [] };
}

// ── entry ────────────────────────────────────────────────────────────────────
/** Reads one file by its kind; returns { tokens, collections, kind }. */
export function readTokenFile(file) {
  const source = path.relative(process.cwd(), path.resolve(file)) || file;
  const base = path.basename(file);
  // Native (DSGN-257/261): asset catalogs, Swift, Android resources, Compose.
  if (/\.(xcassets|colorset)\/?$/.test(file) && fs.statSync(file).isDirectory()) return { kind: 'xcassets', ...readXcassets(file.replace(/\/$/, ''), source) };
  if (/\.swift$/.test(file)) return { kind: 'swift', ...readSwift(fs.readFileSync(file, 'utf8'), source) };
  if (/\.xml$/.test(file) && /res\/values/.test(path.resolve(file))) return { kind: 'android-xml', ...mergeNight(readAndroidXml(fs.readFileSync(file, 'utf8'), path.resolve(file), source)) };
  if (/\.kt$/.test(file)) return { kind: 'compose', ...readKotlin(fs.readFileSync(file, 'utf8'), source) };
  if (/\.(css|scss|less|pcss)$/i.test(file)) return { kind: 'css', ...readCss(fs.readFileSync(file, 'utf8'), source) };
  if (/\.json$/i.test(file)) return { kind: 'json', ...readTokenJson(JSON.parse(fs.readFileSync(file, 'utf8')), source) };
  if (/^tailwind\.config\.(js|cjs|mjs|ts|mts|cts)$/.test(base)) return { kind: 'tailwind', ...readTailwindConfig(loadModule(file), source) };
  if (/\.(js|cjs|mjs|ts|mts|cts)$/i.test(file)) {
    const mod = loadModule(file);
    const exportsObj = Object.fromEntries(Object.entries(mod).filter(([k, v]) => k !== 'default' && v && typeof v === 'object'));
    const root = Object.keys(exportsObj).length ? exportsObj : mod.default ?? {};
    // A single exported object (e.g. `export const tokens = {…}`) contributes its contents, not its own name.
    const keys = Object.keys(root);
    const obj = keys.length === 1 && /^(tokens?|theme|design.?tokens|ds)$/i.test(keys[0]) ? root[keys[0]] : root;
    return { kind: 'module', tokens: readObject(obj, source), collections: [] };
  }
  throw new Error(`don't know how to read tokens from ${file} (css, json, tailwind.config.*, js/ts modules, .xcassets, .swift, res/values*/*.xml, .kt)`);
}

/** Several files merged; later files win on the same name; collections unioned. */
export function readTokenFiles(files) {
  const byName = new Map();
  const collections = new Map();
  const kinds = [];
  // Android resources: values/ and values-night/ files merge into one set (night values become theme:dark).
  const xml = files.filter((f) => /\.xml$/.test(f) && /res\/values/.test(path.resolve(f)));
  if (xml.length) {
    const raw = xml.flatMap((f) => readAndroidXml(fs.readFileSync(f, 'utf8'), path.resolve(f), path.relative(process.cwd(), path.resolve(f))));
    const merged = mergeNight(raw);
    kinds.push(...xml.map((f) => ({ file: f, kind: 'android-xml', count: raw.filter((t) => t.source === path.relative(process.cwd(), path.resolve(f))).length })));
    for (const t of merged.tokens) byName.set(t.name, t);
    for (const c of merged.collections) collections.set(c.name, [...new Set([...(collections.get(c.name) ?? []), ...c.modes])]);
  }
  for (const f of files.filter((x) => !xml.includes(x))) {
    const r = readTokenFile(f);
    kinds.push({ file: f, kind: r.kind, count: r.tokens.length });
    for (const t of r.tokens) byName.set(t.name, { ...byName.get(t.name), ...t, modes: { ...(byName.get(t.name)?.modes ?? {}), ...(t.modes ?? {}) } });
    for (const c of r.collections) collections.set(c.name, [...new Set([...(collections.get(c.name) ?? []), ...c.modes])]);
  }
  const tokens = [...byName.values()].map((t) => (Object.keys(t.modes ?? {}).length ? t : (({ modes, ...rest }) => rest)(t)));
  return { tokens, collections: [...collections.entries()].map(([name, modes]) => ({ name, modes })), files: kinds };
}

/**
 * Tokens whose references ({other.token}) point at nothing in the import or the project can't be saved: they're set
 * outside these files (e.g. next/font defines --font-geist-sans at runtime). Returns { tokens, skipped }; dropping a
 * token can strand others that point at it, so this repeats until stable.
 */
export function dropUnresolved(tokens, existingNames = []) {
  let keep = [...tokens];
  const skipped = [];
  for (let changed = true; changed; ) {
    changed = false;
    const known = new Set([...existingNames, ...keep.map((t) => t.name)]);
    const next = [];
    for (const t of keep) {
      const refs = [String(t.value), ...Object.values(t.modes ?? {}).map(String)].flatMap((v) => [...v.matchAll(/\{([^}]+)\}/g)].map((m) => m[1]));
      const missing = refs.filter((r) => !known.has(r));
      if (missing.length) { skipped.push({ name: t.name, missing }); changed = true; } else next.push(t);
    }
    keep = next;
  }
  return { tokens: keep, skipped };
}

