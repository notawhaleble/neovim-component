import { Region, GridCell, CellHighlight } from './actions';

export interface CellSampler {
    getImageData(x: number, y: number, width: number, height: number): ImageData;
}

export interface FontMetrics {
    drawWidth: number;
    drawHeight: number;
    fontPx: number;
    face: string;
    margin: number;
    lineHeight: number;
}

export interface DrawTextParams {
    line: number;
    col: number;
    chars: string[][];
    fg: string;
    bg: string;
    sp: string;
    bold: boolean;
    italic: boolean;
    underline: boolean;
    undercurl: boolean;
    strikethrough: boolean;
}

export interface DrawBlockParams {
    line: number;
    col: number;
    width: number;
    height: number;
    color: string;
}

export interface ScreenRenderer {
    readonly canvas: HTMLCanvasElement;
    getSampler(): CellSampler;
    setFontMetrics(metrics: FontMetrics): void;
    clearAll(color: string): void;
    drawBlock(params: DrawBlockParams): void;
    drawText(params: DrawTextParams): void;
    drawCells(line: number, col: number, cells: GridCell[]): void;
    scroll(region: Region, rows: number, cols: number): void;
    onResize(width: number, height: number, lines: number, cols: number): void;
}

function clamp(value: number, min: number, max: number) {
    return Math.max(min, Math.min(max, value));
}

function parseCssColor(color: string): [number, number, number, number] {
    if (!color) {
        return [0, 0, 0, 1];
    }
    if (color.toLowerCase() === 'transparent') {
        return [0, 0, 0, 0];
    }
    if (color[0] === '#') {
        const hex = color.slice(1);
        if (hex.length === 3) {
            const r = parseInt(hex[0] + hex[0], 16);
            const g = parseInt(hex[1] + hex[1], 16);
            const b = parseInt(hex[2] + hex[2], 16);
            return [r / 255, g / 255, b / 255, 1];
        }
        if (hex.length === 4) {
            const r = parseInt(hex[0] + hex[0], 16);
            const g = parseInt(hex[1] + hex[1], 16);
            const b = parseInt(hex[2] + hex[2], 16);
            const a = parseInt(hex[3] + hex[3], 16);
            return [r / 255, g / 255, b / 255, a / 255];
        }
        if (hex.length === 6) {
            const r = parseInt(hex.slice(0, 2), 16);
            const g = parseInt(hex.slice(2, 4), 16);
            const b = parseInt(hex.slice(4, 6), 16);
            return [r / 255, g / 255, b / 255, 1];
        }
        if (hex.length === 8) {
            const r = parseInt(hex.slice(0, 2), 16);
            const g = parseInt(hex.slice(2, 4), 16);
            const b = parseInt(hex.slice(4, 6), 16);
            const a = parseInt(hex.slice(6, 8), 16);
            return [r / 255, g / 255, b / 255, a / 255];
        }
    }
    const rgb = color.match(/^rgba?\(([^)]+)\)$/i);
    if (rgb) {
        const parts = rgb[1].split(',').map(part => part.trim());
        const r = clamp(parseInt(parts[0], 10), 0, 255);
        const g = clamp(parseInt(parts[1], 10), 0, 255);
        const b = clamp(parseInt(parts[2], 10), 0, 255);
        let a = 1;
        if (parts.length > 3) {
            a = clamp(parseFloat(parts[3]), 0, 1);
        }
        return [r / 255, g / 255, b / 255, a];
    }
    // Fallback to opaque black.
    return [0, 0, 0, 1];
}

export class Canvas2DRenderer implements ScreenRenderer {
    readonly ctx: CanvasRenderingContext2D;
    private backgroundColor = '#000000';
    private defaultFg = '#ffffff';
    private metrics: FontMetrics = {
        drawWidth: 1,
        drawHeight: 1,
        fontPx: 1,
        face: 'monospace',
        margin: 0,
        lineHeight: 1.0,
    };

    constructor(public readonly canvas: HTMLCanvasElement) {
        const ctx = canvas.getContext('2d', { alpha: true });
        if (!ctx) {
            throw new Error('Failed to acquire 2D canvas context');
        }
        this.ctx = ctx;
    }

    getSampler(): CellSampler {
        return {
            getImageData: (x: number, y: number, width: number, height: number) => {
                if (this.canvas.width === 0 || this.canvas.height === 0) {
                    return new ImageData(1, 1);
                }
                const sx = clamp(Math.round(x), 0, this.canvas.width - 1);
                const sy = clamp(Math.round(y), 0, this.canvas.height - 1);
                const maxWidth = Math.max(1, this.canvas.width - sx);
                const maxHeight = Math.max(1, this.canvas.height - sy);
                const w = Math.min(Math.max(1, Math.ceil(width)), maxWidth);
                const h = Math.min(Math.max(1, Math.ceil(height)), maxHeight);
                return this.ctx.getImageData(sx, sy, w, h);
            },
        };
    }

    setFontMetrics(metrics: FontMetrics) {
        this.metrics = metrics;
    }

