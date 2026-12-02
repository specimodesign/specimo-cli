// Native token readers for `specimo import tokens` (E13): iOS (DSGN-257) and Android (DSGN-261). Deterministic,
// no dependencies. Same output shape as the web readers: { tokens: [{ name, type, value, modes?, source }], collections }.
import fs from 'node:fs';
import path from 'node:path';

const hex2 = (n) => Math.round(Math.max(0, Math.min(255, n))).toString(16).padStart(2, '0');
const toHex = (r, g, b, a = 1) => `#${hex2(r)}${hex2(g)}${hex2(b)}${a < 1 ? hex2(a * 255) : ''}`;
const camelToDots = (s) => s.replace(/([a-z0-9])([A-Z])/g, '$1.$2').replace(/([A-Z])([A-Z][a-z])/g, '$1.$2').toLowerCase().replace(/[-_\s]+/g, '.').replace(/[^a-z0-9.]/g, '').replace(/\.+/g, '.').replace(/^\.|\.$/g, '');

// ── iOS ──────────────────────────────────────────────────────────────────────
/** One component of an asset-catalog colour: "0.200", "51", "0x33". */
function component(v) {
  const s = String(v).trim();
  if (/^0x/i.test(s)) return parseInt(s, 16);
  const n = parseFloat(s);
  return n <= 1 && s.includes('.') ? n * 255 : n;
}
function colorsetValue(c) {
  const comp = c?.color?.components;
  if (!comp) return null;
  const a = comp.alpha !== undefined ? parseFloat(comp.alpha) : 1;
  return toHex(component(comp.red), component(comp.green), component(comp.blue), a);
}

/** An .xcassets folder (or a single .colorset): colour sets become tokens; dark appearances become theme:dark. */
export function readXcassets(dir, source) {
  const tokens = [];
  const sets = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory() && e.name.endsWith('.colorset')) sets.push(p);
      else if (e.isDirectory()) walk(p);
    }
  };
  if (dir.endsWith('.colorset')) sets.push(dir); else walk(dir);
  let dark = false;
  for (const set of sets.sort()) {
    const contents = JSON.parse(fs.readFileSync(path.join(set, 'Contents.json'), 'utf8'));
    const colors = contents.colors ?? [];
    const base = colors.find((c) => !c.appearances?.length);
    const night = colors.find((c) => c.appearances?.some((a) => a.appearance === 'luminosity' && a.value === 'dark'));
    const value = colorsetValue(base ?? colors[0]);
    if (!value) continue;
    const name = `color.${camelToDots(path.basename(set, '.colorset'))}`;
    const darkValue = night && colorsetValue(night);
    if (darkValue && darkValue !== value) dark = true;
    tokens.push({ name, type: 'color', value, source, ...(darkValue && darkValue !== value ? { modes: { 'theme:dark': darkValue } } : {}) });
  }
  return { tokens, collections: dark ? [{ name: 'theme', modes: ['light', 'dark'] }] : [] };
}

