import { escapeHtml } from '../utils/safeHtml.js';
import * as XLSX from 'xlsx';
import { icons } from '../icons.js';
import { downloadBlob } from '../utils/fileHelpers.js';

// Excel allows 1,048,576 x 16,384 cells. Materialising that as JS arrays is not
// survivable, so bound what is read and say so in the toolbar.
const MAX_SHEET_ROWS = 200_000;
const MAX_SHEET_COLUMNS = 512;

export class ExcelViewer {
  constructor(container, toolbarContainer) {
    this.container = container;
    this.toolbarContainer = toolbarContainer;
    this.workbook = null;
    this.currentSheetName = '';
    this.startRow = 0;
    this.startCol = 0;
    this.totalRows = 0;
    this.maxCols = 0;
    this.rowCache = new Map();
    this.rowOrder = null;
    this.sortCol = -1;
    this.sortDir = 0;
    this.truncated = false;
    this.currentPage = 1;
    this.pageSize = 150;
    this.searchQuery = '';
  }

  async render(arrayBuffer, filename = 'spreadsheet.xlsx') {
    this.filename = filename;
    this.container.innerHTML = `<div class="viewer-loading"><div class="spinner"></div><p>Parsing spreadsheet...</p></div>`;

    // Process parsing in microtask
    await new Promise(r => setTimeout(r, 10));

    try {
      this.workbook = XLSX.read(arrayBuffer, {
        type: 'array',
        cellFormula: false,
        cellHTML: false,
        cellStyles: false,
        cellDates: true,
        cellNF: true
      });
      if (!this.workbook.SheetNames.length) {
        throw new Error('Workbook contains no sheets.');
      }

      this.currentSheetName = this.workbook.SheetNames[0];
      this.loadCurrentSheet();
      this.renderUI();
    } catch (err) {
      this.container.innerHTML = `
        <div class="viewer-error">
          <div class="error-icon">${icons.fileSpreadsheet}</div>
          <h3>Failed to open spreadsheet</h3>
          <p>${escapeHtml(err.message || 'The file could not be parsed as a valid spreadsheet.')}</p>
        </div>
      `;
    }
  }

  loadCurrentSheet() {
    const sheet = this.workbook.Sheets[this.currentSheetName];
    this.rowCache.clear();
    this.sortCol = -1;
    this.sortDir = 0;
    if (!sheet || !sheet['!ref']) {
      this.startRow = 0;
      this.startCol = 0;
      this.totalRows = 0;
      this.maxCols = 0;
      this.truncated = false;
      this.currentPage = 1;
      this.rowOrder = null;
      return;
    }

    const range = XLSX.utils.decode_range(sheet['!ref']);
    const lastRow = Math.min(range.e.r, range.s.r + MAX_SHEET_ROWS - 1);
    const lastColumn = Math.min(range.e.c, range.s.c + MAX_SHEET_COLUMNS - 1);
    this.startRow = range.s.r;
    this.startCol = range.s.c;
    this.totalRows = Math.max(0, lastRow - range.s.r + 1);
    this.maxCols = Math.max(1, lastColumn - range.s.c + 1);
    this.truncated = lastRow < range.e.r || lastColumn < range.e.c;
    this.currentPage = 1;
    this.applySearchFilter();
  }

  formatRow(rowOffset) {
    const sheet = this.workbook?.Sheets[this.currentSheetName];
    const values = new Array(this.maxCols);
    const numeric = new Array(this.maxCols);
    const r = this.startRow + rowOffset;
    for (let c = 0; c < this.maxCols; c++) {
      const cell = sheet?.[XLSX.utils.encode_cell({ r, c: this.startCol + c })];
      // format_cell applies the workbook's own number format and date style;
      // textContent on a raw Date would print "Mon Oct 13 2026 00:00:00 GMT+...".
      values[c] = cell ? XLSX.utils.format_cell(cell) : '';
      numeric[c] = cell?.t === 'n';
    }
    return { values, numeric };
  }

