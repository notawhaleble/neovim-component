import NeovimStore from './store';
import * as A from './actions';
import Cursor from './cursor';
import Input from './input';
import log from '../log';
import { Canvas2DRenderer, ScreenRenderer, WebGLRenderer, FontMetrics } from './renderer';
import { GridCell } from './actions';

export interface ScreenOptions {
    renderer?: 'canvas2d' | 'webgl';
}

export default class NeovimScreen {
    cursor: Cursor;
    input: Input;
    ctx: CanvasRenderingContext2D | null;

    private readonly renderer: ScreenRenderer;
    private readonly measureCtx: CanvasRenderingContext2D;

    constructor(
        private readonly store: NeovimStore,
        public canvas: HTMLCanvasElement,
        options: ScreenOptions = {},
    ) {
        const mode = options.renderer === 'webgl' ? 'webgl' : 'canvas2d';
        this.renderer = mode === 'webgl' ? new WebGLRenderer(canvas) : new Canvas2DRenderer(canvas);
        this.ctx = this.renderer instanceof Canvas2DRenderer ? this.renderer.ctx : null;

        const measureCanvas = document.createElement('canvas');
        const measureCtx = measureCanvas.getContext('2d', { alpha: false });
        if (!measureCtx) {
            throw new Error('Failed to acquire measurement context');
        }
        this.measureCtx = measureCtx;

        this.store.on('put', this.drawText.bind(this));
        this.store.on('clear-all', this.clearAll.bind(this));
        this.store.on('clear-eol', this.clearEol.bind(this));
        this.store.on('update-bg', this.clearAll.bind(this));
        this.store.on('screen-scrolled', (delta: { rows: number; cols: number }) => this.scroll(delta));
        this.store.on('grid-line', (event: { line: number; col: number; cells: GridCell[] }) =>
            this.drawGridLine(event.line, event.col, event.cells),
        );
        this.store.on('line-height-changed', () => this.changeFontSize(this.store.font_attr.specified_px));

        this.changeFontSize(this.store.font_attr.specified_px);

        canvas.addEventListener('click', this.focus.bind(this));
        canvas.addEventListener('mousedown', this.mouseDown.bind(this));
        canvas.addEventListener('mouseup', this.mouseUp.bind(this));
        canvas.addEventListener('mousemove', this.mouseMove.bind(this));
        canvas.addEventListener('wheel', this.wheel.bind(this));

        this.cursor = new Cursor(this.store, this.renderer.getSampler());
        this.input = new Input(this.store);
    }

    wheel(e: WheelEvent) {
        this.store.dispatcher.dispatch(A.wheelScroll(e));
    }

    mouseDown(e: MouseEvent) {
        this.store.dispatcher.dispatch(A.dragStart(e));
    }

    mouseUp(e: MouseEvent) {
        this.store.dispatcher.dispatch(A.dragEnd(e));
    }

    mouseMove(e: MouseEvent) {
        if (e.buttons !== 0) {
            this.store.dispatcher.dispatch(A.dragUpdate(e));
        }
    }

    resizeWithPixels(width_px: number, height_px: number) {
        const res = window.devicePixelRatio || 1;
        const h = height_px * res;
        const w = width_px * res;
        this.resizeImpl(
            Math.floor(h / this.store.font_attr.draw_height),
            Math.floor(w / this.store.font_attr.draw_width),
            w,
            h,
        );
    }

    resize(lines: number, cols: number) {
        this.resizeImpl(lines, cols, this.store.font_attr.draw_width * cols, this.store.font_attr.draw_height * lines);
    }

