const { test } = require('node:test');
const assert = require('node:assert/strict');

let parser;
test.before(async () => {
  parser = await import('../../app/src/utils/pptxParser.js');
});

test('resolvePartPath normalizes relative OOXML targets and clamps root traversal', () => {
  assert.equal(parser.resolvePartPath('ppt/slides/', '../media/image1.png'), 'ppt/media/image1.png');
  assert.equal(parser.resolvePartPath('ppt/', 'slides/slide1.xml'), 'ppt/slides/slide1.xml');
  assert.equal(parser.resolvePartPath('ppt/slides/', '/ppt/theme/theme1.xml'), 'ppt/theme/theme1.xml');
  assert.equal(parser.resolvePartPath('ppt/slides/', '../../../../etc/passwd'), 'etc/passwd');
});

test('safeExternalHref allows http, https and mailto while rejecting active protocols', () => {
  assert.equal(parser.safeExternalHref('https://example.com/path?a=1'), 'https://example.com/path?a=1');
  assert.equal(parser.safeExternalHref('http://localhost:8080/'), 'http://localhost:8080/');
  assert.equal(parser.safeExternalHref('mailto:user@example.com'), 'mailto:user@example.com');

  for (const unsafe of [
    'javascript:alert(1)',
    '  JAVASCRIPT:window.pwned=true',
    'data:text/html,<script>alert(1)</script>',
    'file:///C:/Windows/System32/calc.exe',
    'vbscript:msgbox(1)',
    'relative/path.html',
    ''
  ]) {
    assert.equal(parser.safeExternalHref(unsafe), null);
  }
});

test('applyColorTransforms handles tint, shade, lumMod, lumOff and alpha', () => {
  assert.equal(parser.applyColorTransforms('000000', [{ name: 'tint', val: 50000 }]), '#808080');
  assert.equal(parser.applyColorTransforms('FFFFFF', [{ name: 'shade', val: 50000 }]), '#808080');
  assert.equal(parser.applyColorTransforms('#4F81BD', [{ name: 'alpha', val: 50000 }]), 'rgba(79, 129, 189, 0.5)');
  const lighter = parser.applyColorTransforms('336699', [
    { name: 'lumMod', val: 60000 },
    { name: 'lumOff', val: 40000 }
  ]);
  assert.match(lighter, /^#[0-9a-f]{6}$/);
  assert.notEqual(lighter, '#336699');
});

test('formatListMarker formats OOXML numbering schemes with custom startAt', () => {
  assert.equal(parser.formatListMarker('arabicPeriod', 0), '1.');
  assert.equal(parser.formatListMarker('arabicParenR', 2, 5), '7)');
  assert.equal(parser.formatListMarker('alphaLcPeriod', 1), 'b.');
  assert.equal(parser.formatListMarker('alphaUcPeriod', 27), 'AB.');
  assert.equal(parser.formatListMarker('romanLcPeriod', 3), 'iv.');
  assert.equal(parser.formatListMarker('romanUcPeriod', 8), 'IX.');
});

test('getShapeSvgDef returns SVG geometry for preset non-rectangular shapes', () => {
  for (const prst of ['triangle', 'diamond', 'rightArrow', 'star5', 'hexagon']) {
    const def = parser.getShapeSvgDef(prst);
    assert.ok(def);
    assert.equal(def.viewBox, '0 0 100 100');
    assert.ok(def.elements.length > 0);
  }
  const line = parser.getShapeSvgDef('line');
  assert.equal(line.isLine, true);
  assert.equal(parser.getShapeSvgDef('rect'), null);
});
