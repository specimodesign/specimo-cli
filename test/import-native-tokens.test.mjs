// DSGN-257 / DSGN-261 (E13): iOS and Android token readers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readTokenFile, readTokenFiles } from '../lib/import-tokens.mjs';
import { androidColor } from '../lib/import-native-tokens.mjs';

const byName = (r) => Object.fromEntries(r.tokens.map((t) => [t.name, t]));

test('iOS asset catalog: colour sets with dark appearances, float/int/hex components', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ios-'));
  const set = (name, colors) => { mkdirSync(join(dir, 'Assets.xcassets', 'Colors', `${name}.colorset`), { recursive: true }); writeFileSync(join(dir, 'Assets.xcassets', 'Colors', `${name}.colorset`, 'Contents.json'), JSON.stringify({ colors })); };
  set('BrandPrimary', [
    { idiom: 'universal', color: { 'color-space': 'srgb', components: { red: '0.200', green: '0.333', blue: '1.000', alpha: '1.000' } } },
    { idiom: 'universal', appearances: [{ appearance: 'luminosity', value: 'dark' }], color: { components: { red: '0x66', green: '0x88', blue: '0xFF', alpha: '1.000' } } },
  ]);
  set('Surface', [{ idiom: 'universal', color: { components: { red: '255', green: '255', blue: '255', alpha: '0.500' } } }]);
  const r = readTokenFile(join(dir, 'Assets.xcassets'));
  const t = byName(r);
  assert.equal(t['color.brand.primary'].value, '#3355ff');
  assert.deepEqual(t['color.brand.primary'].modes, { 'theme:dark': '#6688ff' });
  assert.equal(t['color.surface'].value, '#ffffff80');
  assert.deepEqual(r.collections, [{ name: 'theme', modes: ['light', 'dark'] }]);
});

test('Swift: Color/UIColor/Font constants and spacing enums', () => {
  const dir = mkdtempSync(join(tmpdir(), 'swift-'));
  writeFileSync(join(dir, 'Theme.swift'), `import SwiftUI
extension Color {
  static let brand = Color(red: 0.2, green: 0.333, blue: 1.0)
  static let ink = Color(hex: "#111827")
  static let accent = Color("BrandPrimary") // from the asset catalog
}
extension Font {
  static let title = Font.system(size: 28, weight: .bold)
  static let body = Font.custom("Inter", size: 16)
}
enum Spacing {
  static let medium: CGFloat = 16
  static let large: CGFloat = 24
}
enum Radius { static let card: CGFloat = 12 }`);
  const t = byName(readTokenFile(join(dir, 'Theme.swift')));
  assert.equal(t['color.brand'].value, '#3355ff');
  assert.equal(t['color.ink'].value, '#111827');
  assert.equal(t['color.accent'].value, '{color.brand.primary}');
  assert.equal(t['font.size.title'].value, '28px');
  assert.equal(t['font.weight.title'].value, '700');
  assert.equal(t['font.family.body'].value, '"Inter"');
  assert.equal(t['spacing.medium'].value, '16px');
  assert.equal(t['spacing.medium'].type, 'spacing');
  assert.equal(t['radius.card'].type, 'radius');
});

test('Android resources: colors (ARGB), dimens (dp/sp), theme items; values-night as dark mode', () => {
  const dir = mkdtempSync(join(tmpdir(), 'and-'));
  mkdirSync(join(dir, 'res', 'values'), { recursive: true });
  mkdirSync(join(dir, 'res', 'values-night'), { recursive: true });
  writeFileSync(join(dir, 'res', 'values', 'colors.xml'), '<resources><color name="brand_primary">#FF3355FF</color><color name="scrim">#80000000</color><color name="link">@color/brand_primary</color></resources>');
  writeFileSync(join(dir, 'res', 'values-night', 'colors.xml'), '<resources><color name="brand_primary">#FF6688FF</color></resources>');
  writeFileSync(join(dir, 'res', 'values', 'dimens.xml'), '<resources><dimen name="spacing_medium">16dp</dimen><dimen name="text_body">14sp</dimen><dimen name="corner_card">12dp</dimen></resources>');
  const r = readTokenFiles([join(dir, 'res', 'values', 'colors.xml'), join(dir, 'res', 'values-night', 'colors.xml'), join(dir, 'res', 'values', 'dimens.xml')]);
  const t = byName(r);
  assert.equal(t['color.brand.primary'].value, '#3355ff');
  assert.deepEqual(t['color.brand.primary'].modes, { 'theme:dark': '#6688ff' });
  assert.equal(t['color.scrim'].value, '#00000080');
  assert.equal(t['color.link'].value, '{color.brand.primary}');
  assert.equal(t['space.medium'].value, '16px');
  assert.equal(t['font.size.body'].type, 'typography');
  assert.equal(t['radius.card'].type, 'radius');
  assert.deepEqual(r.collections, [{ name: 'theme', modes: ['light', 'dark'] }]);
  assert.equal(androidColor('#ABC'), '#aabbcc');
});

test('Compose: Color.kt, colour schemes with dark mode, Type.kt, dp constants', () => {
  const dir = mkdtempSync(join(tmpdir(), 'kt-'));
  writeFileSync(join(dir, 'Theme.kt'), `package app.ui.theme
val Purple80 = Color(0xFFD0BCFF)
val Purple40 = Color(0xFF6650A4)
val SpacingMedium = 16.dp
val CornerCard = 12.dp
private val DarkColors = darkColorScheme(
    primary = Purple80
)
private val LightColors = lightColorScheme(
    primary = Purple40
)
val Typography = Typography(
    bodyLarge = TextStyle(fontSize = 16.sp, lineHeight = 24.sp, fontWeight = FontWeight.Normal),
    titleLarge = TextStyle(fontSize = 22.sp, fontWeight = FontWeight.Bold)
)`);
  const r = readTokenFile(join(dir, 'Theme.kt'));
  const t = byName(r);
  assert.equal(t['color.purple80'].value, '#d0bcff');
  assert.equal(t['color.scheme.primary'].value, '{color.purple40}');
  assert.deepEqual(t['color.scheme.primary'].modes, { 'theme:dark': '{color.purple80}' });
  assert.equal(t['space.medium'].value, '16px');
  assert.equal(t['radius.card'].type, 'radius');
  assert.equal(t['font.size.body.large'].value, '16px');
  assert.equal(t['line.height.body.large'].value, '24px');
  assert.equal(t['font.weight.title.large'].value, '700');
});
