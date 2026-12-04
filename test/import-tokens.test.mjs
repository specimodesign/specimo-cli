// DSGN-248 (E13): reading web tokens from a codebase — CSS variables, Tailwind config and v4 @theme, DTCG / Style
// Dictionary JSON, JS/TS token objects.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readObject, readCss, readTokenJson, readTokenFile, readTokenFiles, typeOf } from '../lib/import-tokens.mjs';

const byName = (r) => Object.fromEntries(r.tokens.map((t) => [t.name, t]));

test('CSS: :root values, var() aliases, dark blocks as theme modes, types inferred', () => {
  const css = `/* tokens */
:root {
  --color-gray-900: #111827;
  --color-text: var(--color-gray-900);
  --color-bg: #ffffff;
  --space-4: 1rem;
  --radius-md: 8px;
  --shadow-card: 0 1px 2px rgba(0,0,0,.1);
  --font-sans: "Inter", system-ui, sans-serif;
  --font-size-lg: 18px;
}
[data-theme="dark"] { --color-bg: #0b0b10; }
@media (prefers-color-scheme: dark) { :root { --color-text: #f9fafb; } }
.unrelated { color: red; }`;
  const r = readCss(css, 'tokens.css');
  const t = byName(r);
  assert.equal(t['color.text'].value, '{color.gray.900}');
  assert.equal(t['color.text'].type, 'color');
  assert.deepEqual(t['color.bg'].modes, { 'theme:dark': '#0b0b10' });
  assert.deepEqual(t['color.text'].modes, { 'theme:dark': '#f9fafb' });
  assert.equal(t['space.4'].type, 'spacing');
  assert.equal(t['radius.md'].type, 'radius');
  assert.equal(t['shadow.card'].type, 'shadow');
  assert.equal(t['font.sans'].type, 'font');
  assert.equal(t['font.size.lg'].type, 'typography');
  assert.deepEqual(r.collections, [{ name: 'theme', modes: ['light', 'dark'] }]);
  assert.equal(r.tokens.length, 8);
});

test('CSS: Tailwind v4 @theme and .dark class', () => {
  const r = readCss('@import "tailwindcss";\n@theme { --color-brand-500: oklch(0.6 0.2 260); --spacing: 0.25rem; }\n.dark { --color-brand-500: oklch(0.7 0.2 260); }', 'app.css');
  const t = byName(r);
  assert.equal(t['color.brand.500'].type, 'color');
  assert.deepEqual(t['color.brand.500'].modes, { 'theme:dark': 'oklch(0.7 0.2 260)' });
  assert.equal(t.spacing.value, '0.25rem');
});

test('DTCG and Style Dictionary JSON, with references and shadow objects', () => {
  const r = readTokenJson({
    color: { $type: 'color', brand: { $value: '#3355ff' }, action: { $value: '{color.brand}' } },
    space: { sm: { $type: 'dimension', $value: '8px' } },
    radius: { card: { $type: 'borderRadius', $value: '12px' } },
    elevation: { 1: { $type: 'shadow', $value: { offsetX: '0px', offsetY: '1px', blur: '2px', spread: '0px', color: '#0000001a' } } },
    legacy: { size: { value: '4px', type: 'spacing' } },
  }, 'tokens.json');
  const t = byName(r);
  assert.equal(t['color.action'].value, '{color.brand}');
  assert.equal(t['color.action'].type, 'color');
  assert.equal(t['space.sm'].type, 'spacing');
  assert.equal(t['radius.card'].type, 'radius');
  assert.equal(t['elevation.1'].value, '0px 1px 2px 0px #0000001a');
  assert.equal(t['legacy.size'].value, '4px');
});

test('JS/TS token objects and tailwind.config (TypeScript via type stripping)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tok-'));
  writeFileSync(join(dir, 'designTokens.ts'), `type C = string;\nexport const tokens = { colors: { primary: '#3355ff' as C, surface: { DEFAULT: '#fff' } }, spacing: { md: 16 }, radii: { lg: '12px' }, fontFamily: { body: ['Inter', 'sans-serif'] }, fontWeight: { bold: 700 } };`);
  const mod = byName(readTokenFile(join(dir, 'designTokens.ts')));
  assert.equal(mod['colors.primary'].type, 'color');
  assert.equal(mod['colors.surface'].value, '#fff');
  assert.equal(mod['spacing.md'].value, '16px');
  assert.equal(mod['radii.lg'].type, 'radius');
  assert.equal(mod['font.family.body'].value, 'Inter, sans-serif');
  assert.equal(mod['font.weight.bold'].value, '700');
  writeFileSync(join(dir, 'tailwind.config.ts'), `export default { theme: { extend: { colors: { brand: { 500: '#3355ff', DEFAULT: '#2244ee' } }, borderRadius: { card: '12px' }, fontFamily: { display: ['Cal Sans', 'sans-serif'] }, spacing: { 18: '4.5rem' } } } };`);
  const tw = byName(readTokenFile(join(dir, 'tailwind.config.ts')));
  assert.equal(tw['color.brand.500'].value, '#3355ff');
  assert.equal(tw['color.brand'].value, '#2244ee');
  assert.equal(tw['radius.card'].type, 'radius');
  assert.equal(tw['font.family.display'].value, '"Cal Sans", sans-serif');
  assert.equal(tw['space.18'].type, 'spacing');
});

