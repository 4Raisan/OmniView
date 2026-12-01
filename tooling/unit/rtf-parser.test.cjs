const { test } = require('node:test');
const assert = require('node:assert/strict');

let parseRtf;
test.before(async () => {
  ({ parseRtf } = await import('../../app/src/utils/rtfParser.js'));
});

test('parseRtf extracts paragraphs, Windows-1252 hex escapes and Unicode characters', () => {
  const sample = String.raw`{\rtf1\ansi\deff0{\fonttbl{\f0 Calibri;}{\*\generator Test;}}{\colortbl;\red0\green0\blue0;}Hello \'93OmniView\'94\par Next line\tab\u8212?end}`;
  const text = parseRtf(Buffer.from(sample, 'latin1'));
  assert.equal(text, 'Hello \u201cOmniView\u201d\nNext line\t\u2014end');
});

test('parseRtf skips ignorable headers and embedded picture data', () => {
  const sample = String.raw`{\rtf1\ansi{\info{\author Secret Name}}{\pict\pngblip 89504e47}{\*\ignoreme hidden}Visible body}`;
  assert.equal(parseRtf(sample), 'Visible body');
});

test('parseRtf rejects non-RTF input', () => {
  assert.throws(() => parseRtf('not an rtf file'), /Not a valid RTF/);
});