    changeFontSize(specified_px: number) {
        const res = window.devicePixelRatio || 1;
        const drawnPx = specified_px * res;
        const face = this.store.font_attr.face;
        this.measureCtx.font = drawnPx + 'px ' + face;
        const fontWidth = this.measureCtx.measureText('m').width;
        const fontHeight = Math.ceil(drawnPx * this.store.line_height);
        const margin = Math.ceil((drawnPx * (this.store.line_height - 1.0)) / 2);
        this.store.dispatcher.dispatch(A.updateFontPx(specified_px));
        this.store.dispatcher.dispatch(A.updateFontSize(fontWidth, fontHeight, fontWidth / res, fontHeight / res));
        const metrics: FontMetrics = {
            drawWidth: fontWidth,
            drawHeight: fontHeight,
            fontPx: drawnPx,
            face,
            margin,
            lineHeight: this.store.line_height,
        };
        this.renderer.setFontMetrics(metrics);
        const { width, height } = this.store.size;
        this.resizeWithPixels(width, height);
    }

    changeLineHeight(newValue: number) {
        this.store.dispatcher.dispatch(A.updateLineHeight(newValue));
    }

    scroll(delta: { rows: number; cols: number }) {
        const rowsDelta = delta?.rows || 0;
        const colsDelta = delta?.cols ? -delta.cols : 0;
        if (rowsDelta !== 0 || colsDelta !== 0) {
            this.renderer.scroll(this.store.scroll_region, rowsDelta, colsDelta);
            log.debug('Scroll delta', { rows: rowsDelta, cols: colsDelta }, this.store.scroll_region);
        }
    }

    focus() {
        this.input.focus();
    }

    clearAll() {
        this.renderer.clearAll(this.store.bg_color);
    }

    clearEol() {
        const { line, col } = this.store.cursor;
        const colsRemaining = Math.max(0, this.store.size.cols - col);
        log.debug(`Clear until EOL: ${line}:${col} cells=${colsRemaining}`);
        if (colsRemaining > 0) {
            this.renderer.drawBlock({
                line,
                col,
                height: 1,
                width: colsRemaining,
                color: this.store.bg_color,
            });
        }
    }

    convertPositionToLocation(line: number, col: number) {
        const { width, height } = this.store.font_attr;
        return {
            x: col * width,
            y: line * height,
        };
    }

    convertLocationToPosition(x: number, y: number) {
        const { width, height } = this.store.font_attr;
        return {
            line: Math.floor(y * height),
            col: Math.floor(x * width),
        };
    }

    checkShouldResize() {
        const parent = this.canvas.parentElement;
        const cw = parent.clientWidth;
        const ch = parent.clientHeight;
        const w = this.canvas.width;
        const h = this.canvas.height;
        const res = window.devicePixelRatio || 1;
        if (cw * res !== w || ch * res !== h) {
            this.resizeWithPixels(cw, ch);
        }
    }

    private drawText(chars: string[][]) {
        const { line, col } = this.store.cursor;
        const { fg, bg, sp, bold, italic, underline, undercurl, strikethrough } = this.store.font_attr;
        this.renderer.drawText({
            line,
            col,
            chars,
            fg,
            bg,
            sp: sp || this.store.sp_color || fg,
            bold,
            italic,
            underline,
            undercurl,
            strikethrough,
        });
        const { draw_width, draw_height } = this.store.font_attr;
        log.debug(`drawText(): (${col * draw_width}, ${line * draw_height})`, chars.length, this.store.cursor);
    }

    private drawGridLine(line: number, col: number, cells: GridCell[]) {
        if (!cells || cells.length === 0) {
            return;
        }
        this.renderer.drawCells(line, col, cells);
    }

    private resizeImpl(lines: number, cols: number, width: number, height: number) {
        const res = window.devicePixelRatio || 1;
        if (width !== this.canvas.width) {
            this.canvas.width = width;
            this.canvas.style.width = width / res + 'px';
        }
        if (height !== this.canvas.height) {
            this.canvas.height = height;
            this.canvas.style.height = height / res + 'px';
        }
        this.renderer.onResize(width, height, lines, cols);
        this.store.dispatcher.dispatch(A.updateScreenSize(width, height));
        this.store.dispatcher.dispatch(A.updateScreenBounds(lines, cols));
    }
}