test('several files merge; later files win; unsupported files are explained', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tok-'));
  writeFileSync(join(dir, 'a.css'), ':root{--color-a:#000;--color-b:#111}');
  writeFileSync(join(dir, 'b.json'), JSON.stringify({ color: { b: { $type: 'color', $value: '#222' } } }));
  const r = readTokenFiles([join(dir, 'a.css'), join(dir, 'b.json')]);
  assert.equal(byName(r)['color.b'].value, '#222');
  assert.equal(r.tokens.length, 2);
  assert.throws(() => readTokenFile(join(dir, 'x.yaml')), /don't know how to read tokens/);
  assert.equal(typeOf('anything', '{x}'), null);
});

test('weights and unitless numbers never become spacing (Specimo spacing needs a unit)', async () => {
  const { readObject } = await import('../lib/import-tokens.mjs');
  const t = Object.fromEntries(readObject({ typography: { weight: { body: 400 }, size: { sm: 14 } }, layout: { columns: '12' }, motion: { duration: '200ms' } }, 'x.ts').map((x) => [x.name, x]));
  assert.equal(t['typography.weight.body'].type, 'other');
  assert.equal(t['typography.weight.body'].value, '400');
  assert.equal(t['typography.size.sm'].value, '14px');
  assert.equal(t['layout.columns'].type, 'other');
  assert.equal(t['motion.duration'].type, 'other');
});

test('tokens pointing at variables defined outside the files are skipped, transitively', async () => {
  const { dropUnresolved } = await import('../lib/import-tokens.mjs');
  const r = dropUnresolved([
    { name: 'font.sans', value: '{font.geist.sans}' },
    { name: 'font.body', value: '{font.sans}' },
    { name: 'color.text', value: '{color.ink}' },
  ], ['color.ink']);
  assert.deepEqual(r.tokens.map((t) => t.name), ['color.text']);
  assert.deepEqual(r.skipped.map((s) => s.name), ['font.sans', 'font.body']);
});

test('DSGN-252: React Native theme files load with react-native, Tamagui and Restyle stubbed', () => {
  const dir = mkdtempSync(join(tmpdir(), 'rn-'));
  writeFileSync(join(dir, 'theme.ts'), `import { StyleSheet, Platform } from 'react-native';\nexport const colors = { primary: '#3355ff', text: Platform.select({ ios: '#111111', android: '#222222' }) };\nexport const spacing = { md: 16 };\nexport const styles = StyleSheet.create({ card: { borderRadius: 12 } });`);
  const rn = byName(readTokenFile(join(dir, 'theme.ts')));
  assert.equal(rn['colors.primary'].value, '#3355ff');
  assert.equal(rn['colors.text'].value, '#111111');
  assert.equal(rn['spacing.md'].value, '16px');
  assert.equal(rn['styles.card.border.radius'].type, 'radius');
  writeFileSync(join(dir, 'tamagui.config.ts'), `import { createTokens } from 'tamagui';\nexport const tokens = createTokens({ color: { brand: '#ff5500' }, space: { 4: 16 }, radius: { 2: 8 } });`);
  const tg = byName(readTokenFile(join(dir, 'tamagui.config.ts')));
  assert.equal(tg['color.brand'].value, '#ff5500');
  assert.equal(tg['radius.2'].type, 'radius');
  writeFileSync(join(dir, 'restyle.js'), `import { createTheme } from '@shopify/restyle';\nexport default createTheme({ colors: { mainBackground: '#fafafa' }, spacing: { s: 8 }, borderRadii: { m: 10 } });`);
  const rs = byName(readTokenFile(join(dir, 'restyle.js')));
  assert.equal(rs['colors.main.background'].value, '#fafafa');
  assert.equal(rs['border.radii.m'].type, 'radius');
});

test('React Native shadow recipes become one shadow token; motion numbers are never sizes', async () => {
  const { readObject } = await import('../lib/import-tokens.mjs');
  const by = Object.fromEntries(readObject({
    motion: { appearMs: 150, spring: { damping: 18, stiffness: 220 } },
    shadow: { shadowColor: '#000', shadowOpacity: 0.06, shadowRadius: 12, shadowOffset: { width: 0, height: 3 }, elevation: 1 },
    shadows: { card: { shadowColor: '#19323C', shadowOpacity: 0.5, shadowRadius: 4, shadowOffset: { width: 1, height: 2 } } },
    space: { md: 12 },
  }, 'theme.ts').map((x) => [x.name, x]));
  assert.deepEqual(Object.keys(by).filter((k) => k.startsWith('shadow')).sort(), ['shadow', 'shadows.card'], 'one token per recipe, not one per number');
  assert.equal(by.shadow.type, 'shadow');
  assert.equal(by.shadow.value, '0px 3px 12px rgba(0, 0, 0, 0.06)');
  assert.equal(by['shadows.card'].value, '1px 2px 4px rgba(25, 50, 60, 0.5)');
  assert.equal(by['space.md'].value, '12px');
  for (const k of Object.keys(by).filter((x) => x.startsWith('motion'))) { assert.equal(by[k].type, 'other', k); assert.doesNotMatch(by[k].value, /px/, k); }
  assert.ok(Object.keys(by).some((x) => x.startsWith('motion')));
});