    clearAll(color: string) {
        this.backgroundColor = color;
        this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
        const [, , , alpha] = parseCssColor(color || '');
        if (alpha > 0) {
            this.ctx.fillStyle = color;
            this.ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
        }
    }

    drawBlock({ line, col, width, height, color }: DrawBlockParams) {
        const x = col * this.metrics.drawWidth;
        const y = line * this.metrics.drawHeight;
        const w = width * this.metrics.drawWidth;
        const h = height * this.metrics.drawHeight;
        this.paintBackgroundRect(x, y, w, h, color);
    }

    drawText(params: DrawTextParams) {
        const { line, col, chars, fg, bg, sp, bold, italic, underline, undercurl, strikethrough } = params;
        this.paintBackgroundRect(
            col * this.metrics.drawWidth,
            line * this.metrics.drawHeight,
            chars.length * this.metrics.drawWidth,
            this.metrics.drawHeight,
            bg,
        );
        const res = window.devicePixelRatio || 1;
        let fontDirectives = '';
        if (bold) {
            fontDirectives += 'bold ';
        }
        if (italic) {
            fontDirectives += 'italic ';
        }
        this.ctx.font = fontDirectives + this.metrics.fontPx + 'px ' + this.metrics.face;
        this.ctx.textBaseline = 'top';
        this.ctx.fillStyle = fg;
        this.defaultFg = fg;
        const y = line * this.metrics.drawHeight + this.metrics.margin;
        this.drawChars(col * this.metrics.drawWidth, y, chars, this.metrics.drawWidth);
        if (undercurl) {
            this.ctx.strokeStyle = sp || fg;
            this.ctx.lineWidth = 1 * res;
            this.ctx.setLineDash([this.metrics.drawWidth / 3, this.metrics.drawWidth / 3]);
            this.ctx.beginPath();
            const curlY = (line + 1) * this.metrics.drawHeight - this.metrics.margin;
            this.ctx.moveTo(col * this.metrics.drawWidth, curlY);
            this.ctx.lineTo((col + chars.length) * this.metrics.drawWidth, curlY);
            this.ctx.stroke();
        } else if (underline) {
            this.ctx.strokeStyle = fg;
            this.ctx.lineWidth = 1 * res;
            this.ctx.setLineDash([]);
            this.ctx.beginPath();
            const underlineY = (line + 1) * this.metrics.drawHeight - this.metrics.margin;
            this.ctx.moveTo(col * this.metrics.drawWidth, underlineY);
            this.ctx.lineTo((col + chars.length) * this.metrics.drawWidth, underlineY);
            this.ctx.stroke();
        }
        if (strikethrough) {
            this.ctx.strokeStyle = sp || fg;
            this.ctx.lineWidth = 1 * res;
            this.ctx.setLineDash([]);
            this.ctx.beginPath();
            const strikeY = line * this.metrics.drawHeight + Math.floor(this.metrics.drawHeight / 2);
            this.ctx.moveTo(col * this.metrics.drawWidth, strikeY);
            this.ctx.lineTo((col + chars.length) * this.metrics.drawWidth, strikeY);
            this.ctx.stroke();
        }
    }

    drawCells(line: number, col: number, cells: GridCell[]) {
        const { drawWidth, drawHeight, fontPx, face, margin } = this.metrics;
        const res = window.devicePixelRatio || 1;
        let currentFontDirective = '';
        let currentFont = '';
        for (let i = 0; i < cells.length; i++) {
            const targetCol = col + i;
            const cell = cells[i];
            const highlight = cell.highlight || ({} as CellHighlight);
            const x = targetCol * drawWidth;
            const y = line * drawHeight;
            const bg = highlight.bg || this.backgroundColor;
            this.paintBackgroundRect(x, y, drawWidth, drawHeight, bg);

            const text = cell.text || ' ';
            if (text.trim() !== '') {
                const bold = highlight.bold ? 'bold ' : '';
                const italic = highlight.italic ? 'italic ' : '';
                const fontDirective = bold + italic;
                if (fontDirective !== currentFontDirective) {
                    currentFontDirective = fontDirective;
                    currentFont = fontDirective + fontPx + 'px ' + face;
                    this.ctx.font = currentFont;
                }
                const fg = highlight.fg || this.fontColorFallback();
                this.ctx.fillStyle = fg;
                this.defaultFg = fg;
                this.ctx.textBaseline = 'top';
                this.ctx.fillText(text, x, y + margin);
            }

            if (highlight.undercurl || highlight.underline) {
                this.ctx.strokeStyle = highlight.sp || highlight.fg || this.fontColorFallback();
                this.ctx.lineWidth = 1 * res;
                this.ctx.setLineDash(highlight.undercurl ? [drawWidth / 3, drawWidth / 3] : []);
                this.ctx.beginPath();
                const underlineY = (line + 1) * drawHeight - margin;
                this.ctx.moveTo(x, underlineY);
                this.ctx.lineTo(x + drawWidth, underlineY);
                this.ctx.stroke();
            }
            if (highlight.strikethrough) {
                this.ctx.strokeStyle = highlight.sp || highlight.fg || this.fontColorFallback();
                this.ctx.lineWidth = 1 * res;
                this.ctx.setLineDash([]);
                this.ctx.beginPath();
                const strikeY = y + Math.round(drawHeight / 2);
                this.ctx.moveTo(x, strikeY);
                this.ctx.lineTo(x + drawWidth, strikeY);
                this.ctx.stroke();
            }
        }
    }

