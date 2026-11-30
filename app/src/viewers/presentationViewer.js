import { escapeHtml } from '../utils/safeHtml.js';
import JSZip from 'jszip';
import { icons } from '../icons.js';
import { formatFileSize } from '../utils/fileHelpers.js';
import {
  EMU_PER_PX,
  DEFAULT_THEME_COLORS,
  DEFAULT_COLOR_MAP,
  resolvePartPath,
  partDir,
  childEl,
  childEls,
  descendantEl,
  descendantEls,
  getRelAttr,
  parseTheme,
  parseColorMap,
  parseFill,
  parseStroke,
  parseTransform,
  parseChildTransform,
  parseShapeGeometry,
  getShapeSvgDef,
  parsePlaceholderInfo,
  extractPlaceholders,
  lookupPlaceholder,
  resolveBackground,
  parseTextBody,
  parseTable,
  extractChartSummary,
  extractDiagramText
} from '../utils/pptxParser.js';

const MAX_SLIDES = 500;
const MAX_IMAGE_BYTES = 32 * 1024 * 1024;
const MAX_XML_BYTES = 16 * 1024 * 1024;
const DEFAULT_SLIDE_WIDTH = 1280;
const DEFAULT_SLIDE_HEIGHT = 720;

const SVG_NS = 'http://www.w3.org/2000/svg';

function isEditableTarget(target) {
  if (!target) return false;
  if (target.closest?.('#header-tabs-list')) return true;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return Boolean(target.isContentEditable);
}

function collectShapes(tree, out, groupMap = null) {
  if (!tree?.children) return;
  for (const child of tree.children) {
    if (child.localName === 'sp') {
      out.push({ kind: 'shape', element: child, groupMap });
    } else if (child.localName === 'pic') {
      out.push({ kind: 'image', element: child, groupMap });
    } else if (child.localName === 'graphicFrame') {
      out.push({ kind: 'frame', element: child, groupMap });
    } else if (child.localName === 'grpSp') {
      const spPr = childEl(child, 'grpSpPr');
      const nextMap = parseChildTransform(childEl(spPr, 'xfrm'), groupMap) || groupMap;
      collectShapes(child, out, nextMap);
    }
  }
}

export class PresentationViewer {
  constructor(container, toolbarContainer) {
    this.container = container;
    this.toolbarContainer = toolbarContainer;
    this.zip = null;
    this.slides = [];
    this.index = 0;
    this.slideWidthPx = DEFAULT_SLIDE_WIDTH;
    this.slideHeightPx = DEFAULT_SLIDE_HEIGHT;
    this.ratio = DEFAULT_SLIDE_WIDTH / DEFAULT_SLIDE_HEIGHT;

    this.viewMode = 'layout'; // 'layout' | 'reading'
    this.zoomMode = 'fit'; // 'fit' | 'manual'
    this.zoom = 1;
    this.fitScale = 1;
    this.sidebarOpen = true;
    this.notesOpen = false;

    this.findQuery = '';
    this.findMatches = [];
    this.matchIndex = -1;
    this.findTimer = null;

    this.imageUrls = [];
    this.slideGeneration = 0;
    this.findGeneration = 0;
    this.indexGeneration = 0;
    this.destroyed = false;
    this.suspended = false;
    this.printing = false;

    this.xmlCache = new Map();
    this.relsCache = new Map();
    this.themeCache = new Map();
    this.masterCache = new Map();
    this.layoutCache = new Map();
    this.slideSummaries = [];
    this.presentationThemePath = null;
    this.presentationColorMap = { ...DEFAULT_COLOR_MAP };

    this.resizeObserver = null;
    this.workspaceEl = null;
    this.sidebarEl = null;
    this.thumbListEl = null;
    this.viewportEl = null;
    this.stageWrapEl = null;
    this.onKeyDown = this.handleKeyDown.bind(this);
  }

  async readXml(path) {
    if (!path) return null;
    if (this.xmlCache.has(path)) return this.xmlCache.get(path);
    const entry = this.zip?.file(path);
    if (!entry) return null;
    const declared = entry._data?.uncompressedSize ?? 0;
    if (declared > MAX_XML_BYTES) {
      throw new Error(`${path} expands past the ${formatFileSize(MAX_XML_BYTES)} XML limit.`);
    }
    const text = await entry.async('string');
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    if (doc.getElementsByTagName('parsererror').length) {
      throw new Error(`Could not parse ${path}.`);
    }
    this.xmlCache.set(path, doc);
    return doc;
  }

  async relationships(path) {
    if (!path) return new Map();
    if (this.relsCache.has(path)) return this.relsCache.get(path);
    const doc = await this.readXml(path);
    const map = new Map();
    if (doc) {
      for (const node of doc.getElementsByTagName('Relationship')) {
        map.set(node.getAttribute('Id'), {
          target: node.getAttribute('Target') || '',
          type: node.getAttribute('Type') || '',
          targetMode: node.getAttribute('TargetMode') || ''
        });
      }
    }
    this.relsCache.set(path, map);
    return map;
  }

  relsPathFor(partPath) {
    return partPath.replace(/([^/]+)$/, '_rels/$1.rels');
  }

  async render(arrayBuffer, filename = 'presentation.pptx') {
    this.filename = filename;
    this.container.innerHTML = '<div class="viewer-loading"><div class="spinner"></div><p>Reading presentation...</p></div>';
    try {
      const bytes = arrayBuffer instanceof Uint8Array ? arrayBuffer : new Uint8Array(arrayBuffer);
      if (bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0) {
        throw new Error('Legacy binary .ppt is not supported. Convert it to .pptx with PowerPoint or LibreOffice.');
      }
      this.zip = await JSZip.loadAsync(bytes);
      const presentation = await this.readXml('ppt/presentation.xml');
      if (!presentation) {
        throw new Error('This is not a PowerPoint presentation: ppt/presentation.xml is missing.');
      }

      const size = descendantEl(presentation.documentElement, 'sldSz');
      const cx = Number(size?.getAttribute('cx'));
      const cy = Number(size?.getAttribute('cy'));
      if (cx > 0 && cy > 0) {
        this.slideWidthPx = Math.max(320, cx / EMU_PER_PX);
        this.slideHeightPx = Math.max(240, cy / EMU_PER_PX);
        this.ratio = this.slideWidthPx / this.slideHeightPx;
      }

      const rels = await this.relationships('ppt/_rels/presentation.xml.rels');
      const themeRel = [...rels.values()].find(rel => rel.type.endsWith('/theme'));
      if (themeRel?.target) {
        this.presentationThemePath = resolvePartPath('ppt/', themeRel.target);
      }

      this.slides = descendantEls(presentation.documentElement, 'sldId')
        .map(node => rels.get(getRelAttr(node, 'id'))?.target)
        .filter(Boolean)
        .map(target => resolvePartPath('ppt/', target));

      this.truncated = this.slides.length > MAX_SLIDES;
      this.slides = this.slides.slice(0, MAX_SLIDES);
      if (!this.slides.length) throw new Error('The presentation contains no slides.');

      this.slideSummaries = this.slides.map((_, idx) => ({
        title: `Slide ${idx + 1}`,
        snippet: '',
        bgColor: '',
        hasNotes: false,
        hasTable: false,
        hasImage: false,
        searchText: null,
        notesText: ''
      }));

      this.index = 0;
      this.setupWorkspace();
      this.renderToolbar();
      this.renderSidebar();
      window.addEventListener('keydown', this.onKeyDown);
      await this.showSlide(0);
      this.indexSlidesInBackground();
    } catch (error) {
      this.showError(error.message || 'The file could not be parsed as a valid PPTX.');
    }
  }