  getRow(rowOffset) {
    let entry = this.rowCache.get(rowOffset);
    if (!entry) {
      entry = this.formatRow(rowOffset);
      if (this.rowCache.size >= 2000) {
        this.rowCache.delete(this.rowCache.keys().next().value);
      }
      this.rowCache.set(rowOffset, entry);
    }
    return entry;
  }

  filteredCount() {
    return this.rowOrder ? this.rowOrder.length : this.totalRows;
  }

  rowIndexAt(displayIndex) {
    return this.rowOrder ? this.rowOrder[displayIndex] : displayIndex;
  }

  applySearchFilter() {
    const query = this.searchQuery.trim().toLowerCase();
    if (!query && this.sortCol < 0) {
      this.rowOrder = null;
      return;
    }

    let indices;
    if (!query) {
      indices = Array.from({ length: this.totalRows }, (_, index) => index);
    } else {
      indices = [];
      for (let index = 0; index < this.totalRows; index++) {
        const row = this.getRow(index);
        if (row.values.some(cell => String(cell).toLowerCase().includes(query))) {
          indices.push(index);
        }
      }
    }

    if (this.sortCol >= 0 && this.sortDir !== 0) {
      const sheet = this.workbook?.Sheets[this.currentSheetName];
      const col = this.sortCol;
      const dir = this.sortDir;
      const sortKey = rowOffset => {
        const cell = sheet?.[XLSX.utils.encode_cell({ r: this.startRow + rowOffset, c: this.startCol + col })];
        if (!cell) return '';
        if (cell.t === 'n' && typeof cell.v === 'number') return cell.v;
        if (cell.v instanceof Date) return cell.v.getTime();
        return this.getRow(rowOffset).values[col] || '';
      };
      indices.sort((a, b) => {
        const va = sortKey(a);
        const vb = sortKey(b);
        if (va === '' && vb === '') return 0;
        if (va === '') return 1;
        if (vb === '') return -1;
        if (typeof va === 'number' && typeof vb === 'number') return (va - vb) * dir;
        return String(va).localeCompare(String(vb), undefined, { numeric: true, sensitivity: 'base' }) * dir;
      });
    }

    this.rowOrder = indices;
  }

  toggleSort(colIndex) {
    if (this.sortCol !== colIndex) {
      this.sortCol = colIndex;
      this.sortDir = 1;
    } else if (this.sortDir === 1) {
      this.sortDir = -1;
    } else {
      this.sortCol = -1;
      this.sortDir = 0;
    }
    this.currentPage = 1;
    this.applySearchFilter();
    this.renderGrid();
  }

  renderUI() {
    this.renderToolbar();
    this.renderGrid();
  }