    private fontColorFallback() {
        return this.defaultFg;
    }

    scroll(region: Region, rows: number, cols: number) {
        if (rows === 0 && cols === 0) {
            return;
        }
        const { top, bottom, left, right } = region;
        const totalWidth = right - left + 1;
        const totalHeight = bottom - top + 1;
        const copyWidthCells = totalWidth - Math.abs(cols);
        const copyHeightCells = totalHeight - Math.abs(rows);
        const cellWidth = this.metrics.drawWidth;
        const cellHeight = this.metrics.drawHeight;

        if (copyWidthCells > 0 && copyHeightCells > 0) {
            const srcX = (cols > 0 ? left + cols : left) * cellWidth;
            const srcY = (rows > 0 ? top + rows : top) * cellHeight;
            const destX = (cols > 0 ? left : left - cols) * cellWidth;
            const destY = (rows > 0 ? top : top - rows) * cellHeight;
            this.ctx.drawImage(
                this.canvas,
                srcX,
                srcY,
                copyWidthCells * cellWidth,
                copyHeightCells * cellHeight,
                destX,
                destY,
                copyWidthCells * cellWidth,
                copyHeightCells * cellHeight,
            );
        }

        if (rows !== 0) {
            const fillHeight = Math.min(Math.abs(rows), totalHeight);
            const fillTop = rows > 0 ? bottom - fillHeight + 1 : top;
            this.drawBlock({
                line: fillTop,
                col: left,
                height: fillHeight,
                width: totalWidth,
                color: this.backgroundColor,
            });
        }
        if (cols !== 0) {
            const fillWidth = Math.min(Math.abs(cols), totalWidth);
            const fillLeft = cols > 0 ? right - fillWidth + 1 : left;
            this.drawBlock({
                line: top,
                col: fillLeft,
                height: totalHeight,
                width: fillWidth,
                color: this.backgroundColor,
            });
        }
    }

    onResize() {
        // 2D renderer relies on canvas width/height adjustments performed by the caller.
    }

    private paintBackgroundRect(x: number, y: number, width: number, height: number, color: string) {
        const rectX = Math.floor(x);
        const rectY = Math.floor(y);
        const rectW = Math.ceil(width);
        const rectH = Math.ceil(height);
        if (rectW <= 0 || rectH <= 0) {
            return;
        }
        const effectiveColor = color ? color : this.backgroundColor;
        const [, , , alpha] = parseCssColor(effectiveColor || '');
        this.ctx.clearRect(rectX, rectY, rectW, rectH);
        if (alpha <= 0) {
            return;
        }
        this.ctx.fillStyle = effectiveColor;
        this.ctx.fillRect(rectX, rectY, rectW, rectH);
    }

    private drawChars(x: number, y: number, chars: string[][], width: number) {
        let includesHalfOnly = true;
        for (const c of chars) {
            if (!c[0]) {
                includesHalfOnly = false;
                break;
            }
        }
        if (includesHalfOnly) {
            const text = chars.map(c => c[0] || '').join('');
            this.ctx.fillText(text, x, y);
            return;
        }
        for (const char of chars) {
            if (!char[0] || char[0] === ' ') {
                x += width;
                continue;
            }
            this.ctx.fillText(char.join(''), x, y);
            x += width;
        }
    }
}

interface CellData {
    text: string;
    fg: string;
    bg: string;
    bold: boolean;
    italic: boolean;
    underline: boolean;
    undercurl: boolean;
    sp: string;
    strikethrough: boolean;
}

interface SolidProgram {
    program: WebGLProgram;
    position: number;
    color: number;
    resolution: WebGLUniformLocation;
    buffer: WebGLBuffer;
}

interface TextProgram {
    program: WebGLProgram;
    position: number;
    texCoord: number;
    color: number;
    resolution: WebGLUniformLocation;
    atlas: WebGLUniformLocation;
    buffer: WebGLBuffer;
}

interface AtlasGlyph {
    u0: number;
    v0: number;
    u1: number;
    v1: number;
    advance: number;
}

class GlyphAtlas {
    private readonly texture: WebGLTexture;
    private readonly glyphCanvas: HTMLCanvasElement;
    private readonly glyphCtx: CanvasRenderingContext2D;
    private cursorX = 0;
    private cursorY = 0;
    private rowHeight = 0;
    private readonly glyphs = new Map<string, AtlasGlyph>();