  setupWorkspace() {
    this.container.innerHTML = '';
    const workspace = document.createElement('div');
    workspace.className = `pptx-workspace${this.sidebarOpen ? '' : ' sidebar-collapsed'}`;

    const sidebar = document.createElement('aside');
    sidebar.className = 'pptx-sidebar';
    sidebar.setAttribute('aria-label', 'Slide list');

    const thumbList = document.createElement('div');
    thumbList.className = 'pptx-thumb-list';
    sidebar.appendChild(thumbList);

    const viewport = document.createElement('div');
    viewport.className = 'pptx-viewport';
    viewport.tabIndex = 0;
    viewport.setAttribute('aria-label', 'Presentation viewport');

    const stageWrap = document.createElement('div');
    stageWrap.className = 'pptx-slide-shell';
    viewport.appendChild(stageWrap);

    workspace.append(sidebar, viewport);
    this.container.appendChild(workspace);

    this.workspaceEl = workspace;
    this.sidebarEl = sidebar;
    this.thumbListEl = thumbList;
    this.viewportEl = viewport;
    this.stageWrapEl = stageWrap;

    this.observeResize();
  }

  observeResize() {
    this.resizeObserver?.disconnect();
    if (!this.viewportEl) return;
    this.resizeObserver = new ResizeObserver(() => {
      if (this.destroyed || this.suspended) return;
      if (this.viewMode === 'layout' && this.zoomMode === 'fit') {
        this.applyLayoutScale();
      }
    });
    this.resizeObserver.observe(this.viewportEl);
  }

  showError(message) {
    this.container.innerHTML = `
      <div class="viewer-error">
        <div class="error-icon">${icons.filePresentation}</div>
        <h3>Failed to open presentation</h3>
        <p>${escapeHtml(message)}</p>
      </div>
    `;
  }

  goTo(index) {
    this.showSlide(index).catch(error => this.showError(error.message));
  }

  async loadTheme(themePath) {
    if (!themePath) return { colors: { ...DEFAULT_THEME_COLORS }, fonts: { major: '', minor: '' } };
    if (this.themeCache.has(themePath)) return this.themeCache.get(themePath);
    const doc = await this.readXml(themePath);
    const theme = parseTheme(doc);
    this.themeCache.set(themePath, theme);
    return theme;
  }

  async loadMaster(masterPath) {
    if (!masterPath) return null;
    if (this.masterCache.has(masterPath)) return this.masterCache.get(masterPath);
    const doc = await this.readXml(masterPath);
    if (!doc) return null;
    const rels = await this.relationships(this.relsPathFor(masterPath));
    const baseDir = partDir(masterPath);
    const themeRel = [...rels.values()].find(rel => rel.type.endsWith('/theme'));
    const themePath = themeRel?.target ? resolvePartPath(baseDir, themeRel.target) : this.presentationThemePath;
    const theme = await this.loadTheme(themePath);
    const colorMap = parseColorMap(doc, DEFAULT_COLOR_MAP);
    const placeholders = extractPlaceholders(doc, theme.colors, colorMap, rels, baseDir);

    const txStylesEl = childEl(doc.documentElement, 'txStyles');
    const txStyles = {
      title: childEl(txStylesEl, 'titleStyle'),
      body: childEl(txStylesEl, 'bodyStyle'),
      other: childEl(txStylesEl, 'otherStyle')
    };

    const master = { path: masterPath, doc, rels, baseDir, theme, colorMap, placeholders, txStyles };
    this.masterCache.set(masterPath, master);
    return master;
  }

  async loadLayout(layoutPath) {
    if (!layoutPath) return null;
    if (this.layoutCache.has(layoutPath)) return this.layoutCache.get(layoutPath);
    const doc = await this.readXml(layoutPath);
    if (!doc) return null;
    const rels = await this.relationships(this.relsPathFor(layoutPath));
    const baseDir = partDir(layoutPath);
    const masterRel = [...rels.values()].find(rel => rel.type.endsWith('/slideMaster'));
    const masterPath = masterRel?.target ? resolvePartPath(baseDir, masterRel.target) : null;
    const master = await this.loadMaster(masterPath);
    const theme = master?.theme || await this.loadTheme(this.presentationThemePath);
    const colorMap = parseColorMap(doc, master?.colorMap || DEFAULT_COLOR_MAP);
    const placeholders = extractPlaceholders(doc, theme.colors, colorMap, rels, baseDir);

    const layout = { path: layoutPath, doc, rels, baseDir, master, theme, colorMap, placeholders };
    this.layoutCache.set(layoutPath, layout);
    return layout;
  }

  parseShapeElement(item, ctx, isMasterOrLayout = false) {
    const { kind, element, groupMap } = item;
    if (kind === 'shape') {
      const nvSpPr = childEl(element, 'nvSpPr');
      const ph = parsePlaceholderInfo(nvSpPr);
      if (isMasterOrLayout && ph) return null;

      const layoutPh = lookupPlaceholder(ctx.layoutPlaceholders, ph);
      const masterPh = lookupPlaceholder(ctx.masterPlaceholders, ph);
      const spPr = childEl(element, 'spPr');
      const box = parseTransform(childEl(spPr, 'xfrm'), groupMap) || layoutPh?.box || masterPh?.box || null;
      const fill =
        parseFill(spPr, ctx.themeColors, ctx.colorMap, ctx.rels, ctx.baseDir) ||
        layoutPh?.fill ||
        masterPh?.fill ||
        null;
      const stroke =
        parseStroke(spPr, ctx.themeColors, ctx.colorMap) ||
        layoutPh?.stroke ||
        masterPh?.stroke ||
        null;
      const ownGeom = childEl(spPr, 'prstGeom') ? parseShapeGeometry(spPr) : null;
      const prst = ownGeom?.prst || layoutPh?.prst || masterPh?.prst || 'rect';
      const radiusRatio = ownGeom?.radiusRatio ?? layoutPh?.radiusRatio ?? masterPh?.radiusRatio ?? 0;

      const phType = ph?.type || '';
      const isTitle = phType === 'title' || phType === 'ctrTitle';
      const isSubtitleOrBody = phType === 'body' || phType === 'subTitle';
      const masterTextStyle = isTitle
        ? ctx.masterTxStyles?.title
        : isSubtitleOrBody
          ? ctx.masterTxStyles?.body
          : ph
            ? ctx.masterTxStyles?.other
            : null;

      const txBodyEl = childEl(element, 'txBody');
      const textBody = parseTextBody(txBodyEl, {
        themeColors: ctx.themeColors,
        themeFonts: ctx.themeFonts,
        colorMap: ctx.colorMap,
        rels: ctx.rels,
        slideNumber: ctx.slideNumber,
        layoutLstStyle: layoutPh?.lstStyle,
        masterLstStyle: masterPh?.lstStyle,
        masterTextStyle,
        fallbackBodyPr: layoutPh?.bodyPr || masterPh?.bodyPr,
        defaultFontSizePx: isTitle ? 36 : 18,
        defaultColor: layoutPh?.fontColor || masterPh?.fontColor || ctx.defaultTextColor
      });

      const hasText = textBody.paragraphs.some(p => p.text.trim());
      if (!hasText && !fill && !stroke && !getShapeSvgDef(prst)) return null;

      return {
        kind: 'shape',
        isTitle,
        phType,
        box,
        fill,
        stroke,
        prst,
        radiusRatio,
        textBody
      };
    }

    if (kind === 'image') {
      const nvPicPr = childEl(element, 'nvPicPr');
      const ph = parsePlaceholderInfo(nvPicPr);
      if (isMasterOrLayout && ph) return null;

      const layoutPh = lookupPlaceholder(ctx.layoutPlaceholders, ph);
      const masterPh = lookupPlaceholder(ctx.masterPlaceholders, ph);
      const spPr = childEl(element, 'spPr');
      const box = parseTransform(childEl(spPr, 'xfrm'), groupMap) || layoutPh?.box || masterPh?.box || null;
      const blipFill = childEl(element, 'blipFill');
      const blip = childEl(blipFill, 'blip');
      const embed = getRelAttr(blip, 'embed');
      const rel = embed ? ctx.rels?.get(embed) : null;
      if (!rel || rel.targetMode === 'External' || !rel.target) return null;

      const imagePath = resolvePartPath(ctx.baseDir, rel.target);
      const cNvPr = childEl(nvPicPr, 'cNvPr');
      const alt = cNvPr?.getAttribute('descr') || cNvPr?.getAttribute('name') || 'Slide image';
      const stroke = parseStroke(spPr, ctx.themeColors, ctx.colorMap);
      return { kind: 'image', box, imagePath, alt, stroke };
    }

    if (kind === 'frame') {
      const nvPr = childEl(element, 'nvGraphicFramePr');
      if (isMasterOrLayout && parsePlaceholderInfo(nvPr)) return null;
      const box = parseTransform(childEl(element, 'xfrm'), groupMap);
      const tblEl = descendantEl(element, 'tbl');
      if (tblEl) {
        const table = parseTable(tblEl, {
          themeColors: ctx.themeColors,
          themeFonts: ctx.themeFonts,
          colorMap: ctx.colorMap,
          rels: ctx.rels,
          slideNumber: ctx.slideNumber,
          defaultColor: ctx.defaultTextColor
        });
        return table && table.rows.length ? { kind: 'table', box, table } : null;
      }
      const chartEl = descendantEl(element, 'chart');
      if (chartEl) {
        const relId = getRelAttr(chartEl, 'id');
        const rel = relId ? ctx.rels?.get(relId) : null;
        if (rel && rel.targetMode !== 'External' && rel.target) {
          return { kind: 'chart', box, chartPath: resolvePartPath(ctx.baseDir, rel.target) };
        }
      }
      const relIds = descendantEl(element, 'relIds');
      if (relIds) {
        const dmId = getRelAttr(relIds, 'dm');
        const rel = dmId ? ctx.rels?.get(dmId) : null;
        if (rel && rel.targetMode !== 'External' && rel.target) {
          return { kind: 'diagram', box, diagramPath: resolvePartPath(ctx.baseDir, rel.target) };
        }
      }
      return null;
    }

    return null;
  }