  renderToolbar() {
    this.toolbarContainer.innerHTML = '';
    const toolbar = document.createElement('div');
    toolbar.className = 'excel-toolbar';

    // Sheet tabs
    const sheetTabs = document.createElement('div');
    sheetTabs.className = 'excel-sheet-tabs';
    this.workbook.SheetNames.forEach(sheetName => {
      const btn = document.createElement('button');
      btn.className = `excel-sheet-tab ${sheetName === this.currentSheetName ? 'active' : ''}`;
      btn.textContent = sheetName;
      btn.onclick = () => {
        if (this.currentSheetName !== sheetName) {
          this.currentSheetName = sheetName;
          this.loadCurrentSheet();
          this.renderUI();
        }
      };
      sheetTabs.appendChild(btn);
    });
    toolbar.appendChild(sheetTabs);

    // Search bar
    const searchWrapper = document.createElement('div');
    searchWrapper.className = 'toolbar-search';
    searchWrapper.innerHTML = `
      <span class="search-icon">${icons.search}</span>
      <input type="text" placeholder="Filter rows..." value="${escapeHtml(this.searchQuery)}" />
      ${this.searchQuery ? `<button class="search-clear-btn">${icons.close}</button>` : ''}
    `;

    const input = searchWrapper.querySelector('input');
    input.oninput = (e) => {
      this.searchQuery = e.target.value;
      clearTimeout(this.searchTimer);
      // Scanning every cell of a large sheet on each keystroke freezes the UI.
      this.searchTimer = setTimeout(() => {
        this.currentPage = 1;
        this.applySearchFilter();
        this.renderGrid();
        const badge = this.toolbarContainer.querySelector('.excel-row-count');
        if (badge) {
          const showing = this.filteredCount();
          badge.textContent = `${showing}${showing !== this.totalRows ? ` / ${this.totalRows}` : ''} rows`;
        }
      }, 150);
    };

    const clearBtn = searchWrapper.querySelector('.search-clear-btn');
    if (clearBtn) {
      clearBtn.onclick = () => {
        clearTimeout(this.searchTimer);
        this.searchQuery = '';
        this.currentPage = 1;
        this.applySearchFilter();
        this.renderUI();
      };
    }
    toolbar.appendChild(searchWrapper);

    // Stats badge
    const totalRows = this.totalRows;
    const showingRows = this.filteredCount();
    const statsBadge = document.createElement('div');
    statsBadge.className = 'toolbar-badge excel-row-count';
    statsBadge.textContent = `${showingRows}${showingRows !== totalRows ? ` / ${totalRows}` : ''} rows`;
    toolbar.appendChild(statsBadge);

    if (this.truncated) {
      const limitBadge = document.createElement('div');
      limitBadge.className = 'toolbar-badge excel-limit';
      limitBadge.textContent = `Limited to ${MAX_SHEET_ROWS.toLocaleString()} rows × ${MAX_SHEET_COLUMNS} columns`;
      limitBadge.title = 'This sheet is larger than the viewer reads. Open it in a spreadsheet application for the full range.';
      toolbar.appendChild(limitBadge);
    }

    // Action buttons
    const actions = document.createElement('div');
    actions.className = 'toolbar-actions';

    // Copy table button
    const copyBtn = document.createElement('button');
    copyBtn.className = 'btn-icon';
    copyBtn.title = 'Copy all filtered rows as TSV';
    copyBtn.innerHTML = icons.copy;
    copyBtn.onclick = () => this.copyTable();
    actions.appendChild(copyBtn);

    // Export CSV button
    const exportBtn = document.createElement('button');
    exportBtn.className = 'btn-icon';
    exportBtn.title = 'Export sheet to CSV';
    exportBtn.innerHTML = icons.download;
    exportBtn.onclick = () => this.exportCSV();
    actions.appendChild(exportBtn);

    toolbar.appendChild(actions);
    this.toolbarContainer.appendChild(toolbar);
  }