    constructor(
        private readonly gl: WebGLRenderingContext,
        private readonly metrics: FontMetrics,
        private readonly size: number = 1024,
    ) {
        const texture = gl.createTexture();
        if (!texture) {
            throw new Error('Failed to create atlas texture');
        }
        this.texture = texture;
        gl.bindTexture(gl.TEXTURE_2D, this.texture);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, this.size, this.size, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);

        this.glyphCanvas = document.createElement('canvas');
        this.glyphCanvas.width = Math.ceil(this.metrics.drawWidth);
        this.glyphCanvas.height = Math.ceil(this.metrics.drawHeight);
        const ctx = this.glyphCanvas.getContext('2d');
        if (!ctx) {
            throw new Error('Failed to create glyph canvas context');
        }
        this.glyphCtx = ctx;
    }

    bind(unit: number) {
        this.gl.activeTexture(this.gl.TEXTURE0 + unit);
        this.gl.bindTexture(this.gl.TEXTURE_2D, this.texture);
    }

    getGlyph(text: string, bold: boolean, italic: boolean): AtlasGlyph {
        const key = `${text}|b:${bold ? 1 : 0}|i:${italic ? 1 : 0}`;
        const cached = this.glyphs.get(key);
        if (cached) {
            return cached;
        }
        const ctx = this.glyphCtx;
        ctx.clearRect(0, 0, this.glyphCanvas.width, this.glyphCanvas.height);
        let fontDirectives = '';
        if (bold) {
            fontDirectives += 'bold ';
        }
        if (italic) {
            fontDirectives += 'italic ';
        }
        ctx.font = fontDirectives + this.metrics.fontPx + 'px ' + this.metrics.face;
        ctx.textBaseline = 'top';
        ctx.fillStyle = 'white';
        ctx.fillText(text, 0, this.metrics.margin);
        const advance = ctx.measureText(text).width;

        const glyphWidth = Math.ceil(this.metrics.drawWidth);
        const glyphHeight = Math.ceil(this.metrics.drawHeight);
        if (this.cursorX + glyphWidth > this.size) {
            this.cursorX = 0;
            this.cursorY += this.rowHeight;
            this.rowHeight = 0;
        }
        if (this.cursorY + glyphHeight > this.size) {
            // TODO: Support atlas resizing.
            this.cursorX = 0;
            this.cursorY = 0;
            this.rowHeight = 0;
        }
        this.gl.bindTexture(this.gl.TEXTURE_2D, this.texture);
        this.gl.texSubImage2D(
            this.gl.TEXTURE_2D,
            0,
            this.cursorX,
            this.cursorY,
            this.gl.RGBA,
            this.gl.UNSIGNED_BYTE,
            this.glyphCanvas,
        );
        const glyph: AtlasGlyph = {
            u0: this.cursorX / this.size,
            v0: this.cursorY / this.size,
            u1: (this.cursorX + glyphWidth) / this.size,
            v1: (this.cursorY + glyphHeight) / this.size,
            advance,
        };
        this.glyphs.set(key, glyph);
        this.rowHeight = Math.max(this.rowHeight, glyphHeight);
        this.cursorX += glyphWidth;
        return glyph;
    }
}

export class WebGLRenderer implements ScreenRenderer {
    private gl: WebGLRenderingContext;
    private metrics: FontMetrics = {
        drawWidth: 1,
        drawHeight: 1,
        fontPx: 1,
        face: 'monospace',
        margin: 0,
        lineHeight: 1,
    };
    private lines = 0;
    private cols = 0;
    private cells: CellData[] = [];
    private defaultBgColor = '#000000';
    private defaultBgVec: [number, number, number, number] = [0, 0, 0, 1];
    private atlas: GlyphAtlas;
    private solidProgram: SolidProgram;
    private textProgram: TextProgram;
    private needsRender = true;
    private rafToken: number = null;
    private dirtyAll = true;
    private readonly dirtyRows = new Map<number, { start: number; end: number }>();
    private pendingRender = false;
    private contextLost = false;
    private readonly contextOptions: WebGLContextAttributes;
    private readonly onContextLost = (event: Event) => {
        event.preventDefault();
        this.contextLost = true;
        this.cancelPendingFrame();
    };
    private readonly onContextRestored = () => {
        this.gl = this.acquireContext();
        this.initializeGLResources();
        this.contextLost = false;
        this.dirtyAll = true;
        this.dirtyRows.clear();
        this.requestRender();
    };

    constructor(public readonly canvas: HTMLCanvasElement) {
        this.contextOptions = {
            alpha: true,
            preserveDrawingBuffer: true,
            antialias: false,
            premultipliedAlpha: false,
        };
        this.gl = this.acquireContext();
        this.canvas.addEventListener('webglcontextlost', this.onContextLost, false);
        this.canvas.addEventListener('webglcontextrestored', this.onContextRestored, false);
        this.initializeGLResources();
    }