  async hydrateSlideData(slideIndex, generation = null) {
    const slidePath = this.slides[slideIndex];
    const doc = await this.readXml(slidePath);
    if (generation !== null && (generation !== this.slideGeneration || this.destroyed)) return null;
    if (!doc) throw new Error(`Slide ${slideIndex + 1} is missing from the archive.`);

    const rels = await this.relationships(this.relsPathFor(slidePath));
    const baseDir = partDir(slidePath);

    const layoutRel = [...rels.values()].find(rel => rel.type.endsWith('/slideLayout'));
    const layoutPath = layoutRel?.target ? resolvePartPath(baseDir, layoutRel.target) : null;
    const layout = await this.loadLayout(layoutPath);
    const master = layout?.master || null;
    const theme = layout?.theme || await this.loadTheme(this.presentationThemePath);
    const colorMap = parseColorMap(doc, layout?.colorMap || master?.colorMap || DEFAULT_COLOR_MAP);
    const defaultTextColor = `#${theme.colors[colorMap.tx1] || DEFAULT_THEME_COLORS.dk1}`;

    const background = resolveBackground(
      [
        { doc, rels, baseDir },
        layout ? { doc: layout.doc, rels: layout.rels, baseDir: layout.baseDir } : null,
        master ? { doc: master.doc, rels: master.rels, baseDir: master.baseDir } : null
      ],
      theme.colors,
      colorMap
    );

    const showSlideMaster = doc.documentElement?.getAttribute('showMasterSp') !== '0';
    const showLayoutMaster = layout?.doc?.documentElement?.getAttribute('showMasterSp') !== '0';
    const bgShapes = [];

    if (master && showSlideMaster && showLayoutMaster) {
      const mTree = descendantEl(master.doc.documentElement, 'spTree');
      const rawMaster = [];
      collectShapes(mTree, rawMaster);
      const mCtx = {
        themeColors: theme.colors,
        themeFonts: theme.fonts,
        colorMap,
        rels: master.rels,
        baseDir: master.baseDir,
        slideNumber: slideIndex + 1,
        defaultTextColor
      };
      for (const item of rawMaster) {
        const parsed = this.parseShapeElement(item, mCtx, true);
        if (parsed) bgShapes.push(parsed);
      }
    }

    if (layout && showSlideMaster) {
      const lTree = descendantEl(layout.doc.documentElement, 'spTree');
      const rawLayout = [];
      collectShapes(lTree, rawLayout);
      const lCtx = {
        themeColors: theme.colors,
        themeFonts: theme.fonts,
        colorMap,
        rels: layout.rels,
        baseDir: layout.baseDir,
        slideNumber: slideIndex + 1,
        defaultTextColor
      };
      for (const item of rawLayout) {
        const parsed = this.parseShapeElement(item, lCtx, true);
        if (parsed) bgShapes.push(parsed);
      }
    }

    const slideTree = descendantEl(doc.documentElement, 'spTree');
    const rawSlideShapes = [];
    collectShapes(slideTree, rawSlideShapes);

    const sCtx = {
      themeColors: theme.colors,
      themeFonts: theme.fonts,
      colorMap,
      rels,
      baseDir,
      slideNumber: slideIndex + 1,
      layoutPlaceholders: layout?.placeholders,
      masterPlaceholders: master?.placeholders,
      masterTxStyles: master?.txStyles,
      defaultTextColor
    };

    const shapes = [];
    for (const item of rawSlideShapes) {
      const parsed = this.parseShapeElement(item, sCtx, false);
      if (!parsed) continue;
      if (parsed.kind === 'chart') {
        const chartDoc = await this.readXml(parsed.chartPath).catch(() => null);
        parsed.summary = extractChartSummary(chartDoc);
      } else if (parsed.kind === 'diagram') {
        const dgmDoc = await this.readXml(parsed.diagramPath).catch(() => null);
        parsed.lines = extractDiagramText(dgmDoc);
      }
      shapes.push(parsed);
    }

    const notesLines = await this.readNotesLines(rels, baseDir);
    if (generation !== null && (generation !== this.slideGeneration || this.destroyed)) return null;

    this.updateSlideSummary(slideIndex, { background, shapes, notesLines });
    return { slideIndex, background, bgShapes, shapes, notesLines };
  }

  async readNotesLines(rels, baseDir) {
    const notesRel = [...rels.values()].find(rel => rel.type.endsWith('/notesSlide'));
    if (!notesRel?.target) return [];
    const doc = await this.readXml(resolvePartPath(baseDir, notesRel.target));
    if (!doc) return [];
    const lines = [];
    for (const sp of descendantEls(doc.documentElement, 'sp')) {
      const ph = parsePlaceholderInfo(childEl(sp, 'nvSpPr'));
      // Slide-number, date and footer placeholders are chrome, not speaker notes.
      if (ph?.type && ph.type !== 'body') continue;
      const txBody = childEl(sp, 'txBody');
      if (!txBody) continue;
      const parsed = parseTextBody(txBody);
      for (const p of parsed.paragraphs) {
        if (p.text.trim()) lines.push(p.text);
      }
    }
    return lines;
  }

  updateSlideSummary(slideIndex, { background, shapes, notesLines }) {
    let title = '';
    let snippet = '';
    let hasImage = false;
    let hasTable = false;
    const textParts = [];

    for (const shape of shapes) {
      if (shape.kind === 'image') hasImage = true;
      else if (shape.kind === 'table') {
        hasTable = true;
        for (const row of shape.table.rows) {
          for (const cell of row.cells) {
            for (const p of cell.paragraphs) {
              if (p.text.trim()) textParts.push(p.text.trim());
            }
          }
        }
      } else if (shape.kind === 'chart' && shape.summary) {
        if (shape.summary.title) textParts.push(shape.summary.title);
        for (const row of shape.summary.rows) textParts.push(row.join(' '));
      } else if (shape.kind === 'diagram' && shape.lines?.length) {
        textParts.push(...shape.lines);
      } else if (shape.kind === 'shape') {
        const joined = shape.textBody.paragraphs.map(p => p.text.trim()).filter(Boolean).join(' ');
        if (joined) {
          textParts.push(joined);
          if (shape.isTitle && !title) title = joined;
          else if (!snippet) snippet = joined;
        }
      }
    }

    const displayTitle = title || snippet || `Slide ${slideIndex + 1}`;
    const displaySnippet = title && snippet ? snippet : '';
    const notesText = notesLines.join('\n');
    const summary = {
      title: displayTitle,
      snippet: displaySnippet,
      bgColor: background?.color || '#ffffff',
      hasNotes: Boolean(notesLines.length),
      hasTable,
      hasImage,
      searchText: textParts.join('\n'),
      notesText
    };
    this.slideSummaries[slideIndex] = summary;
    this.refreshSidebarItem(slideIndex);
    return summary;
  }

