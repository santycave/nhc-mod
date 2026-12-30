import test from 'node:test';
import assert from 'node:assert/strict';
import {
  backgroundVariables,
  fitSize,
  isImageDataUrl,
  isOnlineImageUrl,
  sameBackground,
  themeBackground,
} from '../src/themes/themeBackground.js';
import { parseThemeFile, planThemeImport, sameThemeContent } from '../src/themes/themeIds.js';
import { BUILTIN_THEMES } from '../src/themes/themes.js';

const PNG = 'data:image/png;base64,iVBORw0KGgo=';

test('built-in themes: Classic tiles the HaxBall picture; the others use only their color', () => {
  const classicBackground = themeBackground(BUILTIN_THEMES.classic);
  assert.deepEqual(classicBackground, { type: 'default', url: '', data: null, size: 'tile' });
  const classicCss = backgroundVariables(classicBackground, { defaultImageUrl: '/assets/bg-123.png' });
  assert.equal(classicCss['--bg-body-size'], 'auto');
  assert.equal(classicCss['--bg-body-repeat'], 'repeat');
  assert.equal(themeBackground(BUILTIN_THEMES.midnight).type, 'none');
  assert.equal(themeBackground(BUILTIN_THEMES.emerald).type, 'none');
  // The picture's URL is only known at runtime (bundled): never a path relative to a CSS file.
  for (const theme of Object.values(BUILTIN_THEMES)) assert.equal(theme.variables['--bg-body-image'], undefined, theme.id);
});

test('themes saved before keep their background', () => {
  const legacy = (value) => themeBackground({ variables: { '--bg-body-image': value } });
  assert.equal(legacy('url("../images/bg.png")').type, 'default');
  assert.equal(legacy('url(/assets/bg-Cx12_ab.png)').type, 'default');
  assert.equal(legacy('none').type, 'none');
  assert.deepEqual(legacy("url('https://example.com/a.jpg')"), { type: 'url', url: 'https://example.com/a.jpg', data: null, size: 'cover' });
  assert.equal(legacy(`url(${PNG})`).data, PNG);
  assert.equal(legacy('url(javascript:alert(1))').type, 'none');
  assert.equal(themeBackground({ variables: {} }).type, 'default');
  assert.equal(themeBackground(null).type, 'default');
});

test('backgrounds are cleaned up', () => {
  assert.deepEqual(themeBackground({ background: { type: 'url', url: ' https://x.org/p.png ', size: 'tile', data: PNG } }),
    { type: 'url', url: 'https://x.org/p.png', data: null, size: 'tile' });
  assert.equal(themeBackground({ background: { type: 'url', url: 'file:///etc/passwd' } }).type, 'none');
  assert.equal(themeBackground({ background: { type: 'file' } }).type, 'none', 'no picture chosen yet');
  assert.deepEqual(themeBackground({ background: { type: 'file', data: PNG, url: 'https://x.org', size: 'nope' } }),
    { type: 'file', url: '', data: PNG, size: 'cover' });
  assert.equal(themeBackground({ background: { type: 'weird' }, variables: { '--bg-body-image': 'none' } }).type, 'none');
  assert.ok(isImageDataUrl(PNG));
  assert.ok(!isImageDataUrl('data:text/html;base64,PGI+'));
  assert.ok(isOnlineImageUrl('http://a.b/c.gif'));
  assert.ok(!isOnlineImageUrl('ftp://a.b/c.gif'));
  assert.ok(!isOnlineImageUrl('not a url'));
});

test('CSS variables of a background', () => {
  const opts = { defaultImageUrl: '/assets/bg-123.png', fileUrl: () => 'blob:abc' };
  assert.deepEqual(backgroundVariables({ type: 'default' }, opts),
    { '--bg-body-image': 'url("/assets/bg-123.png")', '--bg-body-size': 'cover', '--bg-body-repeat': 'no-repeat' });
  assert.equal(backgroundVariables({ type: 'none' }, opts)['--bg-body-image'], 'none');
  assert.deepEqual(backgroundVariables({ type: 'url', url: 'https://x.org/a "b".png', size: 'tile' }, opts),
    { '--bg-body-image': 'url("https://x.org/a %22b%22.png")', '--bg-body-size': 'auto', '--bg-body-repeat': 'repeat' });
  assert.equal(backgroundVariables({ type: 'file', data: PNG, size: 'contain' }, opts)['--bg-body-image'], 'url("blob:abc")');
  assert.equal(backgroundVariables({ type: 'file', data: PNG }, opts)['--bg-body-size'], 'cover');
  assert.equal(backgroundVariables({ type: 'file', data: PNG })['--bg-body-image'], `url("${PNG}")`);
});

test('the background travels with an exported theme', () => {
  const file = JSON.stringify({ id: 'mine', name: 'Mine', variables: { '--bg-primary': '#123456' }, background: { type: 'file', data: PNG, size: 'tile' } });
  const parsed = parseThemeFile(file);
  assert.deepEqual(parsed.background, { type: 'file', url: '', data: PNG, size: 'tile' });
  const plan = planThemeImport(parsed, {});
  assert.equal(plan.status, 'imported');
  assert.deepEqual(plan.theme.background, parsed.background);
  // Same colors, another background: another theme.
  const other = { ...parsed, background: { type: 'none', url: '', data: null, size: 'cover' } };
  assert.ok(!sameThemeContent(parsed, other));
  assert.ok(sameThemeContent(parsed, { ...parsed }));
  assert.equal(planThemeImport(other, { mine: { ...plan.theme, builtIn: false } }).status, 'imported');
  assert.ok(sameBackground(themeBackground(parsed), plan.theme.background));
  // An older file without a background: from its variable.
  const old = parseThemeFile(JSON.stringify({ name: 'Old', variables: { '--bg-primary': '#000000', '--bg-body-image': 'none' } }));
  assert.equal(old.background.type, 'none');
});

test('big pictures are shrunk to fit', () => {
  assert.deepEqual(fitSize(1920, 1080), { width: 1920, height: 1080 });
  assert.deepEqual(fitSize(5120, 2880), { width: 2560, height: 1440 });
  assert.deepEqual(fitSize(1000, 4000, 2000), { width: 500, height: 2000 });
});