    private acquireContext(): WebGLRenderingContext {
        const gl =
            (this.canvas.getContext('webgl2', this.contextOptions) as WebGLRenderingContext) ||
            (this.canvas.getContext('webgl', this.contextOptions) as WebGLRenderingContext);
        if (!gl) {
            throw new Error('Failed to acquire WebGL context');
        }
        return gl;
    }

    private initializeGLResources() {
        const gl = this.gl;
        this.solidProgram = this.createSolidProgram();
        this.textProgram = this.createTextProgram();
        this.atlas = new GlyphAtlas(gl, this.metrics);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    }

    getSampler(): CellSampler {
        return {
            getImageData: (x: number, y: number, width: number, height: number) => this.captureRegion(x, y, width, height),
        };
    }

    setFontMetrics(metrics: FontMetrics) {
        this.metrics = metrics;
        if (!this.contextLost) {
            this.atlas = new GlyphAtlas(this.gl, metrics);
        }
        this.dirtyAll = true;
        this.dirtyRows.clear();
        this.requestRender();
    }

    clearAll(color: string) {
        this.defaultBgColor = color;
        this.defaultBgVec = parseCssColor(color);
        for (const cell of this.cells) {
            this.resetCell(cell, color);
        }
        this.dirtyAll = true;
        this.dirtyRows.clear();
        this.requestRender();
    }

    drawBlock(params: DrawBlockParams) {
        const { line, col, width, height, color } = params;
        for (let row = 0; row < height; row++) {
            const targetLine = line + row;
            if (targetLine < 0 || targetLine >= this.lines) {
                continue;
            }
            for (let dx = 0; dx < width; dx++) {
                const targetCol = col + dx;
                if (targetCol < 0 || targetCol >= this.cols) {
                    continue;
                }
                const cell = this.getCell(targetLine, targetCol);
                this.resetCell(cell, color);
            }
            this.markCellRangeDirty(targetLine, col, width);
        }
        this.requestRender();
    }

    drawText(params: DrawTextParams) {
        const { line, col, chars, fg, bg, sp, bold, italic, underline, undercurl } = params;
        for (let i = 0; i < chars.length; i++) {
            const cellCol = col + i;
            if (line < 0 || line >= this.lines || cellCol < 0 || cellCol >= this.cols) {
                continue;
            }
            const cell = this.getCell(line, cellCol);
            cell.text = chars[i].join('') || '';
            cell.fg = fg;
            cell.bg = bg;
            cell.bold = bold;
            cell.italic = italic;
            cell.underline = underline;
            cell.undercurl = undercurl;
            cell.sp = sp;
            cell.strikethrough = !!params.strikethrough;
        }
        this.markCellRangeDirty(line, col, chars.length);
        this.requestRender();
    }

    drawCells(line: number, col: number, cells: GridCell[]) {
        if (line < 0 || line >= this.lines) {
            return;
        }
        const maxCols = this.cols;
        for (let i = 0; i < cells.length; i++) {
            const cellCol = col + i;
            if (cellCol < 0 || cellCol >= maxCols) {
                continue;
            }
            const cell = this.getCell(line, cellCol);
            const payload = cells[i];
            const highlight = payload.highlight || ({} as CellHighlight);
            cell.text = payload.text || ' ';
            cell.fg = highlight.fg || cell.fg || '#ffffff';
            cell.bg = highlight.bg || this.defaultBgColor;
            cell.bold = !!highlight.bold;
            cell.italic = !!highlight.italic;
            cell.underline = !!highlight.underline;
            cell.undercurl = !!highlight.undercurl;
            cell.sp = highlight.sp || cell.sp;
            cell.strikethrough = !!highlight.strikethrough;
        }
        this.markCellRangeDirty(line, col, cells.length);
        this.requestRender();
    }

    scroll(region: Region, rows: number, cols: number) {
        if (rows === 0 && cols === 0) {
            return;
        }
        const { top, bottom, left, right } = region;
        const height = bottom - top + 1;
        const width = right - left + 1;
        const temp: CellData[][] = [];
        for (let line = 0; line < height; line++) {
            temp[line] = [];
            for (let dx = 0; dx < width; dx++) {
                const destLine = top + line;
                const destCol = left + dx;
                const srcLine = destLine + rows;
                const srcCol = destCol + cols;
                if (srcLine >= top && srcLine <= bottom && srcCol >= left && srcCol <= right) {
                    temp[line][dx] = this.cloneCellData(this.getCell(srcLine, srcCol));
                } else {
                    temp[line][dx] = this.createBlankCell(this.defaultBgColor);
                }
            }
        }
        for (let line = 0; line < height; line++) {
            for (let dx = 0; dx < width; dx++) {
                const target = this.getCell(top + line, left + dx);
                this.assignCell(target, temp[line][dx]);
            }
            this.markCellRangeDirty(top + line, left, width);
        }
        this.requestRender();
    }

    onResize(width: number, height: number, lines: number, cols: number) {
        if (!this.contextLost) {
            this.gl.viewport(0, 0, width, height);
        }
        this.lines = lines;
        this.cols = cols;
        this.cells = new Array(lines * cols);
        for (let i = 0; i < this.cells.length; i++) {
            this.cells[i] = this.createBlankCell(this.defaultBgColor);
        }
        this.dirtyAll = true;
        this.dirtyRows.clear();
        this.requestRender();
    }

