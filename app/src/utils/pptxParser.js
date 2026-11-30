export const EMU_PER_PX = 9525;
export const NS_R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

export const DEFAULT_THEME_COLORS = {
  dk1: '000000',
  lt1: 'FFFFFF',
  dk2: '1F497D',
  lt2: 'EEECE1',
  accent1: '4F81BD',
  accent2: 'C0504D',
  accent3: '9BBB59',
  accent4: '8064A2',
  accent5: '4BACC6',
  accent6: 'F79646',
  hlink: '0000FF',
  folHlink: '800080'
};

export const DEFAULT_COLOR_MAP = {
  bg1: 'lt1',
  tx1: 'dk1',
  bg2: 'lt2',
  tx2: 'dk2',
  accent1: 'accent1',
  accent2: 'accent2',
  accent3: 'accent3',
  accent4: 'accent4',
  accent5: 'accent5',
  accent6: 'accent6',
  hlink: 'hlink',
  folHlink: 'folHlink'
};

export const PRESET_COLORS = {
  white: 'FFFFFF',
  black: '000000',
  red: 'FF0000',
  green: '008000',
  blue: '0000FF',
  yellow: 'FFFF00',
  cyan: '00FFFF',
  magenta: 'FF00FF',
  gray: '808080',
  grey: '808080',
  ltGray: 'D3D3D3',
  dkGray: 'A9A9A9',
  orange: 'FFA500',
  purple: '800080',
  silver: 'C0C0C0',
  navy: '000080',
  teal: '008080',
  maroon: '800000',
  olive: '808000',
  lime: '00FF00',
  aqua: '00FFFF',
  fuchsia: 'FF00FF',
  dkBlue: '00008B',
  ltBlue: 'ADD8E6',
  gold: 'FFD700',
  pink: 'FFC0CB',
  brown: 'A52A2A',
  transparent: 'transparent'
};

export function resolvePartPath(baseDir = '', target = '') {
  const cleanTarget = String(target || '').replace(/\\/g, '/');
  const raw = cleanTarget.startsWith('/')
    ? cleanTarget.slice(1)
    : `${String(baseDir || '').replace(/\\/g, '/')}${cleanTarget}`;
  const resolved = [];
  for (const part of raw.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') resolved.pop();
    else resolved.push(part);
  }
  return resolved.join('/');
}

export function partDir(path = '') {
  const normalized = String(path || '').replace(/\\/g, '/');
  const slash = normalized.lastIndexOf('/');
  return slash >= 0 ? normalized.slice(0, slash + 1) : '';
}

export function safeExternalHref(target) {
  if (typeof target !== 'string') return null;
  const trimmed = target.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:' || parsed.protocol === 'mailto:') {
      return parsed.href;
    }
  } catch {
    return null;
  }
  return null;
}

export function childEl(parent, localName) {
  if (!parent?.children) return null;
  for (const child of parent.children) {
    if (child.localName === localName) return child;
  }
  return null;
}

export function childEls(parent, localName) {
  if (!parent?.children) return [];
  const out = [];
  for (const child of parent.children) {
    if (child.localName === localName) out.push(child);
  }
  return out;
}

export function descendantEl(parent, localName) {
  if (!parent?.children) return null;
  for (const child of parent.children) {
    if (child.localName === localName) return child;
    const found = descendantEl(child, localName);
    if (found) return found;
  }
  return null;
}

export function descendantEls(parent, localName, out = []) {
  if (!parent?.children) return out;
  for (const child of parent.children) {
    if (child.localName === localName) out.push(child);
    descendantEls(child, localName, out);
  }
  return out;
}

export function getRelAttr(el, localName) {
  if (!el) return '';
  return (
    el.getAttributeNS?.(NS_R, localName) ||
    el.getAttribute?.(`r:${localName}`) ||
    el.getAttribute?.(localName) ||
    ''
  );
}

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

function rgbToHsl(r, g, b) {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [h / 6, s, l];
}

function hueToRgb(p, q, t) {
  if (t < 0) t += 1;
  if (t > 1) t -= 1;
  if (t < 1 / 6) return p + (q - p) * 6 * t;
  if (t < 1 / 2) return q;
  if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
  return p;
}