/** `0.2` or `51/255` or `51 / 255.0` → 0–255. */
function channel(s) {
  const t = String(s).trim();
  const div = t.match(/^([\d.]+)\s*\/\s*255(\.0)?$/);
  if (div) return parseFloat(div[1]);
  const n = parseFloat(t);
  return n <= 1 ? n * 255 : n;
}
/** Swift: Color/UIColor/Font/CGFloat constants inside `extension Color`, `enum Spacing`, `struct Theme`… */
export function readSwift(text, source) {
  const src = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  const tokens = [];
  // Track the enclosing type names by brace depth.
  const scope = [];
  let depth = 0;
  for (const line of src.split('\n')) {
    const open = line.match(/\b(?:extension|enum|struct|class)\s+([A-Za-z_][A-Za-z0-9_.]*)/);
    if (open && line.includes('{')) scope.push({ name: open[1].split('.').pop(), depth });
    const decl = line.match(/\b(?:static\s+)?(?:let|var)\s+([A-Za-z_][A-Za-z0-9_]*)\s*(?::\s*([A-Za-z.]+))?\s*=\s*(.+)$/);
    if (decl) {
      const [, prop, typeAnn, rhs0] = decl;
      const rhs = rhs0.trim().replace(/[\s;,}]+$/, '');
      const owner = scope.length ? scope[scope.length - 1].name : '';
      const ownerName = /^(Color|UIColor|NSColor)$/.test(owner) ? 'color' : /^(Font|UIFont)$/.test(owner) ? 'font' : camelToDots(owner);
      const name = [ownerName, camelToDots(prop)].filter(Boolean).join('.');
      let m;
      if ((m = rhs.match(/(?:Color|UIColor|NSColor)\s*\(\s*(?:red|r)\s*:\s*([^,]+),\s*(?:green|g)\s*:\s*([^,]+),\s*(?:blue|b)\s*:\s*([^,)]+)(?:,\s*(?:opacity|alpha|a)\s*:\s*([^)]+))?\)/))) {
        tokens.push({ name: name.startsWith('color.') ? name : `color.${name}`, type: 'color', value: toHex(channel(m[1]), channel(m[2]), channel(m[3]), m[4] ? parseFloat(m[4]) : 1), source });
      } else if ((m = rhs.match(/(?:Color|UIColor)\s*\(\s*hex\s*:\s*(?:"#?([0-9a-fA-F]{6,8})"|0x([0-9a-fA-F]{6,8}))/))) {
        tokens.push({ name: name.startsWith('color.') ? name : `color.${name}`, type: 'color', value: `#${(m[1] ?? m[2]).toLowerCase()}`, source });
      } else if ((m = rhs.match(/(?:Color|UIColor)\s*\(\s*(?:named:\s*)?"([^"]+)"/))) {
        tokens.push({ name: name.startsWith('color.') ? name : `color.${name}`, type: 'color', value: `{color.${camelToDots(m[1])}}`, source });
      } else if ((m = rhs.match(/(?:Font|UIFont)\.(?:system|systemFont)\s*\(\s*(?:size|ofSize)\s*:\s*([\d.]+)(?:\s*,\s*weight\s*:\s*\.?([a-zA-Z]+))?/))) {
        tokens.push({ name: `font.size.${camelToDots(prop)}`, type: 'typography', value: `${parseFloat(m[1])}px`, source });
        if (m[2]) tokens.push({ name: `font.weight.${camelToDots(prop)}`, type: 'other', value: { ultraLight: '100', thin: '200', light: '300', regular: '400', medium: '500', semibold: '600', bold: '700', heavy: '800', black: '900' }[m[2]] ?? '400', source });
      } else if ((m = rhs.match(/(?:Font|UIFont)\s*(?:\.custom|\(name)\s*\(\s*"([^"]+)"\s*,\s*size\s*:\s*([\d.]+)/)) || (m = rhs.match(/UIFont\(name:\s*"([^"]+)",\s*size:\s*([\d.]+)/))) {
        tokens.push({ name: `font.family.${camelToDots(prop)}`, type: 'font', value: `"${m[1]}"`, source });
        tokens.push({ name: `font.size.${camelToDots(prop)}`, type: 'typography', value: `${parseFloat(m[2])}px`, source });
      } else if ((typeAnn === 'CGFloat' || typeAnn === 'Double' || /^(spacing|space|padding|radius|corner|inset|size)/i.test(owner + prop)) && (m = rhs.match(/^(?:CGFloat\s*\()?\s*(-?[\d.]+)\s*\)?$/))) {
        const isRadius = /radius|corner/i.test(owner + prop);
        tokens.push({ name: isRadius && !/radius/.test(name) ? `radius.${camelToDots(prop)}` : name, type: isRadius ? 'radius' : 'spacing', value: `${parseFloat(m[1])}px`, source });
      }
    }
    depth += (line.match(/\{/g) ?? []).length - (line.match(/\}/g) ?? []).length;
    while (scope.length && depth <= scope[scope.length - 1].depth) scope.pop();
  }
  return { tokens, collections: [] };
}

// ── Android ──────────────────────────────────────────────────────────────────
/** #AARRGGBB (Android) → #RRGGBBAA; #RGB/#ARGB expanded. */
export function androidColor(v) {
  let h = v.trim().replace(/^#/, '');
  if (h.length === 3 || h.length === 4) h = [...h].map((c) => c + c).join('');
  if (h.length === 8) return `#${h.slice(2)}${h.slice(0, 2).toLowerCase() === 'ff' ? '' : h.slice(0, 2)}`.toLowerCase();
  return `#${h}`.toLowerCase();
}
const resName = (prefix, n) => `${prefix}.${n.toLowerCase().replace(/[_\s]+/g, '.')}`;

/** res/values*\/colors.xml, dimens.xml, themes.xml. values-night → theme:dark. */
export function readAndroidXml(text, file, source) {
  const night = /values-night/.test(file);
  const tokens = [];
  for (const m of text.matchAll(/<color\s+name="([^"]+)"\s*>\s*([^<]+?)\s*<\/color>/g)) {
    const value = m[2].startsWith('@color/') ? `{${resName('color', m[2].slice(7))}}` : androidColor(m[2]);
    tokens.push({ name: resName('color', m[1]), type: 'color', value, source, night });
  }
  for (const m of text.matchAll(/<dimen\s+name="([^"]+)"\s*>\s*([^<]+?)\s*<\/dimen>/g)) {
    const v = m[2].trim();
    const n = parseFloat(v);
    if (Number.isNaN(n)) continue;
    const isText = /sp$/.test(v) || /text|font/.test(m[1]);
    const isRadius = /radius|corner/.test(m[1]);
    tokens.push({ name: resName(isText ? 'font.size' : isRadius ? 'radius' : 'space', m[1].replace(/^(spacing|space|text|font|radius|corner)_/, '')), type: isText ? 'typography' : isRadius ? 'radius' : 'spacing', value: `${n}px`, source, night });
  }
  for (const m of text.matchAll(/<item\s+name="(?:android:)?(color[A-Za-z]+)"\s*>\s*@color\/([^<\s]+)\s*<\/item>/g)) {
    tokens.push({ name: `color.theme.${camelToDots(m[1].replace(/^color/, ''))}`, type: 'color', value: `{${resName('color', m[2])}}`, source, night });
  }
  return tokens;
}

/** Compose: Color.kt (val X = Color(0xFF…)), Theme.kt (light/darkColorScheme), Type.kt (TextStyle), .dp constants. */
export function readKotlin(text, source) {
  const src = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  const tokens = [];
  const colorVal = new Map();
  for (const m of src.matchAll(/\bval\s+([A-Za-z_][A-Za-z0-9_]*)\s*(?::\s*Color)?\s*=\s*Color\s*\(\s*0x([0-9a-fA-F]{8})\s*\)/g)) {
    const name = `color.${camelToDots(m[1])}`;
    colorVal.set(m[1], name);
    tokens.push({ name, type: 'color', value: androidColor(m[2]), source });
  }
  for (const m of src.matchAll(/\bval\s+([A-Za-z_][A-Za-z0-9_]*)\s*(?::\s*Dp)?\s*=\s*(-?[\d.]+)\.dp\b/g)) {
    const isRadius = /radius|corner/i.test(m[1]);
    tokens.push({ name: `${isRadius ? 'radius' : 'space'}.${camelToDots(m[1].replace(/^(spacing|space|radius|corner)/i, '')) || camelToDots(m[1])}`, type: isRadius ? 'radius' : 'spacing', value: `${parseFloat(m[2])}px`, source });
  }
  // Colour schemes: lightColorScheme(primary = Purple40, …) → color.scheme.primary → {color.purple40}; dark as a mode.
  const schemes = {};
  for (const m of src.matchAll(/\b(light|dark)ColorScheme\s*\(([\s\S]*?)\)\s*(?:\n|$)/g)) {
    for (const a of m[2].matchAll(/([a-zA-Z]+)\s*=\s*([A-Za-z_][A-Za-z0-9_]*|Color\(0x[0-9a-fA-F]{8}\))/g)) {
      const ref = a[2].startsWith('Color(') ? androidColor(a[2].match(/0x([0-9a-fA-F]{8})/)[1]) : colorVal.has(a[2]) ? `{${colorVal.get(a[2])}}` : `{color.${camelToDots(a[2])}}`;
      (schemes[`color.scheme.${camelToDots(a[1])}`] ??= {})[m[1]] = ref;
    }
  }
  let dark = false;
  for (const [name, v] of Object.entries(schemes)) {
    const value = v.light ?? v.dark;
    if (v.dark && v.light && v.dark !== v.light) dark = true;
    tokens.push({ name, type: 'color', value, source, ...(v.dark && v.light && v.dark !== v.light ? { modes: { 'theme:dark': v.dark } } : {}) });
  }
  // Typography: bodyLarge = TextStyle(fontSize = 16.sp, fontWeight = FontWeight.Bold, lineHeight = 24.sp)
  for (const m of src.matchAll(/([a-zA-Z]+)\s*=\s*TextStyle\s*\(([\s\S]*?)\)/g)) {
    const key = camelToDots(m[1]);
    const size = m[2].match(/fontSize\s*=\s*([\d.]+)\.sp/);
    const line = m[2].match(/lineHeight\s*=\s*([\d.]+)\.sp/);
    const weight = m[2].match(/fontWeight\s*=\s*FontWeight\.([A-Za-z]+)|FontWeight\((\d+)\)/);
    if (size) tokens.push({ name: `font.size.${key}`, type: 'typography', value: `${parseFloat(size[1])}px`, source });
    if (line) tokens.push({ name: `line.height.${key}`, type: 'typography', value: `${parseFloat(line[1])}px`, source });
    if (weight) tokens.push({ name: `font.weight.${key}`, type: 'other', value: weight[2] ?? { Thin: '100', ExtraLight: '200', Light: '300', Normal: '400', Medium: '500', SemiBold: '600', Bold: '700', ExtraBold: '800', Black: '900' }[weight[1]] ?? '400', source });
  }
  return { tokens, collections: dark ? [{ name: 'theme', modes: ['light', 'dark'] }] : [] };
}

/** Android resource files merged: values-night values become the theme:dark mode of the same name. */
export function mergeNight(tokens) {
  const byName = new Map();
  let dark = false;
  for (const t of tokens.filter((x) => !x.night)) byName.set(t.name, (({ night, ...r }) => r)(t));
  for (const t of tokens.filter((x) => x.night)) {
    const base = byName.get(t.name);
    if (base) { if (base.value !== t.value) { base.modes = { ...(base.modes ?? {}), 'theme:dark': t.value }; dark = true; } }
    else byName.set(t.name, (({ night, ...r }) => r)(t));
  }
  return { tokens: [...byName.values()], collections: dark ? [{ name: 'theme', modes: ['light', 'dark'] }] : [] };
}