    private cancelPendingFrame() {
        if (this.rafToken !== null) {
            window.cancelAnimationFrame(this.rafToken);
            this.rafToken = null;
        }
        this.pendingRender = false;
    }

    private requestRender() {
        this.needsRender = true;
        if (this.contextLost) {
            return;
        }
        if (this.rafToken !== null) {
            return;
        }
        if (!this.pendingRender) {
            this.pendingRender = true;
            queueMicrotask(() => {
                if (!this.needsRender) {
                    this.pendingRender = false;
                    return;
                }
                if (this.contextLost) {
                    this.pendingRender = false;
                    return;
                }
                this.rafToken = window.requestAnimationFrame(() => {
                    this.rafToken = null;
                    this.pendingRender = false;
                    this.renderFrame();
                });
            });
        }
    }

    private renderFrame() {
        if (!this.needsRender || !this.metrics || this.lines === 0 || this.cols === 0) {
            return;
        }
        if (this.contextLost || !this.gl || !this.solidProgram || !this.textProgram || !this.atlas) {
            return;
        }
        if (!this.dirtyAll && this.dirtyRows.size === 0) {
            this.needsRender = false;
            return;
        }
        this.needsRender = false;
        const bgVertices: number[] = [];
        const glyphVertices: number[] = [];
        const decorationVertices: number[] = [];
        const emitCell = (line: number, col: number) => {
            if (line < 0 || line >= this.lines || col < 0 || col >= this.cols) {
                return;
            }
            const cell = this.getCell(line, col);
            const x = col * this.metrics.drawWidth;
            const y = line * this.metrics.drawHeight;
            const bgColor = parseCssColor(cell.bg || this.defaultBgColor);
            pushSolidQuad(bgVertices, x, y, this.metrics.drawWidth, this.metrics.drawHeight, bgColor);
            if (cell.text && cell.text.trim() !== '') {
                const glyph = this.atlas.getGlyph(cell.text, cell.bold, cell.italic);
                const fgColor = parseCssColor(cell.fg);
                pushGlyphQuad(
                    glyphVertices,
                    x,
                    y + this.metrics.margin,
                    this.metrics.drawWidth,
                    Math.min(this.metrics.drawHeight, this.metrics.fontPx + this.metrics.margin),
                    glyph,
                    fgColor,
                );
            }
            if (cell.underline || cell.undercurl) {
                const decorationColor = parseCssColor(cell.undercurl ? cell.sp || cell.fg : cell.fg);
                const lineHeight = Math.max(1, Math.round(window.devicePixelRatio || 1));
                const underlineY = (line + 1) * this.metrics.drawHeight - lineHeight;
                pushSolidQuad(
                    decorationVertices,
                    x,
                    underlineY,
                    this.metrics.drawWidth,
                    lineHeight,
                    decorationColor,
                );
            }
        };

        if (this.dirtyAll) {
            for (let line = 0; line < this.lines; line++) {
                for (let col = 0; col < this.cols; col++) {
                    emitCell(line, col);
                }
            }
        } else {
            for (const [line, span] of this.dirtyRows) {
                for (let col = span.start; col <= span.end; col++) {
                    emitCell(line, col);
                }
            }
        }

        const gl = this.gl;
        if (this.dirtyAll) {
            gl.clearColor(this.defaultBgVec[0], this.defaultBgVec[1], this.defaultBgVec[2], this.defaultBgVec[3]);
            gl.clear(gl.COLOR_BUFFER_BIT);
        }

        this.flushSolid(bgVertices);
        this.flushGlyphs(glyphVertices);
        this.flushSolid(decorationVertices);
        this.dirtyRows.clear();
        this.dirtyAll = false;
    }