  async ensureSlideIndexed(slideIndex, generation) {
    if (this.slideSummaries[slideIndex]?.searchText !== null) return this.slideSummaries[slideIndex];
    const data = await this.hydrateSlideData(slideIndex);
    if (generation !== this.indexGeneration && generation !== this.findGeneration) return null;
    return this.slideSummaries[slideIndex] || (data ? this.slideSummaries[slideIndex] : null);
  }

  async indexSlidesInBackground() {
    const generation = ++this.indexGeneration;
    for (let i = 0; i < this.slides.length; i++) {
      if (this.destroyed || generation !== this.indexGeneration) return;
      if (this.slideSummaries[i]?.searchText === null) {
        await this.ensureSlideIndexed(i, generation).catch(() => {});
      }
      if ((i + 1) % 15 === 0) {
        await new Promise(resolve => setTimeout(resolve, 0));
      }
    }
  }

  async showSlide(index) {
    if (!this.slides.length || this.destroyed) return;
    this.index = Math.max(0, Math.min(this.slides.length - 1, index));
    const generation = ++this.slideGeneration;
    this.releaseImages();
    this.updateIndicator();
    this.updateSidebarSelection();

    const slideData = await this.hydrateSlideData(this.index, generation);
    if (!slideData || generation !== this.slideGeneration || this.destroyed || this.suspended) return;

    const rendered = this.viewMode === 'layout'
      ? await this.buildLayoutSlide(slideData, generation, this.imageUrls)
      : await this.buildReadingSlide(slideData, generation, this.imageUrls);

    if (!rendered || generation !== this.slideGeneration || this.destroyed || this.suspended) return;

    this.stageWrapEl.replaceChildren(rendered);
    if (this.viewMode === 'layout') this.applyLayoutScale();
    else this.updateZoomDisplay();

    this.applyMatchHighlights();
  }

  async loadImageUrl(imagePath, generation, urlBucket) {
    const entry = this.zip?.file(imagePath);
    if (!entry) return { skipped: null, url: null };
    const declared = entry._data?.uncompressedSize ?? 0;
    if (declared > MAX_IMAGE_BYTES) {
      return { skipped: `Image skipped: it expands to ${formatFileSize(declared)}, past the 32 MB limit.`, url: null };
    }
    const blob = await entry.async('blob');
    if (generation !== null && (generation !== this.slideGeneration || this.destroyed)) return { skipped: null, url: null };
    const url = URL.createObjectURL(blob);
    urlBucket.push(url);
    return { skipped: null, url };
  }

  appendParagraphElement(parent, para, isLayoutMode) {
    const p = document.createElement('p');
    p.className = 'pptx-p';
    p.style.textAlign = para.align || 'left';
    if (para.marL > 0) p.style.paddingLeft = `${Math.round(para.marL)}px`;
    if (para.marker) {
      if (para.indent < 0) p.style.textIndent = `${Math.round(para.indent)}px`;
      const bullet = document.createElement('span');
      bullet.className = 'pptx-bullet';
      bullet.textContent = `${para.marker} `;
      p.appendChild(bullet);
    }

    if (!para.runs.length) {
      p.appendChild(document.createTextNode('\u00a0'));
      parent.appendChild(p);
      return;
    }

    for (const run of para.runs) {
      if (run.kind === 'br') {
        p.appendChild(document.createElement('br'));
        continue;
      }
      let node = document.createTextNode(run.text);
      const { style, href } = run;
      if (style.bold) {
        const el = document.createElement('strong');
        el.appendChild(node);
        node = el;
      }
      if (style.italic) {
        const el = document.createElement('em');
        el.appendChild(node);
        node = el;
      }
      if (style.underline) {
        const el = document.createElement('u');
        el.appendChild(node);
        node = el;
      }
      if (style.strike) {
        const el = document.createElement('s');
        el.appendChild(node);
        node = el;
      }
      if (style.baseline > 0) {
        const el = document.createElement('sup');
        el.appendChild(node);
        node = el;
      } else if (style.baseline < 0) {
        const el = document.createElement('sub');
        el.appendChild(node);
        node = el;
      }

      const span = document.createElement(href ? 'a' : 'span');
      if (href) {
        span.className = 'pptx-link';
        span.setAttribute('href', href);
        span.setAttribute('target', '_blank');
        span.setAttribute('rel', 'noopener noreferrer');
      }
      if (isLayoutMode) {
        if (style.fontSizePx) span.style.fontSize = `${style.fontSizePx.toFixed(1)}px`;
        if (style.fontFamily) span.style.fontFamily = style.fontFamily;
        if (style.color) span.style.color = style.color;
      }
      span.appendChild(node);
      p.appendChild(span);
    }
    parent.appendChild(p);
  }

  buildTableElement(tableData, isLayoutMode) {
    const table = document.createElement('table');
    table.className = 'pptx-table';
    if (tableData.colPercents.length) {
      const colgroup = document.createElement('colgroup');
      for (const pct of tableData.colPercents) {
        const col = document.createElement('col');
        col.style.width = `${pct.toFixed(2)}%`;
        colgroup.appendChild(col);
      }
      table.appendChild(colgroup);
    }
    for (let r = 0; r < tableData.rows.length; r++) {
      const row = tableData.rows[r];
      const tr = document.createElement('tr');
      if (tableData.bandRow && r % 2 === 1 && !row.cells[0]?.isHeader) {
        tr.className = 'pptx-table-banded';
      }
      for (const cell of row.cells) {
        const td = document.createElement(cell.isHeader ? 'th' : 'td');
        if (cell.colSpan > 1) td.colSpan = cell.colSpan;
        if (cell.rowSpan > 1) td.rowSpan = cell.rowSpan;
        if (isLayoutMode) {
          if (cell.fill?.kind === 'solid') td.style.backgroundColor = cell.fill.color;
          else if (cell.fill?.kind === 'gradient') td.style.background = cell.fill.css;
          if (cell.anchor === 'ctr') td.style.verticalAlign = 'middle';
          else if (cell.anchor === 'b') td.style.verticalAlign = 'bottom';
        }
        if (cell.paragraphs.length) {
          for (const para of cell.paragraphs) {
            this.appendParagraphElement(td, para, isLayoutMode);
          }
        }
        tr.appendChild(td);
      }
      table.appendChild(tr);
    }
    return table;
  }

  buildChartElement(summary) {
    const box = document.createElement('div');
    box.className = 'pptx-graphic-fallback';
    const title = document.createElement('div');
    title.className = 'pptx-graphic-title';
    title.textContent = summary?.title || 'Chart';
    box.appendChild(title);
    if (summary?.rows?.length) {
      const table = document.createElement('table');
      table.className = 'pptx-table';
      const headTr = document.createElement('tr');
      for (const h of summary.headers) {
        const th = document.createElement('th');
        th.textContent = h;
        headTr.appendChild(th);
      }
      table.appendChild(headTr);
      for (const row of summary.rows.slice(0, 25)) {
        const tr = document.createElement('tr');
        for (const val of row) {
          const td = document.createElement('td');
          td.textContent = val;
          tr.appendChild(td);
        }
        table.appendChild(tr);
      }
      box.appendChild(table);
    }
    return box;
  }

  buildDiagramElement(lines) {
    const box = document.createElement('div');
    box.className = 'pptx-graphic-fallback';
    const title = document.createElement('div');
    title.className = 'pptx-graphic-title';
    title.textContent = 'Diagram';
    box.appendChild(title);
    for (const line of lines) {
      const p = document.createElement('p');
      p.className = 'pptx-p';
      p.textContent = line;
      box.appendChild(p);
    }
    return box;
  }