function hslToRgb(h, s, l) {
  if (s === 0) {
    const v = Math.round(l * 255);
    return [v, v, v];
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [
    Math.round(hueToRgb(p, q, h + 1 / 3) * 255),
    Math.round(hueToRgb(p, q, h) * 255),
    Math.round(hueToRgb(p, q, h - 1 / 3) * 255)
  ];
}

export function applyColorTransforms(hex, modifiers = []) {
  if (!hex) return null;
  if (hex === 'transparent') return 'transparent';
  const clean = String(hex).replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return null;

  let r = parseInt(clean.slice(0, 2), 16);
  let g = parseInt(clean.slice(2, 4), 16);
  let b = parseInt(clean.slice(4, 6), 16);
  let alpha = 1;

  const list = Array.isArray(modifiers)
    ? modifiers
    : [...(modifiers?.children || [])].map(node => ({
        name: node.localName,
        val: Number(node.getAttribute('val'))
      }));

  for (const mod of list) {
    if (!mod || !Number.isFinite(mod.val)) continue;
    const f = mod.val / 100000;
    if (mod.name === 'alpha') {
      alpha = clamp(f, 0, 1);
    } else if (mod.name === 'tint') {
      r = Math.round(r * f + 255 * (1 - f));
      g = Math.round(g * f + 255 * (1 - f));
      b = Math.round(b * f + 255 * (1 - f));
    } else if (mod.name === 'shade') {
      r = Math.round(r * f);
      g = Math.round(g * f);
      b = Math.round(b * f);
    } else if (mod.name === 'lumMod' || mod.name === 'lumOff' || mod.name === 'satMod' || mod.name === 'satOff') {
      let [h, s, l] = rgbToHsl(r, g, b);
      if (mod.name === 'lumMod') l = clamp(l * f, 0, 1);
      else if (mod.name === 'lumOff') l = clamp(l + f, 0, 1);
      else if (mod.name === 'satMod') s = clamp(s * f, 0, 1);
      else if (mod.name === 'satOff') s = clamp(s + f, 0, 1);
      [r, g, b] = hslToRgb(h, s, l);
    }
  }

  r = clamp(r, 0, 255);
  g = clamp(g, 0, 255);
  b = clamp(b, 0, 255);

  if (alpha < 1) {
    return `rgba(${r}, ${g}, ${b}, ${Number(alpha.toFixed(3))})`;
  }
  return `#${[r, g, b].map(v => v.toString(16).padStart(2, '0')).join('')}`;
}

export function parseTheme(themeDoc) {
  const colors = { ...DEFAULT_THEME_COLORS };
  const fonts = { major: '', minor: '' };
  if (!themeDoc) return { colors, fonts };

  const clrScheme = descendantEl(themeDoc.documentElement, 'clrScheme');
  if (clrScheme) {
    for (const entry of clrScheme.children) {
      const srgb = childEl(entry, 'srgbClr');
      const sys = childEl(entry, 'sysClr');
      const hex = srgb?.getAttribute('val') || sys?.getAttribute('lastClr');
      if (hex && /^[0-9a-fA-F]{6}$/.test(hex)) {
        colors[entry.localName] = hex.toUpperCase();
      }
    }
  }

  const fontScheme = descendantEl(themeDoc.documentElement, 'fontScheme');
  if (fontScheme) {
    const major = childEl(childEl(fontScheme, 'majorFont'), 'latin')?.getAttribute('typeface');
    const minor = childEl(childEl(fontScheme, 'minorFont'), 'latin')?.getAttribute('typeface');
    if (major) fonts.major = major;
    if (minor) fonts.minor = minor;
  }

  return { colors, fonts };
}

export function parseColorMap(rootDoc, fallbackMap = DEFAULT_COLOR_MAP) {
  const map = { ...fallbackMap };
  if (!rootDoc?.documentElement) return map;
  const clrMap = childEl(rootDoc.documentElement, 'clrMap');
  const override = childEl(childEl(rootDoc.documentElement, 'clrMapOvr'), 'overrideClrMapping');
  const source = override || clrMap;
  if (!source) return map;
  for (const attr of source.attributes) {
    if (attr.name in DEFAULT_COLOR_MAP) map[attr.name] = attr.value;
  }
  return map;
}

export function resolveColor(containerEl, themeColors = DEFAULT_THEME_COLORS, colorMap = DEFAULT_COLOR_MAP, phColor = null) {
  if (!containerEl) return null;
  let colorNode = null;
  let baseHex = null;

  const srgb = childEl(containerEl, 'srgbClr');
  const scheme = childEl(containerEl, 'schemeClr');
  const prst = childEl(containerEl, 'prstClr');
  const sys = childEl(containerEl, 'sysClr');

  if (srgb) {
    colorNode = srgb;
    baseHex = srgb.getAttribute('val');
  } else if (scheme) {
    colorNode = scheme;
    const name = scheme.getAttribute('val');
    if (name === 'phClr') {
      baseHex = phColor ? String(phColor).replace(/^#/, '') : themeColors.accent1;
    } else {
      const mapped = colorMap[name] || name;
      baseHex = themeColors[mapped] || DEFAULT_THEME_COLORS[mapped] || null;
    }
  } else if (prst) {
    colorNode = prst;
    baseHex = PRESET_COLORS[prst.getAttribute('val')] || null;
  } else if (sys) {
    colorNode = sys;
    baseHex = sys.getAttribute('lastClr') || (sys.getAttribute('val') === 'windowText' ? '000000' : 'FFFFFF');
  }

  if (!baseHex) return null;
  if (baseHex === 'transparent') return 'transparent';
  return applyColorTransforms(baseHex, colorNode);
}

export function parseFill(parentEl, themeColors, colorMap, rels = null, baseDir = '', phColor = null) {
  if (!parentEl) return null;
  if (childEl(parentEl, 'noFill')) return { kind: 'none' };

  const solid = childEl(parentEl, 'solidFill');
  if (solid) {
    const color = resolveColor(solid, themeColors, colorMap, phColor);
    return color ? { kind: 'solid', color } : null;
  }

  const grad = childEl(parentEl, 'gradFill');
  if (grad) {
    const gsLst = childEl(grad, 'gsLst');
    const stops = childEls(gsLst, 'gs')
      .map(gs => ({
        pos: clamp(Number(gs.getAttribute('pos') || 0) / 1000, 0, 100),
        color: resolveColor(gs, themeColors, colorMap, phColor)
      }))
      .filter(stop => stop.color)
      .sort((a, b) => a.pos - b.pos);
    if (!stops.length) return null;
    const lin = childEl(grad, 'lin');
    const angRaw = Number(lin?.getAttribute('ang') || 0);
    const cssAngle = Math.round(((angRaw / 60000) + 90) % 360);
    const stopCss = stops.map(s => `${s.color} ${s.pos.toFixed(1)}%`).join(', ');
    return {
      kind: 'gradient',
      css: `linear-gradient(${cssAngle}deg, ${stopCss})`,
      color: stops[0].color
    };
  }

  const blipFill = childEl(parentEl, 'blipFill');
  if (blipFill && rels) {
    const blip = childEl(blipFill, 'blip');
    const embed = getRelAttr(blip, 'embed');
    const rel = embed ? rels.get(embed) : null;
    if (rel && rel.targetMode !== 'External' && rel.target) {
      return { kind: 'image', imagePath: resolvePartPath(baseDir, rel.target) };
    }
  }

  return null;
}

export function parseStroke(spPrEl, themeColors, colorMap, phColor = null) {
  const ln = childEl(spPrEl, 'ln');
  if (!ln) return null;
  if (childEl(ln, 'noFill')) return { widthPx: 0, color: 'transparent', dashStyle: 'none' };
  const fill = parseFill(ln, themeColors, colorMap, null, '', phColor);
  if (!fill || fill.kind === 'none') return null;
  const wAttr = Number(ln.getAttribute('w'));
  const widthPx = Number.isFinite(wAttr) && wAttr > 0 ? Math.max(0.75, wAttr / EMU_PER_PX) : 1.33;
  const dashVal = childEl(ln, 'prstDash')?.getAttribute('val') || 'solid';
  const dashStyle = dashVal.includes('dot') ? 'dotted' : dashVal.includes('dash') || dashVal.includes('Dash') ? 'dashed' : 'solid';
  return {
    widthPx,
    color: fill.color || '#000000',
    dashStyle
  };
}

export function parseTransform(xfrmEl, groupMap = null) {
  if (!xfrmEl) return null;
  const off = childEl(xfrmEl, 'off');
  const ext = childEl(xfrmEl, 'ext');
  if (!off || !ext) return null;

  let x = Number(off.getAttribute('x') || 0) / EMU_PER_PX;
  let y = Number(off.getAttribute('y') || 0) / EMU_PER_PX;
  let w = Number(ext.getAttribute('cx') || 0) / EMU_PER_PX;
  let h = Number(ext.getAttribute('cy') || 0) / EMU_PER_PX;

  if (groupMap && groupMap.chExtW > 0 && groupMap.chExtH > 0) {
    const sx = groupMap.w / groupMap.chExtW;
    const sy = groupMap.h / groupMap.chExtH;
    x = groupMap.x + (x - groupMap.chOffX) * sx;
    y = groupMap.y + (y - groupMap.chOffY) * sy;
    w *= sx;
    h *= sy;
  }

  const rot = Number(xfrmEl.getAttribute('rot') || 0) / 60000;
  const flipH = xfrmEl.getAttribute('flipH') === '1';
  const flipV = xfrmEl.getAttribute('flipV') === '1';
  return { x, y, w, h, rot, flipH, flipV };
}

export function parseChildTransform(xfrmEl, parentGroupMap = null) {
  const box = parseTransform(xfrmEl, parentGroupMap);
  if (!box) return null;
  const chOff = childEl(xfrmEl, 'chOff');
  const chExt = childEl(xfrmEl, 'chExt');
  return {
    ...box,
    chOffX: Number(chOff?.getAttribute('x') || 0) / EMU_PER_PX,
    chOffY: Number(chOff?.getAttribute('y') || 0) / EMU_PER_PX,
    chExtW: Number(chExt?.getAttribute('cx') || 0) / EMU_PER_PX || box.w,
    chExtH: Number(chExt?.getAttribute('cy') || 0) / EMU_PER_PX || box.h
  };
}

export function parseShapeGeometry(spPrEl) {
  const prstGeom = childEl(spPrEl, 'prstGeom');
  if (!prstGeom) return { prst: 'rect', radiusRatio: 0 };
  const prst = prstGeom.getAttribute('prst') || 'rect';
  let radiusRatio = 0.16667;
  const avLst = childEl(prstGeom, 'avLst');
  const adj = childEls(avLst, 'gd').find(gd => gd.getAttribute('name') === 'adj');
  if (adj) {
    const match = /val\s+(-?\d+)/.exec(adj.getAttribute('fmla') || '');
    if (match) radiusRatio = clamp(Number(match[1]) / 100000, 0, 0.5);
  }
  return { prst, radiusRatio };
}

export function getShapeSvgDef(prst) {
  switch (prst) {
    case 'triangle':
      return { viewBox: '0 0 100 100', elements: [{ tag: 'polygon', attrs: { points: '50,2 98,98 2,98' } }] };
    case 'rtTriangle':
      return { viewBox: '0 0 100 100', elements: [{ tag: 'polygon', attrs: { points: '2,2 98,98 2,98' } }] };
    case 'diamond':
      return { viewBox: '0 0 100 100', elements: [{ tag: 'polygon', attrs: { points: '50,2 98,50 50,98 2,50' } }] };
    case 'parallelogram':
      return { viewBox: '0 0 100 100', elements: [{ tag: 'polygon', attrs: { points: '20,2 98,2 80,98 2,98' } }] };
    case 'trapezoid':
      return { viewBox: '0 0 100 100', elements: [{ tag: 'polygon', attrs: { points: '20,2 80,2 98,98 2,98' } }] };
    case 'pentagon':
      return { viewBox: '0 0 100 100', elements: [{ tag: 'polygon', attrs: { points: '50,2 98,38 80,98 20,98 2,38' } }] };
    case 'hexagon':
      return { viewBox: '0 0 100 100', elements: [{ tag: 'polygon', attrs: { points: '25,4 75,4 98,50 75,96 25,96 2,50' } }] };
    case 'chevron':
      return { viewBox: '0 0 100 100', elements: [{ tag: 'polygon', attrs: { points: '2,4 72,4 98,50 72,96 2,96 28,50' } }] };
    case 'rightArrow':
      return { viewBox: '0 0 100 100', elements: [{ tag: 'polygon', attrs: { points: '2,28 64,28 64,6 98,50 64,94 64,72 2,72' } }] };
    case 'leftArrow':
      return { viewBox: '0 0 100 100', elements: [{ tag: 'polygon', attrs: { points: '98,28 36,28 36,6 2,50 36,94 36,72 98,72' } }] };
    case 'upArrow':
      return { viewBox: '0 0 100 100', elements: [{ tag: 'polygon', attrs: { points: '28,98 28,36 6,36 50,2 94,36 72,36 72,98' } }] };
    case 'downArrow':
      return { viewBox: '0 0 100 100', elements: [{ tag: 'polygon', attrs: { points: '28,2 28,64 6,64 50,98 94,64 72,64 72,2' } }] };
    case 'plus':
      return { viewBox: '0 0 100 100', elements: [{ tag: 'polygon', attrs: { points: '35,2 65,2 65,35 98,35 98,65 65,65 65,98 35,98 35,65 2,65 2,35 35,35' } }] };
    case 'star5':
      return { viewBox: '0 0 100 100', elements: [{ tag: 'polygon', attrs: { points: '50,3 62,36 97,36 69,58 79,92 50,71 21,92 31,58 3,36 38,36' } }] };
    case 'line':
    case 'straightConnector1':
      return { viewBox: '0 0 100 100', elements: [{ tag: 'line', attrs: { x1: '0', y1: '50', x2: '100', y2: '50' } }], isLine: true };
    default:
      return null;
  }
}

export function normalizePhType(type = '') {
  if (type === 'ctrTitle') return 'title';
  if (type === 'subTitle') return 'body';
  return type;
}

export function parsePlaceholderInfo(nvEl) {
  const nvPr = childEl(nvEl, 'nvPr');
  const ph = childEl(nvPr, 'ph');
  if (!ph) return null;
  return {
    type: ph.getAttribute('type') || '',
    idx: ph.getAttribute('idx') || ''
  };
}

function parseStyleRefFill(styleEl, themeColors, colorMap) {
  if (!styleEl) return { fill: null, stroke: null, fontColor: null };
  const fillRef = childEl(styleEl, 'fillRef');
  const lnRef = childEl(styleEl, 'lnRef');
  const fontRef = childEl(styleEl, 'fontRef');

  const fillIdx = Number(fillRef?.getAttribute('idx') || 0);
  const fillColor = fillIdx > 0 ? resolveColor(fillRef, themeColors, colorMap) : null;
  const lnIdx = Number(lnRef?.getAttribute('idx') || 0);
  const lnColor = lnIdx > 0 ? resolveColor(lnRef, themeColors, colorMap) : null;
  const fontColor = resolveColor(fontRef, themeColors, colorMap);

  return {
    fill: fillColor ? { kind: 'solid', color: fillColor } : null,
    stroke: lnColor ? { widthPx: 1.33, color: lnColor, dashStyle: 'solid' } : null,
    fontColor
  };
}

export function extractPlaceholders(doc, themeColors = DEFAULT_THEME_COLORS, colorMap = DEFAULT_COLOR_MAP, rels = null, baseDir = '') {
  const byKey = new Map();
  const spTree = descendantEl(doc?.documentElement, 'spTree');
  if (!spTree) return byKey;

  for (const sp of childEls(spTree, 'sp')) {
    const nvSpPr = childEl(sp, 'nvSpPr');
    const ph = parsePlaceholderInfo(nvSpPr);
    if (!ph) continue;
    const spPr = childEl(sp, 'spPr');
    const styleEl = childEl(sp, 'style');
    const styleRefs = parseStyleRefFill(styleEl, themeColors, colorMap);
    const box = parseTransform(childEl(spPr, 'xfrm'));
    const fill = parseFill(spPr, themeColors, colorMap, rels, baseDir) || styleRefs.fill;
    const stroke = parseStroke(spPr, themeColors, colorMap) || styleRefs.stroke;
    const geom = parseShapeGeometry(spPr);
    const txBody = childEl(sp, 'txBody');
    const entry = {
      box,
      fill,
      stroke,
      prst: geom.prst,
      radiusRatio: geom.radiusRatio,
      lstStyle: childEl(txBody, 'lstStyle'),
      bodyPr: childEl(txBody, 'bodyPr'),
      fontColor: styleRefs.fontColor
    };
    if (ph.idx) byKey.set(`idx:${ph.idx}`, entry);
    if (ph.type) {
      byKey.set(`type:${ph.type}`, entry);
      const norm = normalizePhType(ph.type);
      if (!byKey.has(`norm:${norm}`)) byKey.set(`norm:${norm}`, entry);
    }
  }
  return byKey;
}

export function lookupPlaceholder(map, ph) {
  if (!map || !ph) return null;
  if (ph.idx && map.has(`idx:${ph.idx}`)) return map.get(`idx:${ph.idx}`);
  if (ph.type && map.has(`type:${ph.type}`)) return map.get(`type:${ph.type}`);
  if (ph.type && map.has(`norm:${normalizePhType(ph.type)}`)) return map.get(`norm:${normalizePhType(ph.type)}`);
  return null;
}

function readBackgroundNode(doc, rels, baseDir, themeColors, colorMap) {
  const cSld = childEl(doc?.documentElement, 'cSld');
  const bg = childEl(cSld, 'bg');
  if (!bg) return null;
  const bgPr = childEl(bg, 'bgPr');
  if (bgPr) return parseFill(bgPr, themeColors, colorMap, rels, baseDir);
  const bgRef = childEl(bg, 'bgRef');
  if (bgRef) {
    const color = resolveColor(bgRef, themeColors, colorMap);
    if (color) return { kind: 'solid', color };
  }
  return null;
}

export function resolveBackground(layers, themeColors = DEFAULT_THEME_COLORS, colorMap = DEFAULT_COLOR_MAP) {
  for (const layer of layers) {
    if (!layer?.doc) continue;
    const fill = readBackgroundNode(layer.doc, layer.rels, layer.baseDir, themeColors, colorMap);
    if (fill && fill.kind !== 'none') return fill;
  }
  return { kind: 'solid', color: '#ffffff' };
}

function toRoman(num) {
  const table = [
    [1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'],
    [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'],
    [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']
  ];
  let n = Math.max(1, num);
  let out = '';
  for (const [val, sym] of table) {
    while (n >= val) { out += sym; n -= val; }
  }
  return out;
}

function toAlpha(num) {
  let n = Math.max(1, num);
  let out = '';
  while (n > 0) {
    n--;
    out = String.fromCharCode(65 + (n % 26)) + out;
    n = Math.floor(n / 26);
  }
  return out;
}

export function formatListMarker(type = 'arabicPeriod', index = 0, startAt = 1) {
  const n = Math.max(1, startAt + index);
  switch (type) {
    case 'arabicParenR': return `${n})`;
    case 'arabicParenBoth': return `(${n})`;
    case 'arabicPlain': return `${n}`;
    case 'alphaLcPeriod': return `${toAlpha(n).toLowerCase()}.`;
    case 'alphaUcPeriod': return `${toAlpha(n)}.`;
    case 'alphaLcParenR': return `${toAlpha(n).toLowerCase()})`;
    case 'alphaUcParenR': return `${toAlpha(n)})`;
    case 'romanLcPeriod': return `${toRoman(n).toLowerCase()}.`;
    case 'romanUcPeriod': return `${toRoman(n)}.`;
    case 'romanLcParenR': return `${toRoman(n).toLowerCase()})`;
    case 'romanUcParenR': return `${toRoman(n)})`;
    case 'arabicPeriod':
    default:
      return `${n}.`;
  }
}

function findLvlStyle(lstStyle, lvl) {
  if (!lstStyle) return null;
  const tag = `lvl${clamp(lvl, 0, 8) + 1}pPr`;
  return childEl(lstStyle, tag);
}

function resolveFontFamily(typeface, themeFonts) {
  if (!typeface) return '';
  if (typeface === '+mj-lt') return themeFonts?.major || '';
  if (typeface === '+mn-lt') return themeFonts?.minor || '';
  return typeface;
}

function parseRunStyle(rPrList, ctx) {
  const style = {
    bold: false,
    italic: false,
    underline: false,
    strike: false,
    baseline: 0,
    fontSizePx: null,
    fontFamily: '',
    color: null
  };
  // Apply lowest-priority defaults first so more specific rPr overrides them.
  for (const rPr of rPrList) {
    if (!rPr) continue;
    const b = rPr.getAttribute('b');
    if (b !== null) style.bold = b === '1' || b === 'true';
    const i = rPr.getAttribute('i');
    if (i !== null) style.italic = i === '1' || i === 'true';
    const u = rPr.getAttribute('u');
    if (u !== null) style.underline = u !== 'none';
    const strike = rPr.getAttribute('strike');
    if (strike !== null) style.strike = strike !== 'noStrike';
    const baseline = Number(rPr.getAttribute('baseline'));
    if (Number.isFinite(baseline) && rPr.hasAttribute('baseline')) style.baseline = baseline;
    const sz = Number(rPr.getAttribute('sz'));
    if (Number.isFinite(sz) && sz > 0) style.fontSizePx = (sz / 100) * (96 / 72);
    const latin = childEl(rPr, 'latin')?.getAttribute('typeface');
    const resolvedFont = resolveFontFamily(latin, ctx.themeFonts);
    if (resolvedFont) style.fontFamily = resolvedFont;
    const solid = childEl(rPr, 'solidFill');
    if (solid) {
      const c = resolveColor(solid, ctx.themeColors, ctx.colorMap, ctx.phColor);
      if (c) style.color = c;
    }
  }
  return style;
}

function parseParagraphList(pPrChain) {
  let mode = 'none';
  let char = '•';
  let autoType = 'arabicPeriod';
  let startAt = 1;
  for (const pPr of pPrChain) {
    if (!pPr) continue;
    if (childEl(pPr, 'buNone')) {
      mode = 'none';
    } else if (childEl(pPr, 'buChar')) {
      mode = 'char';
      char = childEl(pPr, 'buChar').getAttribute('char') || '•';
    } else if (childEl(pPr, 'buAutoNum')) {
      mode = 'auto';
      const auto = childEl(pPr, 'buAutoNum');
      autoType = auto.getAttribute('type') || 'arabicPeriod';
      const s = Number(auto.getAttribute('startAt'));
      if (Number.isFinite(s) && s >= 1) startAt = s;
    }
  }
  return { mode, char, autoType, startAt };
}

function extractParagraphRuns(paragraph, ctx, pPrChain) {
  const runs = [];
  const baseDefRPrs = pPrChain.map(pPr => childEl(pPr, 'defRPr'));

  for (const node of paragraph.children) {
    if (node.localName === 'r' || node.localName === 'fld') {
      const tEl = childEl(node, 't');
      let text = tEl?.textContent || '';
      if (node.localName === 'fld' && node.getAttribute('type') === 'slidenum' && ctx.slideNumber) {
        text = String(ctx.slideNumber);
      }
      if (!text) continue;
      const rPr = childEl(node, 'rPr');
      const style = parseRunStyle([...baseDefRPrs, rPr], ctx);
      if (!style.fontSizePx) {
        style.fontSizePx = ctx.defaultFontSizePx || 18;
      }
      if (!style.color) {
        style.color = ctx.defaultColor || '#111827';
      }
      const hlink = childEl(rPr, 'hlinkClick');
      const relId = getRelAttr(hlink, 'id');
      const rel = relId ? ctx.rels?.get(relId) : null;
      const href = rel ? safeExternalHref(rel.target) : null;
      if (href && !childEl(rPr, 'solidFill') && ctx.themeColors?.hlink) {
        style.color = `#${ctx.themeColors.hlink}`;
        style.underline = true;
      }
      runs.push({ kind: 'text', text, style, href });
    } else if (node.localName === 'br') {
      runs.push({ kind: 'br' });
    }
  }
  return runs;
}

export function parseTextBody(txBodyEl, ctx = {}) {
  const empty = { anchor: 't', insets: { l: 9.6, t: 4.8, r: 9.6, b: 4.8 }, paragraphs: [] };
  if (!txBodyEl) return empty;

  const bodyPr = childEl(txBodyEl, 'bodyPr') || ctx.fallbackBodyPr;
  const anchor = bodyPr?.getAttribute('anchor') || 't';
  const inset = (attr, defEmu) => {
    const raw = bodyPr?.getAttribute(attr);
    const val = raw !== null && raw !== undefined ? Number(raw) : defEmu;
    return Number.isFinite(val) ? val / EMU_PER_PX : defEmu / EMU_PER_PX;
  };
  const insets = {
    l: inset('lIns', 91440),
    t: inset('tIns', 45720),
    r: inset('rIns', 91440),
    b: inset('bIns', 45720)
  };

  const shapeLstStyle = childEl(txBodyEl, 'lstStyle');
  const autoCounters = new Map();
  const paragraphs = [];

  for (const p of childEls(txBodyEl, 'p')) {
    const pPr = childEl(p, 'pPr');
    const lvl = clamp(Number(pPr?.getAttribute('lvl') || 0), 0, 8);
    const pPrChain = [
      ctx.masterTextStyle ? findLvlStyle(ctx.masterTextStyle, lvl) : null,
      ctx.layoutLstStyle ? findLvlStyle(ctx.layoutLstStyle, lvl) : null,
      ctx.masterLstStyle ? findLvlStyle(ctx.masterLstStyle, lvl) : null,
      findLvlStyle(shapeLstStyle, lvl),
      pPr
    ];

    let align = 'left';
    let marL = lvl * 24;
    let indent = 0;
    for (const item of pPrChain) {
      if (!item) continue;
      const algn = item.getAttribute('algn');
      if (algn === 'ctr') align = 'center';
      else if (algn === 'r') align = 'right';
      else if (algn === 'just') align = 'justify';
      else if (algn === 'l') align = 'left';

      if (item.hasAttribute('marL')) marL = Number(item.getAttribute('marL')) / EMU_PER_PX;
      if (item.hasAttribute('indent')) indent = Number(item.getAttribute('indent')) / EMU_PER_PX;
    }

    const listInfo = parseParagraphList(pPrChain);
    let marker = '';
    if (listInfo.mode === 'char') {
      marker = listInfo.char;
      autoCounters.delete(lvl);
    } else if (listInfo.mode === 'auto') {
      const key = `${lvl}:${listInfo.autoType}`;
      const count = autoCounters.get(key) ?? 0;
      marker = formatListMarker(listInfo.autoType, count, listInfo.startAt);
      autoCounters.set(key, count + 1);
    } else {
      autoCounters.delete(lvl);
    }

    const runs = extractParagraphRuns(p, ctx, pPrChain);
    const text = runs.map(r => (r.kind === 'br' ? '\n' : r.text)).join('');
    paragraphs.push({
      lvl,
      align,
      marL: Math.max(0, marL),
      indent,
      marker,
      runs,
      text
    });
  }

  return { anchor, insets, paragraphs };
}

export function parseTable(tblEl, ctx = {}) {
  if (!tblEl) return null;
  const tblPr = childEl(tblEl, 'tblPr');
  const firstRow = tblPr?.getAttribute('firstRow') === '1';
  const bandRow = tblPr?.getAttribute('bandRow') === '1';

  const tblGrid = childEl(tblEl, 'tblGrid');
  const colWidths = childEls(tblGrid, 'gridCol').map(col => Number(col.getAttribute('w') || 0) / EMU_PER_PX);
  const totalWidth = colWidths.reduce((sum, w) => sum + w, 0);
  const colPercents = totalWidth > 0 ? colWidths.map(w => (w / totalWidth) * 100) : [];

  const rows = [];
  const rawRows = childEls(tblEl, 'tr');
  for (let rowIndex = 0; rowIndex < rawRows.length; rowIndex++) {
    const tr = rawRows[rowIndex];
    const rowHeightPx = Number(tr.getAttribute('h') || 0) / EMU_PER_PX;
    const cells = [];
    for (const tc of childEls(tr, 'tc')) {
      if (tc.getAttribute('hMerge') === '1' || tc.getAttribute('vMerge') === '1') continue;
      const colSpan = Math.max(1, Number(tc.getAttribute('gridSpan') || 1));
      const rowSpan = Math.max(1, Number(tc.getAttribute('rowSpan') || 1));
      const tcPr = childEl(tc, 'tcPr');
      const fill = parseFill(tcPr, ctx.themeColors, ctx.colorMap);
      const anchor = tcPr?.getAttribute('anchor') || 't';
      const txBody = childEl(tc, 'txBody');
      const body = parseTextBody(txBody, { ...ctx, defaultFontSizePx: 14 });
      cells.push({
        colSpan,
        rowSpan,
        fill,
        anchor,
        isHeader: firstRow && rowIndex === 0,
        paragraphs: body.paragraphs
      });
    }
    rows.push({ rowHeightPx, cells });
  }

  return { firstRow, bandRow, colPercents, rows };
}

export function extractChartSummary(chartDoc) {
  if (!chartDoc?.documentElement) return null;
  const titleEl = descendantEl(chartDoc.documentElement, 'title');
  const title = titleEl
    ? descendantEls(titleEl, 't').map(el => el.textContent).join(' ').trim()
    : 'Chart';

  const seriesEls = descendantEls(chartDoc.documentElement, 'ser');
  if (!seriesEls.length) return { title: title || 'Chart', headers: [], rows: [] };

  let categories = [];
  const seriesData = [];
  for (let i = 0; i < seriesEls.length; i++) {
    const ser = seriesEls[i];
    const tx = childEl(ser, 'tx');
    const name = (tx ? descendantEls(tx, 'v').map(v => v.textContent).join('') : '') || `Series ${i + 1}`;
    const cat = childEl(ser, 'cat') || childEl(ser, 'xVal');
    if (cat && !categories.length) {
      categories = descendantEls(cat, 'v').map(v => v.textContent.trim());
    }
    const val = childEl(ser, 'val') || childEl(ser, 'yVal');
    const values = val ? descendantEls(val, 'v').map(v => v.textContent.trim()) : [];
    seriesData.push({ name: name.trim(), values });
  }

  const maxLen = Math.max(categories.length, ...seriesData.map(s => s.values.length));
  const headers = ['Category', ...seriesData.map(s => s.name)];
  const rows = [];
  for (let r = 0; r < maxLen; r++) {
    rows.push([
      categories[r] ?? String(r + 1),
      ...seriesData.map(s => s.values[r] ?? '')
    ]);
  }
  return { title: title || 'Chart', headers, rows };
}

export function extractDiagramText(diagramDoc) {
  if (!diagramDoc?.documentElement) return [];
  const lines = [];
  for (const p of descendantEls(diagramDoc.documentElement, 'p')) {
    const text = descendantEls(p, 't').map(t => t.textContent).join('').trim();
    if (text) lines.push(text);
  }
  return lines;
}