    private flushSolid(vertices: number[]) {
        if (vertices.length === 0) {
            return;
        }
        const gl = this.gl;
        gl.useProgram(this.solidProgram.program);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.solidProgram.buffer);
        const data = new Float32Array(vertices);
        gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
        const stride = 6 * 4;
        gl.enableVertexAttribArray(this.solidProgram.position);
        gl.vertexAttribPointer(this.solidProgram.position, 2, gl.FLOAT, false, stride, 0);
        gl.enableVertexAttribArray(this.solidProgram.color);
        gl.vertexAttribPointer(this.solidProgram.color, 4, gl.FLOAT, false, stride, 2 * 4);
        gl.uniform2f(this.solidProgram.resolution, this.canvas.width, this.canvas.height);
        gl.drawArrays(gl.TRIANGLES, 0, data.length / 6);
    }

    private flushGlyphs(vertices: number[]) {
        if (vertices.length === 0) {
            return;
        }
        const gl = this.gl;
        gl.useProgram(this.textProgram.program);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.textProgram.buffer);
        const data = new Float32Array(vertices);
        gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
        const stride = 8 * 4;
        gl.enableVertexAttribArray(this.textProgram.position);
        gl.vertexAttribPointer(this.textProgram.position, 2, gl.FLOAT, false, stride, 0);
        gl.enableVertexAttribArray(this.textProgram.texCoord);
        gl.vertexAttribPointer(this.textProgram.texCoord, 2, gl.FLOAT, false, stride, 2 * 4);
        gl.enableVertexAttribArray(this.textProgram.color);
        gl.vertexAttribPointer(this.textProgram.color, 4, gl.FLOAT, false, stride, 4 * 4);
        gl.uniform2f(this.textProgram.resolution, this.canvas.width, this.canvas.height);
        this.atlas.bind(0);
        gl.uniform1i(this.textProgram.atlas, 0);
        gl.drawArrays(gl.TRIANGLES, 0, data.length / 8);
    }

    private captureRegion(x: number, y: number, width: number, height: number): ImageData {
        this.renderFrame();
        if (this.contextLost || !this.gl) {
            const w = Math.max(1, Math.ceil(width));
            const h = Math.max(1, Math.ceil(height));
            return new ImageData(w, h);
        }
        const gl = this.gl;
        const sx = clamp(Math.round(x), 0, this.canvas.width - 1);
        const sy = clamp(Math.round(y), 0, this.canvas.height - 1);
        if (sx >= this.canvas.width || sy >= this.canvas.height) {
            return new ImageData(1, 1);
        }
        const roundedWidth = Math.max(1, Math.ceil(width));
        const roundedHeight = Math.max(1, Math.ceil(height));
        const maxWidth = Math.max(1, this.canvas.width - sx);
        const maxHeight = Math.max(1, this.canvas.height - sy);
        const w = Math.min(roundedWidth, maxWidth);
        const h = Math.min(roundedHeight, maxHeight);
        const pixels = new Uint8Array(w * h * 4);
        gl.readPixels(
            sx,
            this.canvas.height - (sy + h),
            w,
            h,
            gl.RGBA,
            gl.UNSIGNED_BYTE,
            pixels,
        );
        const flipped = new Uint8ClampedArray(w * h * 4);
        for (let row = 0; row < h; row++) {
            const srcStart = row * w * 4;
            const dstStart = (h - 1 - row) * w * 4;
            flipped.set(pixels.subarray(srcStart, srcStart + w * 4), dstStart);
        }
        return new ImageData(flipped, w, h);
    }

    private markCellRangeDirty(line: number, startCol: number, width: number) {
        if (this.dirtyAll) {
            return;
        }
        if (line < 0 || line >= this.lines || width <= 0) {
            return;
        }
        const begin = Math.max(0, startCol);
        const end = Math.min(this.cols, startCol + width) - 1;
        if (begin > end) {
            return;
        }
        const existing = this.dirtyRows.get(line);
        if (!existing) {
            this.dirtyRows.set(line, { start: begin, end });
            return;
        }
        existing.start = Math.min(existing.start, begin);
        existing.end = Math.max(existing.end, end);
    }

    private createBlankCell(bg: string): CellData {
        return {
            text: '',
            fg: '#ffffff',
            bg,
            bold: false,
            italic: false,
            underline: false,
            undercurl: false,
            sp: null,
            strikethrough: false,
        };
    }

    private resetCell(cell: CellData, bg: string) {
        cell.text = '';
        cell.fg = '#ffffff';
        cell.bg = bg;
        cell.bold = false;
        cell.italic = false;
        cell.underline = false;
        cell.undercurl = false;
        cell.sp = null;
        cell.strikethrough = false;
    }

    private getCell(line: number, col: number): CellData {
        return this.cells[line * this.cols + col];
    }

    private cloneCellData(cell: CellData): CellData {
        return {
            text: cell.text,
            fg: cell.fg,
            bg: cell.bg,
            bold: cell.bold,
            italic: cell.italic,
            underline: cell.underline,
            undercurl: cell.undercurl,
            sp: cell.sp,
            strikethrough: cell.strikethrough,
        };
    }

    private assignCell(target: CellData, source: CellData) {
        target.text = source.text;
        target.fg = source.fg;
        target.bg = source.bg;
        target.bold = source.bold;
        target.italic = source.italic;
        target.underline = source.underline;
        target.undercurl = source.undercurl;
        target.sp = source.sp;
        target.strikethrough = source.strikethrough;
    }

    private createSolidProgram(): SolidProgram {
        const vertexSrc = `
            attribute vec2 a_position;
            attribute vec4 a_color;
            uniform vec2 u_resolution;
            varying vec4 v_color;
            void main() {
                vec2 zeroToOne = a_position / u_resolution;
                vec2 clipSpace = zeroToOne * 2.0 - 1.0;
                gl_Position = vec4(clipSpace * vec2(1.0, -1.0), 0, 1);
                v_color = a_color;
            }
        `;
        const fragmentSrc = `
            precision mediump float;
            varying vec4 v_color;
            void main() {
                gl_FragColor = v_color;
            }
        `;
        const program = this.createProgram(vertexSrc, fragmentSrc);
        const position = this.gl.getAttribLocation(program, 'a_position');
        const color = this.gl.getAttribLocation(program, 'a_color');
        const resolution = this.gl.getUniformLocation(program, 'u_resolution');
        const buffer = this.gl.createBuffer();
        if (!buffer) {
            throw new Error('Failed to create background buffer');
        }
        return {
            program,
            position,
            color,
            resolution,
            buffer,
        };
    }

    private createTextProgram(): TextProgram {
        const vertexSrc = `
            attribute vec2 a_position;
            attribute vec2 a_texCoord;
            attribute vec4 a_color;
            uniform vec2 u_resolution;
            varying vec2 v_texCoord;
            varying vec4 v_color;
            void main() {
                vec2 zeroToOne = a_position / u_resolution;
                vec2 clipSpace = zeroToOne * 2.0 - 1.0;
                gl_Position = vec4(clipSpace * vec2(1.0, -1.0), 0, 1);
                v_texCoord = a_texCoord;
                v_color = a_color;
            }
        `;
        const fragmentSrc = `
            precision mediump float;
            uniform sampler2D u_atlas;
            varying vec2 v_texCoord;
            varying vec4 v_color;
            void main() {
                float alpha = texture2D(u_atlas, v_texCoord).a;
                gl_FragColor = vec4(v_color.rgb, v_color.a * alpha);
            }
        `;
        const program = this.createProgram(vertexSrc, fragmentSrc);
        const position = this.gl.getAttribLocation(program, 'a_position');
        const texCoord = this.gl.getAttribLocation(program, 'a_texCoord');
        const color = this.gl.getAttribLocation(program, 'a_color');
        const resolution = this.gl.getUniformLocation(program, 'u_resolution');
        const atlas = this.gl.getUniformLocation(program, 'u_atlas');
        const buffer = this.gl.createBuffer();
        if (!buffer) {
            throw new Error('Failed to create glyph buffer');
        }
        return {
            program,
            position,
            texCoord,
            color,
            resolution,
            atlas,
            buffer,
        };
    }

    private createProgram(vertexSource: string, fragmentSource: string) {
        const vertexShader = this.compileShader(this.gl.VERTEX_SHADER, vertexSource);
        const fragmentShader = this.compileShader(this.gl.FRAGMENT_SHADER, fragmentSource);
        const program = this.gl.createProgram();
        if (!program) {
            throw new Error('Failed to create shader program');
        }
        this.gl.attachShader(program, vertexShader);
        this.gl.attachShader(program, fragmentShader);
        this.gl.linkProgram(program);
        if (!this.gl.getProgramParameter(program, this.gl.LINK_STATUS)) {
            const info = this.gl.getProgramInfoLog(program);
            throw new Error('Failed to link shader program: ' + info);
        }
        return program;
    }

    private compileShader(type: number, source: string) {
        const shader = this.gl.createShader(type);
        if (!shader) {
            throw new Error('Failed to create shader');
        }
        this.gl.shaderSource(shader, source);
        this.gl.compileShader(shader);
        if (!this.gl.getShaderParameter(shader, this.gl.COMPILE_STATUS)) {
            const info = this.gl.getShaderInfoLog(shader);
            throw new Error('Failed to compile shader: ' + info);
        }
        return shader;
    }
}