  buildNotesElement(notesLines) {
    if (!notesLines.length) return null;
    const details = document.createElement('details');
    details.className = 'pptx-notes';
    details.open = this.notesOpen;
    details.addEventListener('toggle', () => {
      this.notesOpen = details.open;
    });
    const summary = document.createElement('summary');
    summary.textContent = 'Speaker notes';
    const body = document.createElement('pre');
    body.textContent = notesLines.join('\n');
    details.append(summary, body);
    return details;
  }

  applyShapeGeometryAndFill(el, shape) {
    const svgDef = getShapeSvgDef(shape.prst);
    const fillColor = shape.fill?.kind === 'solid' ? shape.fill.color : null;
    const strokeColor = shape.stroke?.widthPx > 0 ? shape.stroke.color : null;

    if (svgDef) {
      const svg = document.createElementNS(SVG_NS, 'svg');
      svg.setAttribute('class', 'pptx-shape-svg');
      svg.setAttribute('viewBox', svgDef.viewBox);
      svg.setAttribute('preserveAspectRatio', 'none');
      svg.setAttribute('aria-hidden', 'true');
      for (const spec of svgDef.elements) {
        const node = document.createElementNS(SVG_NS, spec.tag);
        for (const [k, v] of Object.entries(spec.attrs)) node.setAttribute(k, v);
        node.setAttribute('fill', svgDef.isLine ? 'none' : (fillColor || 'none'));
        if (strokeColor) {
          node.setAttribute('stroke', strokeColor);
          node.setAttribute('stroke-width', String(Math.max(1, shape.stroke.widthPx)));
          node.setAttribute('vector-effect', 'non-scaling-stroke');
          if (shape.stroke.dashStyle === 'dashed') node.setAttribute('stroke-dasharray', '6 4');
          else if (shape.stroke.dashStyle === 'dotted') node.setAttribute('stroke-dasharray', '2 3');
        } else {
          node.setAttribute('stroke', 'none');
        }
        svg.appendChild(node);
      }
      el.appendChild(svg);
      return;
    }

    if (fillColor) el.style.backgroundColor = fillColor;
    else if (shape.fill?.kind === 'gradient') el.style.background = shape.fill.css;

    if (shape.stroke && shape.stroke.widthPx > 0 && shape.stroke.dashStyle !== 'none') {
      el.style.border = `${shape.stroke.widthPx.toFixed(1)}px ${shape.stroke.dashStyle} ${shape.stroke.color}`;
    }

    if (shape.prst === 'ellipse') {
      el.style.borderRadius = '50%';
    } else if (shape.prst === 'roundRect' && shape.box) {
      const minDim = Math.min(shape.box.w, shape.box.h);
      el.style.borderRadius = `${Math.round(minDim * shape.radiusRatio)}px`;
    }
  }

  async renderPositionedShape(shape, generation, urlBucket, isBg = false) {
    const box = shape.box;
    const el = document.createElement('div');
    el.className = 'pptx-shape';
    if (isBg) el.classList.add('pptx-bg-shape');
    el.style.left = `${box.x.toFixed(1)}px`;
    el.style.top = `${box.y.toFixed(1)}px`;
    el.style.width = `${Math.max(2, box.w).toFixed(1)}px`;
    el.style.height = `${Math.max(2, box.h).toFixed(1)}px`;

    const transforms = [];
    if (box.rot) transforms.push(`rotate(${box.rot.toFixed(2)}deg)`);
    if (box.flipH) transforms.push('scaleX(-1)');
    if (box.flipV) transforms.push('scaleY(-1)');
    if (transforms.length) el.style.transform = transforms.join(' ');

    if (shape.kind === 'shape') {
      if (shape.isTitle) el.classList.add('pptx-title');
      else el.classList.add('pptx-body');
      this.applyShapeGeometryAndFill(el, shape);
      if (shape.fill?.kind === 'image') {
        const { url } = await this.loadImageUrl(shape.fill.imagePath, generation, urlBucket);
        if (url) {
          el.style.backgroundImage = `url("${url}")`;
          el.style.backgroundSize = 'cover';
          el.style.backgroundPosition = 'center';
        }
      }
      const hasText = shape.textBody.paragraphs.some(p => p.text.trim());
      if (hasText) {
        const textWrap = document.createElement('div');
        textWrap.className = 'pptx-shape-text';
        const { insets, anchor } = shape.textBody;
        textWrap.style.padding = `${insets.t.toFixed(1)}px ${insets.r.toFixed(1)}px ${insets.b.toFixed(1)}px ${insets.l.toFixed(1)}px`;
        if (anchor === 'ctr') textWrap.style.justifyContent = 'center';
        else if (anchor === 'b') textWrap.style.justifyContent = 'flex-end';
        for (const para of shape.textBody.paragraphs) {
          if (para.text.trim() || shape.textBody.paragraphs.length === 1) {
            this.appendParagraphElement(textWrap, para, true);
          }
        }
        el.appendChild(textWrap);
      }
      return el;
    }

    if (shape.kind === 'image') {
      el.classList.add('pptx-pic-shape');
      if (shape.stroke && shape.stroke.widthPx > 0 && shape.stroke.dashStyle !== 'none') {
        el.style.border = `${shape.stroke.widthPx.toFixed(1)}px ${shape.stroke.dashStyle} ${shape.stroke.color}`;
      }
      const { skipped, url } = await this.loadImageUrl(shape.imagePath, generation, urlBucket);
      if (generation !== null && (generation !== this.slideGeneration || this.destroyed)) return null;
      if (skipped) {
        const msg = document.createElement('p');
        msg.className = 'pptx-skipped';
        msg.textContent = skipped;
        el.appendChild(msg);
        return el;
      }
      if (!url) return null;
      const img = document.createElement('img');
      img.className = 'pptx-image';
      img.src = url;
      img.alt = shape.alt;
      el.appendChild(img);
      return el;
    }

    if (shape.kind === 'table') {
      el.classList.add('pptx-table-shape');
      el.appendChild(this.buildTableElement(shape.table, true));
      return el;
    }

    if (shape.kind === 'chart') {
      el.classList.add('pptx-graphic-shape');
      el.appendChild(this.buildChartElement(shape.summary));
      return el;
    }

    if (shape.kind === 'diagram' && shape.lines?.length) {
      el.classList.add('pptx-graphic-shape');
      el.appendChild(this.buildDiagramElement(shape.lines));
      return el;
    }

    return null;
  }

  async buildFlowShape(shape, generation, urlBucket, isReadingMode = false) {
    if (shape.kind === 'shape') {
      const paragraphs = shape.textBody.paragraphs.filter(p => p.text.trim());
      if (!paragraphs.length) return null;
      const block = document.createElement(shape.isTitle ? 'h2' : 'div');
      block.className = shape.isTitle ? 'pptx-title' : 'pptx-body';
      for (const para of paragraphs) {
        this.appendParagraphElement(block, para, false);
      }
      return block;
    }
    if (shape.kind === 'table') {
      return this.buildTableElement(shape.table, !isReadingMode);
    }
    if (shape.kind === 'image') {
      const { skipped, url } = await this.loadImageUrl(shape.imagePath, generation, urlBucket);
      if (generation !== null && (generation !== this.slideGeneration || this.destroyed)) return null;
      if (skipped) {
        const msg = document.createElement('p');
        msg.className = 'pptx-skipped';
        msg.textContent = skipped;
        return msg;
      }
      if (!url) return null;
      const img = document.createElement('img');
      img.className = 'pptx-image';
      img.src = url;
      img.alt = shape.alt;
      return img;
    }
    if (shape.kind === 'chart') return this.buildChartElement(shape.summary);
    if (shape.kind === 'diagram' && shape.lines?.length) return this.buildDiagramElement(shape.lines);
    return null;
  }

