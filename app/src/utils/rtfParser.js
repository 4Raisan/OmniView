const IGNORABLE_DESTINATIONS = new Set([
  'fonttbl', 'colortbl', 'stylesheet', 'info', 'pict', 'object',
  'header', 'footer', 'headerl', 'headerr', 'headerf',
  'footerl', 'footerr', 'footerf', 'fldinst', 'listtable',
  'listoverridetable', 'revtbl', 'rsidtbl', 'pgdsctbl',
  'themedata', 'colorschememapping', 'latentstyles', 'datastore',
  'xmlnstbl', 'mmathPr', 'generator', 'operator', 'author',
  'title', 'subject', 'company', 'doccomm', 'keywords'
]);

const WIN1252_EXTRA = {
  0x80: 0x20ac, 0x82: 0x201a, 0x83: 0x0192, 0x84: 0x201e, 0x85: 0x2026,
  0x86: 0x2020, 0x87: 0x2021, 0x88: 0x02c6, 0x89: 0x2030, 0x8a: 0x0160,
  0x8b: 0x2039, 0x8c: 0x0152, 0x8e: 0x017d, 0x91: 0x2018, 0x92: 0x2019,
  0x93: 0x201c, 0x94: 0x201d, 0x95: 0x2022, 0x96: 0x2013, 0x97: 0x2014,
  0x98: 0x02dc, 0x99: 0x2122, 0x9a: 0x0161, 0x9b: 0x203a, 0x9c: 0x0153,
  0x9e: 0x017e, 0x9f: 0x0178
};

function decodeByte(byte) {
  return String.fromCharCode(WIN1252_EXTRA[byte] ?? byte);
}

const SPECIAL_CHARS = {
  par: '\n',
  line: '\n',
  tab: '\t',
  emdash: '\u2014',
  endash: '\u2013',
  emspace: '\u2003',
  enspace: '\u2002',
  qmspace: '\u2005',
  lquote: '\u2018',
  rquote: '\u2019',
  ldblquote: '\u201c',
  rdblquote: '\u201d',
  bullet: '\u2022',
  page: '\n\n',
  sect: '\n\n'
};

/**
 * Extracts readable plain text from an RTF document without external dependencies.
 */
export function parseRtf(input) {
  let source;
  if (typeof input === 'string') {
    source = input;
  } else {
    const view = input instanceof Uint8Array ? input : new Uint8Array(input);
    source = new TextDecoder('latin1').decode(view);
  }

  if (!source.trimStart().startsWith('{\\rtf')) {
    throw new Error('Not a valid RTF document.');
  }

  const stack = [{ uc: 1, skip: false }];
  const output = [];
  let skipChars = 0;
  let i = 0;

  while (i < source.length) {
    const ch = source[i];
    const current = stack[stack.length - 1];

    if (ch === '{') {
      stack.push({ uc: current.uc, skip: current.skip });
      skipChars = 0;
      i++;
      continue;
    }

    if (ch === '}') {
      if (stack.length > 1) stack.pop();
      skipChars = 0;
      i++;
      continue;
    }

    if (ch === '\r' || ch === '\n') {
      i++;
      continue;
    }

    if (ch === '\\') {
      i++;
      if (i >= source.length) break;
      const next = source[i];

      if (next === '*' ) {
        current.skip = true;
        i++;
        continue;
      }

      if (next === '\\' || next === '{' || next === '}') {
        i++;
        if (skipChars > 0) { skipChars--; continue; }
        if (!current.skip) output.push(next);
        continue;
      }

      if (next === '\r' || next === '\n') {
        i++;
        if (!current.skip) output.push('\n');
        continue;
      }

      if (next === '~') {
        i++;
        if (skipChars > 0) { skipChars--; continue; }
        if (!current.skip) output.push(' ');
        continue;
      }

      if (next === '_') {
        i++;
        if (skipChars > 0) { skipChars--; continue; }
        if (!current.skip) output.push('-');
        continue;
      }

      if (next === '-') {
        i++;
        continue;
      }

      if (next === "'") {
        const hex = source.slice(i + 1, i + 3);
        if (/^[0-9a-fA-F]{2}$/.test(hex)) {
          i += 3;
          if (skipChars > 0) { skipChars--; continue; }
          if (!current.skip) output.push(decodeByte(parseInt(hex, 16)));
          continue;
        }
      }

      if (/[a-zA-Z]/.test(next)) {
        const wordStart = i;
        while (i < source.length && /[a-zA-Z]/.test(source[i])) i++;
        const word = source.slice(wordStart, i);

        let param = null;
        if (i < source.length && (source[i] === '-' || /[0-9]/.test(source[i]))) {
          const numStart = i;
          if (source[i] === '-') i++;
          while (i < source.length && /[0-9]/.test(source[i])) i++;
          const parsed = Number(source.slice(numStart, i));
          if (Number.isFinite(parsed)) param = parsed;
        }

        if (i < source.length && source[i] === ' ') i++;

        if (IGNORABLE_DESTINATIONS.has(word)) {
          current.skip = true;
          continue;
        }

        if (word === 'uc' && param !== null) {
          current.uc = Math.max(0, param);
          continue;
        }

        if (word === 'u' && param !== null) {
          let code = param < 0 ? param + 65536 : param;
          if (!current.skip) output.push(String.fromCharCode(code));
          skipChars = current.uc;
          continue;
        }

        if (!current.skip && SPECIAL_CHARS[word]) {
          output.push(SPECIAL_CHARS[word]);
        }
        continue;
      }

      i++;
      continue;
    }

    i++;
    if (skipChars > 0) {
      skipChars--;
      continue;
    }
    if (!current.skip) output.push(ch);
  }

  return output.join('').replace(/\n{3,}/g, '\n\n').trim();
}