function pushSolidQuad(
    target: number[],
    x: number,
    y: number,
    width: number,
    height: number,
    color: [number, number, number, number],
) {
    const x1 = x + width;
    const y1 = y + height;
    // Triangle 1
    target.push(x, y, color[0], color[1], color[2], color[3]);
    target.push(x1, y, color[0], color[1], color[2], color[3]);
    target.push(x, y1, color[0], color[1], color[2], color[3]);
    // Triangle 2
    target.push(x, y1, color[0], color[1], color[2], color[3]);
    target.push(x1, y, color[0], color[1], color[2], color[3]);
    target.push(x1, y1, color[0], color[1], color[2], color[3]);
}

function pushGlyphQuad(
    target: number[],
    x: number,
    y: number,
    width: number,
    height: number,
    glyph: AtlasGlyph,
    color: [number, number, number, number],
) {
    const x1 = x + width;
    const y1 = y + height;
    const u0 = glyph.u0;
    const v0 = glyph.v0;
    const u1 = glyph.u1;
    const v1 = glyph.v1;
    // Triangle 1
    target.push(x, y, u0, v0, color[0], color[1], color[2], color[3]);
    target.push(x1, y, u1, v0, color[0], color[1], color[2], color[3]);
    target.push(x, y1, u0, v1, color[0], color[1], color[2], color[3]);
    // Triangle 2
    target.push(x, y1, u0, v1, color[0], color[1], color[2], color[3]);
    target.push(x1, y, u1, v0, color[0], color[1], color[2], color[3]);
    target.push(x1, y1, u1, v1, color[0], color[1], color[2], color[3]);
}