  renderGrid() {
    this.container.innerHTML = '';
    const wrapper = document.createElement('div');
    wrapper.className = 'excel-viewer-container';

    const showingCount = this.filteredCount();
    if (!showingCount) {
      wrapper.innerHTML = `
        <div class="empty-sheet-msg">
          <p>${this.searchQuery ? 'No rows match your filter.' : 'This sheet is empty.'}</p>
        </div>
      `;
      this.container.appendChild(wrapper);
      return;
    }

    const maxCols = Math.max(this.maxCols, 1);

    // Pagination slice
    const totalPages = Math.ceil(showingCount / this.pageSize);
    const startIdx = (this.currentPage - 1) * this.pageSize;
    const endIdx = Math.min(startIdx + this.pageSize, showingCount);

    // Table
    const tableWrap = document.createElement('div');
    tableWrap.className = 'excel-table-scroll';

    const table = document.createElement('table');
    table.className = 'excel-grid';

    // Header row with Column letters (A, B, C...)
    const thead = document.createElement('thead');
    const headerRow = document.createElement('tr');

    // Top-left origin cell
    const originCell = document.createElement('th');
    originCell.className = 'excel-origin-cell';
    originCell.textContent = '';
    headerRow.appendChild(originCell);

    for (let c = 0; c < maxCols; c++) {
      const th = document.createElement('th');
      th.className = 'excel-col-header sortable';
      const sorted = this.sortCol === c && this.sortDir !== 0;
      const indicator = sorted ? (this.sortDir === 1 ? ' ▲' : ' ▼') : '';
      th.textContent = `${this.getColumnLetter(c)}${indicator}`;
      th.title = 'Click to sort column';
      if (sorted) th.classList.add('sorted');
      th.onclick = () => this.toggleSort(c);
      headerRow.appendChild(th);
    }
    thead.appendChild(headerRow);
    table.appendChild(thead);

    // Table body
    const tbody = document.createElement('tbody');
    for (let displayIdx = startIdx; displayIdx < endIdx; displayIdx++) {
      const sheetRowOffset = this.rowIndexAt(displayIdx);
      const { values, numeric } = this.getRow(sheetRowOffset);
      const tr = document.createElement('tr');

      // Row number header
      const rowHeader = document.createElement('th');
      rowHeader.className = 'excel-row-header';
      rowHeader.textContent = displayIdx + 1;
      tr.appendChild(rowHeader);

      for (let c = 0; c < maxCols; c++) {
        const td = document.createElement('td');
        td.textContent = values[c] !== undefined ? values[c] : '';
        if (numeric[c]) td.classList.add('num-cell');
        tr.appendChild(td);
      }
      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
    tableWrap.appendChild(table);
    wrapper.appendChild(tableWrap);

    // Pagination footer if more than 1 page
    if (totalPages > 1) {
      const footer = document.createElement('div');
      footer.className = 'excel-pagination';
      footer.innerHTML = `
        <button class="btn-icon" ${this.currentPage <= 1 ? 'disabled' : ''} id="prev-page">${icons.chevronLeft}</button>
        <span>Page <strong>${this.currentPage}</strong> of <strong>${totalPages}</strong> (${showingCount} total rows)</span>
        <button class="btn-icon" ${this.currentPage >= totalPages ? 'disabled' : ''} id="next-page">${icons.chevronRight}</button>
      `;

      footer.querySelector('#prev-page').onclick = () => {
        if (this.currentPage > 1) {
          this.currentPage--;
          this.renderGrid();
        }
      };

      footer.querySelector('#next-page').onclick = () => {
        if (this.currentPage < totalPages) {
          this.currentPage++;
          this.renderGrid();
        }
      };

      wrapper.appendChild(footer);
    }

    this.container.appendChild(wrapper);
  }

  getColumnLetter(colIndex) {
    let letter = '';
    let temp = colIndex;
    while (temp >= 0) {
      letter = String.fromCharCode((temp % 26) + 65) + letter;
      temp = Math.floor(temp / 26) - 1;
    }
    return letter;
  }

  copyTable() {
    const count = this.filteredCount();
    if (!count) return;
    const lines = [];
    for (let i = 0; i < count; i++) {
      lines.push(this.getRow(this.rowIndexAt(i)).values.join('\t'));
    }
    navigator.clipboard.writeText(lines.join('\n')).then(() => {
      this.showToast('Table copied to clipboard!');
    });
  }

  exportCSV() {
    const sheet = this.workbook.Sheets[this.currentSheetName];
    if (!sheet) return;
    const csv = XLSX.utils.sheet_to_csv(sheet);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const cleanName = (this.filename.replace(/\.[^/.]+$/, '') || 'sheet') + `_${this.currentSheetName}.csv`;
    downloadBlob(blob, cleanName);
  }

  showToast(msg) {
    const toast = document.createElement('div');
    toast.className = 'toast-notification';
    toast.textContent = msg;
    document.body.appendChild(toast);
    setTimeout(() => toast.remove(), 2500);
  }

  suspend() {
    clearTimeout(this.searchTimer);
    this.rowCache.clear();
    this.container.replaceChildren();
  }

  resume() {
    if (!this.container.childElementCount && this.workbook) {
      this.renderGrid();
    }
  }

  destroy() {
    clearTimeout(this.searchTimer);
    this.workbook = null;
    this.rowCache.clear();
    this.rowOrder = null;
    this.totalRows = 0;
    this.maxCols = 0;
    this.container.replaceChildren();
    this.toolbarContainer.replaceChildren();
  }
}