  async buildLayoutSlide(slideData, generation, urlBucket, printWidthPx = null) {
    const positioned = slideData.shapes.filter(s => s.box && (s.box.w > 0 || s.box.h > 0));
    const unpositioned = slideData.shapes.filter(s => !s.box || (s.box.w <= 0 && s.box.h <= 0));

    if (!positioned.length) {
      return this.buildFlowSlide(slideData, generation, urlBucket, false);
    }

    const fragment = document.createDocumentFragment();
    const scaler = document.createElement('div');
    scaler.className = 'pptx-stage-scaler';

    const card = document.createElement('div');
    card.className = 'pptx-slide pptx-layout-slide';
    card.style.width = `${this.slideWidthPx}px`;
    card.style.height = `${this.slideHeightPx}px`;
    card.setAttribute('aria-label', `Slide ${slideData.slideIndex + 1}`);

    const bg = slideData.background;
    if (bg?.kind === 'solid') card.style.backgroundColor = bg.color;
    else if (bg?.kind === 'gradient') card.style.background = bg.css;
    else if (bg?.kind === 'image') {
      const { url } = await this.loadImageUrl(bg.imagePath, generation, urlBucket);
      if (url) {
        card.style.backgroundImage = `url("${url}")`;
        card.style.backgroundSize = 'cover';
        card.style.backgroundPosition = 'center';
      }
    }

    for (const bgShape of slideData.bgShapes) {
      if (!bgShape.box) continue;
      const el = await this.renderPositionedShape(bgShape, generation, urlBucket, true);
      if (generation !== null && (generation !== this.slideGeneration || this.destroyed)) return null;
      if (el) card.appendChild(el);
    }

    for (const shape of positioned) {
      const el = await this.renderPositionedShape(shape, generation, urlBucket, false);
      if (generation !== null && (generation !== this.slideGeneration || this.destroyed)) return null;
      if (el) card.appendChild(el);
    }

    scaler.appendChild(card);
    if (printWidthPx) {
      const scale = printWidthPx / this.slideWidthPx;
      scaler.style.width = `${Math.round(this.slideWidthPx * scale)}px`;
      scaler.style.height = `${Math.round(this.slideHeightPx * scale)}px`;
      card.style.transform = `scale(${scale})`;
      card.style.transformOrigin = 'top left';
    }
    fragment.appendChild(scaler);

    if (unpositioned.length) {
      const extra = document.createElement('div');
      extra.className = 'pptx-unpositioned-flow';
      for (const shape of unpositioned) {
        const el = await this.buildFlowShape(shape, generation, urlBucket, false);
        if (el) extra.appendChild(el);
      }
      if (extra.childElementCount) fragment.appendChild(extra);
    }

    const notesEl = this.buildNotesElement(slideData.notesLines);
    if (notesEl) fragment.appendChild(notesEl);
    return fragment;
  }

  async buildFlowSlide(slideData, generation, urlBucket, isReadingMode = true) {
    const card = document.createElement('div');
    card.className = `pptx-slide ${isReadingMode ? 'pptx-reading-slide' : 'pptx-flow-slide'}`;
    if (!isReadingMode) card.style.aspectRatio = String(this.ratio);
    else if (this.zoomMode === 'manual') card.style.fontSize = `${Math.round(this.zoom * 100)}%`;
    card.setAttribute('aria-label', `Slide ${slideData.slideIndex + 1}`);

    const notice = document.createElement('p');
    notice.className = 'legacy-doc-notice';
    notice.textContent = isReadingMode
      ? `Slide ${slideData.slideIndex + 1} · Reading view`
      : 'PowerPoint · Text and image view. This slide has no positioned layout coordinates.';
    card.appendChild(notice);

    for (const shape of slideData.shapes) {
      const el = await this.buildFlowShape(shape, generation, urlBucket, isReadingMode);
      if (generation !== null && (generation !== this.slideGeneration || this.destroyed)) return null;
      if (el) card.appendChild(el);
    }

    const notesEl = this.buildNotesElement(slideData.notesLines);
    if (notesEl) card.appendChild(notesEl);
    return card;
  }

  async buildReadingSlide(slideData, generation, urlBucket) {
    return this.buildFlowSlide(slideData, generation, urlBucket, true);
  }

  computeFitScale() {
    if (!this.viewportEl) return 1;
    const availW = Math.max(240, this.viewportEl.clientWidth - 48);
    const availH = Math.max(180, this.viewportEl.clientHeight - 48);
    const scale = Math.min(availW / this.slideWidthPx, availH / this.slideHeightPx);
    return Math.max(0.25, Math.min(2, scale));
  }

  applyLayoutScale() {
    const scaler = this.stageWrapEl?.querySelector('.pptx-stage-scaler');
    const card = scaler?.querySelector('.pptx-layout-slide');
    if (!scaler || !card) {
      this.updateZoomDisplay();
      return;
    }
    this.fitScale = this.computeFitScale();
    const scale = this.zoomMode === 'fit' ? this.fitScale : this.zoom;
    scaler.style.width = `${Math.round(this.slideWidthPx * scale)}px`;
    scaler.style.height = `${Math.round(this.slideHeightPx * scale)}px`;
    card.style.transform = `scale(${scale})`;
    card.style.transformOrigin = 'top left';
    this.updateZoomDisplay(scale);
  }

  releaseImages() {
    for (const url of this.imageUrls) URL.revokeObjectURL(url);
    this.imageUrls = [];
  }

  renderSidebar() {
    if (!this.thumbListEl) return;
    const frag = document.createDocumentFragment();
    for (let i = 0; i < this.slides.length; i++) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pptx-thumb-item';
      btn.dataset.slideIndex = String(i);
      btn.innerHTML = '<span class="pptx-thumb-num"></span><span class="pptx-thumb-info"><span class="pptx-thumb-title"></span><span class="pptx-thumb-meta"></span></span>';
      btn.onclick = () => this.goTo(i);
      frag.appendChild(btn);
    }
    this.thumbListEl.replaceChildren(frag);
    for (let i = 0; i < this.slides.length; i++) this.refreshSidebarItem(i);
    this.updateSidebarSelection();
  }

  refreshSidebarItem(slideIndex) {
    const btn = this.thumbListEl?.querySelector(`.pptx-thumb-item[data-slide-index="${slideIndex}"]`);
    if (!btn) return;
    const summary = this.slideSummaries[slideIndex];
    btn.querySelector('.pptx-thumb-num').textContent = String(slideIndex + 1);
    btn.querySelector('.pptx-thumb-title').textContent = summary.title;
    const meta = [];
    if (summary.hasTable) meta.push('Table');
    if (summary.hasImage) meta.push('Image');
    if (summary.hasNotes) meta.push('Notes');
    btn.querySelector('.pptx-thumb-meta').textContent = meta.join(' · ');
    if (summary.bgColor && summary.bgColor !== 'transparent') {
      btn.style.setProperty('--thumb-bg', summary.bgColor);
    }
    const hasMatch = this.findMatches.some(m => m.slideIndex === slideIndex);
    btn.classList.toggle('has-match', hasMatch);
  }

  updateSidebarSelection() {
    if (!this.thumbListEl) return;
    const prev = this.thumbListEl.querySelector('.pptx-thumb-item.active');
    if (prev) {
      prev.classList.remove('active');
      prev.removeAttribute('aria-current');
    }
    const current = this.thumbListEl.querySelector(`.pptx-thumb-item[data-slide-index="${this.index}"]`);
    if (current) {
      current.classList.add('active');
      current.setAttribute('aria-current', 'true');
      current.scrollIntoView({ block: 'nearest' });
    }
  }

  toggleSidebar() {
    this.sidebarOpen = !this.sidebarOpen;
    this.workspaceEl?.classList.toggle('sidebar-collapsed', !this.sidebarOpen);
    const btn = this.toolbarContainer.querySelector('#pptx-toggle-sidebar');
    if (btn) btn.setAttribute('aria-pressed', String(this.sidebarOpen));
    if (this.viewMode === 'layout' && this.zoomMode === 'fit') {
      requestAnimationFrame(() => this.applyLayoutScale());
    }
  }

  setViewMode(mode) {
    if (this.viewMode === mode) return;
    this.viewMode = mode;
    this.toolbarContainer.querySelector('#pptx-mode-layout')?.classList.toggle('active', mode === 'layout');
    this.toolbarContainer.querySelector('#pptx-mode-reading')?.classList.toggle('active', mode === 'reading');
    this.showSlide(this.index).catch(error => this.showError(error.message));
  }

  setManualZoom(nextZoom) {
    this.zoomMode = 'manual';
    this.zoom = Math.max(0.4, Math.min(2.5, Number(nextZoom.toFixed(2))));
    if (this.viewMode === 'layout') {
      this.applyLayoutScale();
    } else {
      const card = this.stageWrapEl?.querySelector('.pptx-reading-slide');
      if (card) card.style.fontSize = `${Math.round(this.zoom * 100)}%`;
      this.updateZoomDisplay(this.zoom);
    }
  }

  resetZoomFit() {
    this.zoomMode = 'fit';
    this.zoom = 1;
    if (this.viewMode === 'layout') {
      this.applyLayoutScale();
    } else {
      const card = this.stageWrapEl?.querySelector('.pptx-reading-slide');
      if (card) card.style.fontSize = '';
      this.updateZoomDisplay(1);
    }
  }

  updateZoomDisplay(scale = null) {
    const display = this.toolbarContainer.querySelector('.zoom-display');
    if (!display) return;
    const effective = scale ?? (this.viewMode === 'layout' && this.zoomMode === 'fit' ? this.fitScale : this.zoom);
    display.textContent = `${Math.round(effective * 100)}%`;
    const fitBtn = this.toolbarContainer.querySelector('#pptx-zoom-fit');
    if (fitBtn) fitBtn.classList.toggle('active', this.zoomMode === 'fit');
  }

  async runFind(rawQuery) {
    this.findQuery = rawQuery;
    const query = rawQuery.trim().toLowerCase();
    const generation = ++this.findGeneration;
    this.findMatches = [];
    this.matchIndex = -1;

    if (!query) {
      for (let i = 0; i < this.slides.length; i++) this.refreshSidebarItem(i);
      this.updateFindCount();
      this.applyMatchHighlights();
      return;
    }

    for (let i = 0; i < this.slides.length; i++) {
      if (this.destroyed || generation !== this.findGeneration) return;
      const summary = await this.ensureSlideIndexed(i, generation).catch(() => null);
      if (!summary || generation !== this.findGeneration || this.destroyed) return;

      const bodyLower = (summary.searchText || '').toLowerCase();
      let pos = 0;
      let occInSlide = 0;
      while ((pos = bodyLower.indexOf(query, pos)) !== -1) {
        this.findMatches.push({ slideIndex: i, inNotes: false, occInSlide });
        occInSlide++;
        pos += query.length;
      }

      const notesLower = (summary.notesText || '').toLowerCase();
      pos = 0;
      while ((pos = notesLower.indexOf(query, pos)) !== -1) {
        this.findMatches.push({ slideIndex: i, inNotes: true, occInSlide });
        occInSlide++;
        pos += query.length;
      }
    }

    for (let i = 0; i < this.slides.length; i++) this.refreshSidebarItem(i);

    if (this.findMatches.length) {
      const firstAfter = this.findMatches.findIndex(m => m.slideIndex >= this.index);
      this.matchIndex = firstAfter >= 0 ? firstAfter : 0;
      await this.jumpToMatch(this.matchIndex);
    } else {
      this.updateFindCount();
      this.applyMatchHighlights();
    }
  }

  async stepMatch(delta) {
    if (!this.findMatches.length) return;
    this.matchIndex = (this.matchIndex + delta + this.findMatches.length) % this.findMatches.length;
    await this.jumpToMatch(this.matchIndex);
  }

  async jumpToMatch(matchIdx) {
    const match = this.findMatches[matchIdx];
    if (!match) return;
    this.updateFindCount();
    if (match.slideIndex !== this.index) {
      await this.showSlide(match.slideIndex);
    } else {
      this.applyMatchHighlights();
    }
  }

  updateFindCount() {
    const counter = this.toolbarContainer.querySelector('.pptx-find-count');
    if (!counter) return;
    const total = this.findMatches.length;
    counter.textContent = !this.findQuery.trim()
      ? ''
      : total
        ? `${this.matchIndex + 1} / ${total}`
        : 'No matches';
  }

  clearMatchHighlights() {
    if (!this.stageWrapEl) return;
    for (const mark of [...this.stageWrapEl.querySelectorAll('mark.pptx-match')]) {
      const parent = mark.parentNode;
      if (!parent) continue;
      parent.replaceChild(document.createTextNode(mark.textContent), mark);
      parent.normalize();
    }
  }

  applyMatchHighlights() {
    if (!this.stageWrapEl) return;
    this.clearMatchHighlights();
    const query = this.findQuery.trim().toLowerCase();
    if (!query) return;

    const nodes = [];
    const walker = document.createTreeWalker(this.stageWrapEl, NodeFilter.SHOW_TEXT);
    let currentNode;
    while ((currentNode = walker.nextNode())) {
      const parentEl = currentNode.parentElement;
      if (!parentEl || parentEl.closest('.legacy-doc-notice, summary')) continue;
      if (currentNode.nodeValue && currentNode.nodeValue.toLowerCase().includes(query)) {
        nodes.push(currentNode);
      }
    }

    const activeMatch = this.findMatches[this.matchIndex];
    const marks = [];
    for (const textNode of nodes) {
      const text = textNode.nodeValue;
      const lower = text.toLowerCase();
      const frag = document.createDocumentFragment();
      let cursor = 0;
      let idx;
      while ((idx = lower.indexOf(query, cursor)) !== -1) {
        if (idx > cursor) frag.appendChild(document.createTextNode(text.slice(cursor, idx)));
        const mark = document.createElement('mark');
        mark.className = 'pptx-match';
        mark.textContent = text.slice(idx, idx + query.length);
        frag.appendChild(mark);
        marks.push(mark);
        cursor = idx + query.length;
      }
      if (cursor < text.length) frag.appendChild(document.createTextNode(text.slice(cursor)));
      textNode.parentNode.replaceChild(frag, textNode);
    }

    if (activeMatch && activeMatch.slideIndex === this.index) {
      const targetMark = marks[activeMatch.occInSlide] || marks[0];
      if (targetMark) {
        targetMark.classList.add('current-match');
        const notesDetails = targetMark.closest('details.pptx-notes');
        if (notesDetails && !notesDetails.open) notesDetails.open = true;
        targetMark.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      }
    }
  }

  renderToolbar() {
    this.toolbarContainer.innerHTML = '';
    const toolbar = document.createElement('div');
    toolbar.className = 'pptx-toolbar';

    const sidebarBtn = document.createElement('button');
    sidebarBtn.type = 'button';
    sidebarBtn.className = 'btn-icon';
    sidebarBtn.id = 'pptx-toggle-sidebar';
    sidebarBtn.title = 'Toggle slide list';
    sidebarBtn.setAttribute('aria-label', 'Toggle slide list');
    sidebarBtn.setAttribute('aria-pressed', String(this.sidebarOpen));
    sidebarBtn.innerHTML = icons.sidebar;
    sidebarBtn.onclick = () => this.toggleSidebar();
    toolbar.appendChild(sidebarBtn);

    const nav = document.createElement('div');
    nav.className = 'toolbar-nav-group';
    nav.innerHTML = `
      <button type="button" class="btn-icon" id="pptx-prev" title="Previous slide" aria-label="Previous slide">${icons.chevronLeft}</button>
      <div class="pdf-page-indicator">
        <input type="number" aria-label="Slide number" id="pptx-slide-input" value="1" min="1" max="${this.slides.length}" />
        <span>/ ${this.slides.length}</span>
      </div>
      <button type="button" class="btn-icon" id="pptx-next" title="Next slide" aria-label="Next slide">${icons.chevronRight}</button>
    `;
    nav.querySelector('#pptx-prev').onclick = () => this.goTo(this.index - 1);
    nav.querySelector('#pptx-next').onclick = () => this.goTo(this.index + 1);
    const input = nav.querySelector('#pptx-slide-input');
    input.onchange = event => {
      const value = parseInt(event.target.value, 10);
      if (value >= 1 && value <= this.slides.length) this.goTo(value - 1);
      else input.value = this.index + 1;
    };
    toolbar.appendChild(nav);

    const modeGroup = document.createElement('div');
    modeGroup.className = 'toolbar-button-group';
    modeGroup.innerHTML = `
      <button type="button" class="btn-group-item ${this.viewMode === 'layout' ? 'active' : ''}" id="pptx-mode-layout">Slide</button>
      <button type="button" class="btn-group-item ${this.viewMode === 'reading' ? 'active' : ''}" id="pptx-mode-reading">Reading</button>
    `;
    modeGroup.querySelector('#pptx-mode-layout').onclick = () => this.setViewMode('layout');
    modeGroup.querySelector('#pptx-mode-reading').onclick = () => this.setViewMode('reading');
    toolbar.appendChild(modeGroup);

    const findWrap = document.createElement('div');
    findWrap.className = 'toolbar-search';
    findWrap.innerHTML = `<span class="search-icon">${icons.search}</span>`;
    const findInput = document.createElement('input');
    findInput.type = 'text';
    findInput.placeholder = 'Find in slides…';
    findInput.setAttribute('aria-label', 'Find in presentation');
    findInput.value = this.findQuery;
    findInput.oninput = () => {
      clearTimeout(this.findTimer);
      this.findTimer = setTimeout(() => this.runFind(findInput.value), 250);
    };
    findInput.onkeydown = event => {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      this.stepMatch(event.shiftKey ? -1 : 1);
    };
    findWrap.appendChild(findInput);
    toolbar.appendChild(findWrap);

    const findNav = document.createElement('div');
    findNav.className = 'toolbar-find-group';
    findNav.innerHTML = `
      <button type="button" class="btn-icon" id="pptx-match-prev" title="Previous match" aria-label="Previous match">${icons.chevronLeft}</button>
      <button type="button" class="btn-icon" id="pptx-match-next" title="Next match" aria-label="Next match">${icons.chevronRight}</button>
    `;
    findNav.querySelector('#pptx-match-prev').onclick = () => this.stepMatch(-1);
    findNav.querySelector('#pptx-match-next').onclick = () => this.stepMatch(1);
    toolbar.appendChild(findNav);

    const findCount = document.createElement('span');
    findCount.className = 'pptx-find-count toolbar-badge';
    toolbar.appendChild(findCount);

    const zoomGroup = document.createElement('div');
    zoomGroup.className = 'toolbar-zoom-group';
    zoomGroup.innerHTML = `
      <button type="button" class="btn-icon" id="pptx-zoom-out" title="Zoom out" aria-label="Zoom out">${icons.zoomOut}</button>
      <span class="zoom-display">100%</span>
      <button type="button" class="btn-icon" id="pptx-zoom-in" title="Zoom in" aria-label="Zoom in">${icons.zoomIn}</button>
      <button type="button" class="btn-text" id="pptx-zoom-fit" title="Fit slide to view">Fit</button>
    `;
    zoomGroup.querySelector('#pptx-zoom-out').onclick = () => {
      const base = this.viewMode === 'layout' && this.zoomMode === 'fit' ? this.fitScale : this.zoom;
      this.setManualZoom(base - 0.15);
    };
    zoomGroup.querySelector('#pptx-zoom-in').onclick = () => {
      const base = this.viewMode === 'layout' && this.zoomMode === 'fit' ? this.fitScale : this.zoom;
      this.setManualZoom(base + 0.15);
    };
    zoomGroup.querySelector('#pptx-zoom-fit').onclick = () => this.resetZoomFit();
    toolbar.appendChild(zoomGroup);

    const printBtn = document.createElement('button');
    printBtn.type = 'button';
    printBtn.className = 'btn-icon';
    printBtn.id = 'pptx-print';
    printBtn.title = 'Print presentation';
    printBtn.setAttribute('aria-label', 'Print presentation');
    printBtn.innerHTML = icons.printer;
    printBtn.onclick = () => this.print().catch(error => alert(error.message));
    toolbar.appendChild(printBtn);

    if (this.truncated) {
      const limit = document.createElement('div');
      limit.className = 'toolbar-badge';
      limit.textContent = `Limited to the first ${MAX_SLIDES} slides`;
      toolbar.appendChild(limit);
    }

    this.toolbarContainer.appendChild(toolbar);
    this.updateIndicator();
    this.updateFindCount();
    this.updateZoomDisplay();
  }

  updateIndicator() {
    const input = this.toolbarContainer.querySelector('#pptx-slide-input');
    if (input && document.activeElement !== input) input.value = this.index + 1;
    const prev = this.toolbarContainer.querySelector('#pptx-prev');
    const next = this.toolbarContainer.querySelector('#pptx-next');
    if (prev) prev.disabled = this.index <= 0;
    if (next) next.disabled = this.index >= this.slides.length - 1;
  }

  handleKeyDown(event) {
    if (this.destroyed || this.suspended || !this.slides.length) return;
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
      const search = this.toolbarContainer.querySelector('.toolbar-search input');
      if (search) {
        event.preventDefault();
        search.focus();
        search.select();
      }
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (isEditableTarget(event.target)) return;

    if (event.key === 'ArrowRight' || event.key === 'PageDown') {
      event.preventDefault();
      this.goTo(this.index + 1);
    } else if (event.key === 'ArrowLeft' || event.key === 'PageUp') {
      event.preventDefault();
      this.goTo(this.index - 1);
    } else if (event.key === 'Home') {
      event.preventDefault();
      this.goTo(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      this.goTo(this.slides.length - 1);
    } else if (event.key === ' ' && !event.target?.closest?.('button, a, summary')) {
      event.preventDefault();
      this.goTo(this.index + (event.shiftKey ? -1 : 1));
    }
  }

  async print() {
    if (!this.slides.length || this.printing || this.destroyed) return;
    this.printing = true;
    const printArea = document.createElement('div');
    const printUrls = [];
    printArea.className = 'pptx-print-pages';
    document.body.appendChild(printArea);
    try {
      for (let i = 0; i < this.slides.length; i++) {
        const data = await this.hydrateSlideData(i);
        if (this.destroyed) return;
        const section = document.createElement('section');
        section.className = 'pptx-print-slide';
        const content = this.viewMode === 'layout'
          ? await this.buildLayoutSlide(data, null, printUrls, 960)
          : await this.buildReadingSlide(data, null, printUrls);
        if (content) section.appendChild(content);
        printArea.appendChild(section);
      }
      await Promise.all(
        [...printArea.querySelectorAll('img')].map(img => img.decode().catch(() => {}))
      );
      document.body.classList.add('printing-pptx');
      if (window.desktop) await window.desktop.print();
      else window.print();
    } finally {
      document.body.classList.remove('printing-pptx');
      printArea.remove();
      for (const url of printUrls) URL.revokeObjectURL(url);
      this.printing = false;
    }
  }

  suspend() {
    this.suspended = true;
    this.slideGeneration++;
    this.resizeObserver?.disconnect();
    this.releaseImages();
    this.stageWrapEl?.replaceChildren();
  }

  resume() {
    this.suspended = false;
    this.observeResize();
    if (this.stageWrapEl && !this.stageWrapEl.childElementCount && this.slides.length) {
      this.showSlide(this.index).catch(error => this.showError(error.message));
    }
  }

  destroy() {
    this.destroyed = true;
    this.slideGeneration++;
    this.findGeneration++;
    this.indexGeneration++;
    clearTimeout(this.findTimer);
    window.removeEventListener('keydown', this.onKeyDown);
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.releaseImages();
    this.xmlCache.clear();
    this.relsCache.clear();
    this.themeCache.clear();
    this.masterCache.clear();
    this.layoutCache.clear();
    this.slideSummaries = [];
    this.zip = null;
    this.slides = [];
    this.container.replaceChildren();
    this.toolbarContainer.replaceChildren();
  }
}
