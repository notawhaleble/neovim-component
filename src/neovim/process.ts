// Note:
// Use renderer's node.js integration to avoid using ipc for large data transfer
import cp = require('child_process');
const child_process: typeof cp = global.require('child_process');
import NvimClient = require('promised-neovim-client');
const attach = (global.require('promised-neovim-client') as typeof NvimClient).attach;
import Action = require('./actions');
import NeovimStore from './store';
import log from '../log';

let debugFs: (typeof import('fs')) | null = null;
try {
    debugFs = global.require('fs');
} catch (e) {
    debugFs = null;
}
const DEBUG_LOG_PATH: string = global.process?.env?.NEOVIM_COMPONENT_DEBUG_LOG;
function debugLog(event: string, payload?: any) {
    if (!DEBUG_LOG_PATH || !debugFs) {
        return;
    }
    let serialized = '';
    try {
        serialized = payload === undefined ? '' : JSON.stringify(payload);
    } catch (e) {
        serialized = String(payload);
    }
    const line = `[${new Date().toISOString()}] ${event}${serialized ? ' ' + serialized : ''}\n`;
    try {
        debugFs.appendFileSync(DEBUG_LOG_PATH, line, { encoding: 'utf8' });
    } catch (err) {
        // Ignore logging failures.
    }
}

// Note:
// TypeScript doesn't allow recursive definition
export type RPCValue =
    | NvimClient.Buffer
    | NvimClient.Window
    | NvimClient.Tabpage
    | number
    | boolean
    | string
    | any[]
    | { [key: string]: any };

type HighlightDefinitionPayload = {
    attrs: Record<string, RPCValue>;
    info?: Record<string, RPCValue>;
};

type GridCellDebugEntry = {
    text: string;
    highlightId: number;
    sourceHighlightId: number;
    highlight: Action.CellHighlight;
    sourceIndex: number;
    repeatIndex: number;
    repeatCount: number;
};

type CursorHighlightInfo = {
    offset: number;
    sourceHighlightId: number;
};

type CursorHighlightState = {
    row: number;
    col: number;
    highlightId?: number;
    highlightKind: 'terminal' | 'normal' | 'other';
};

type GridStateCell = {
    text: string;
    highlightId: number;
};

export default class NeovimProcess {
    private static readonly CURSOR_HIGHLIGHT_NAMES = new Set<string>(['Cursor', 'lCursor', 'CursorIM', 'TermCursor', 'TermCursorNC']);

    neovim_process: cp.ChildProcess;
    client: NvimClient.Nvim;
    started: boolean;
    private readonly highlights: Map<number, Action.CellHighlight>;
    private readonly gridLastHighlight: Map<number, number>;
    private readonly highlightGroups: Map<string, number>;
    private readonly highlightGroupCache: Map<string, number>;
    private readonly pendingLinkedHighlights: Map<number, HighlightDefinitionPayload>;
    private readonly storedHighlightDefinitions: Map<number, HighlightDefinitionPayload>;
    private readonly cursorHighlightIds: Set<number>;
    private readonly cursorHighlightKinds: Map<number, 'terminal' | 'normal' | 'other'>;
    private cursorFromHighlight: CursorHighlightState | null;
    private cursorFromGrid: { row: number; col: number } | null;
    private readonly gridState: Map<number, GridStateCell[]>;
    private readonly pendingHighlightRefresh: Set<number>;
    private highlightRefreshScheduled: boolean;
    private pendingGridEvents: RPCValue[][];
    private lineGridPrimed: boolean;
    private normalHighlightReady: boolean;
    private highlightDefsReady: boolean;
    private everLineGridPrimed: boolean;
    private extLineGridEnabled: boolean;

    constructor(private readonly store: NeovimStore, public command: string, public argv: string[]) {
        this.started = false;
        this.argv.unshift('--embed');
        this.highlights = new Map<number, Action.CellHighlight>();
        this.gridLastHighlight = new Map<number, number>();
        this.highlightGroups = new Map<string, number>();
        this.highlightGroupCache = new Map<string, number>();
        this.pendingLinkedHighlights = new Map<number, HighlightDefinitionPayload>();
        this.storedHighlightDefinitions = new Map<number, HighlightDefinitionPayload>();
        this.cursorHighlightIds = new Set<number>();
        this.cursorHighlightKinds = new Map<number, 'terminal' | 'normal' | 'other'>();
        this.cursorFromHighlight = null;
        this.cursorFromGrid = null;
        this.gridState = new Map<number, GridStateCell[]>();
        this.pendingHighlightRefresh = new Set<number>();
        this.highlightRefreshScheduled = false;
        this.pendingGridEvents = [];
        this.lineGridPrimed = false;
        this.normalHighlightReady = false;
        this.highlightDefsReady = false;
        this.everLineGridPrimed = false;
        this.resetHighlightCache(this.buildDefaultHighlight(), true);
        this.extLineGridEnabled = false;
    }

    attach(lines: number, columns: number) {
        let err: Error = null;
        this.client = null;

        this.neovim_process = child_process.spawn(this.command, this.argv, { stdio: ['pipe', 'pipe', process.stderr] });
        this.neovim_process.on('error', (e: Error) => {
            err = e;
        });

        if (err || this.neovim_process.pid === undefined) {
            return Promise.reject(err || new Error('Failed to spawn process: ' + this.command));
        }

        return attach(this.neovim_process.stdin, this.neovim_process.stdout).then(nvim => {
            this.client = nvim;
            nvim.on('request', this.onRequested.bind(this));
            nvim.on('notification', this.onNotified.bind(this));
            nvim.on('disconnect', this.onDisconnected.bind(this));
            const attachOptions = {
                rgb: true,
                ext_linegrid: true,
                ext_hlstate: true,
            };
            this.extLineGridEnabled = false;
            Promise.resolve()
                .then(async () => {
                    debugLog('ui_attach_request', { columns, lines, options: attachOptions });
                    await this.requestNvim(nvim, 'nvim_ui_attach', [columns, lines, attachOptions]);
                    this.extLineGridEnabled = true;
                    debugLog('ui_attach_success', { options: attachOptions });
                    await this.requestNvim(nvim, 'nvim_ui_set_option', ['ext_linegrid', true]);
                    debugLog('ui_option_set', { name: 'ext_linegrid', value: true });
                    await this.requestNvim(nvim, 'nvim_ui_set_option', ['ext_hlstate', true]);
                    debugLog('ui_option_set', { name: 'ext_hlstate', value: true });
                })
                .catch((error: Error) => {
                    this.extLineGridEnabled = false;
                    debugLog('ui_attach_failure', { message: error?.message, stack: error?.stack });
                    log.error('Failed to configure UI options', error);
                });
            this.started = true;
            log.info(`nvim attached: ${this.neovim_process.pid} ${lines}x${columns} ${JSON.stringify(this.argv)}`);
        this.store.on('input', (i: string) => {
            log.debug('nvim input', i);
            const inputFn = Reflect.get(nvim, 'input');
            if (typeof inputFn === 'function') {
                inputFn.call(nvim, i);
            } else {
                nvim.input(i);
            }
        });
            this.store.on('update-screen-bounds', () => nvim.uiTryResize(this.store.size.cols, this.store.size.lines));

            // Note:
            // Neovim frontend has responsibility to emit 'GUIEnter' on initialization.
            /* tslint:disable:no-floating-promises */
            this.client.command('doautocmd <nomodeline> GUIEnter', true);
            /* tslint:enable:no-floating-promises */
        });
    }

    onRequested(method: string, args: RPCValue[], response: RPCValue) {
        log.info('requested: ', method, args, response);
    }

    onNotified(method: string, args: RPCValue[]) {
        if (method === 'redraw') {
            const events = args as RPCValue[][];
            this.redraw(events);
            if (!this.lineGridPrimed && events.some(e => e[0] === 'flush')) {
                this.flushPendingGridEvents();
            }
        } else {
            // User defined notifications are passed here.
            log.debug('Unknown method', method, args);
        }
    }

    onDisconnected() {
        log.info('disconnected: ' + this.neovim_process.pid);
        // TODO:
        // Uncomment below line to close window on quit.
        // I don't do yet for debug.
        // global.require('electron').remote.getCurrentWindow().close();
        this.started = false;
    }

    finalize() {
        return this.client.uiDetach().then(() => {
            this.client.quit();
            this.started = false;
        });
    }

    private redraw(events: RPCValue[][]) {
        const d = this.store.dispatcher;
        for (const e of events) {
            const name = e[0] as string;
            log.debug('redraw event', name, e.slice(1));
            if (name === 'hl_attr_define') {
                debugLog('hl_attr_define_raw_event', { extLineGridEnabled: this.extLineGridEnabled, payload: e.slice(1) });
                this.handleHighlightDefine(e as RPCValue[]);
                continue;
            }
            if (name === 'hl_group_set') {
                this.handleHighlightGroupSet(e as RPCValue[]);
                continue;
            }
            if (name === 'flush') {
                if (this.extLineGridEnabled && !this.lineGridPrimed) {
                    this.flushPendingGridEvents();
                } else if (this.extLineGridEnabled) {
                    this.lineGridPrimed = true;
                }
                continue;
            }
            if (name === 'grid_line') {
                if (this.queueGridEvent(e as RPCValue[])) {
                    continue;
                }
                this.handleGridLine(e as RPCValue[]);
                continue;
            }
            if (name === 'grid_fill') {
                if (this.queueGridEvent(e as RPCValue[])) {
                    continue;
                }
                this.handleGridFill(e as RPCValue[]);
                continue;
            }
            if (name === 'grid_clear') {
                if (this.queueGridEvent(e as RPCValue[])) {
                    continue;
                }
                this.handleGridClear(e as RPCValue[]);
                continue;
            }
            if (name === 'grid_scroll') {
                if (this.queueGridEvent(e as RPCValue[])) {
                    continue;
                }
                this.handleGridScroll(e as RPCValue[]);
                continue;
            }
            if (name === 'grid_cursor_goto') {
                if (this.queueGridEvent(e as RPCValue[])) {
                    continue;
                }
                this.handleGridCursor(e as RPCValue[]);
                continue;
            }
            if (name === 'grid_resize') {
                if (this.queueGridEvent(e as RPCValue[])) {
                    continue;
                }
                this.handleGridResize(e as RPCValue[]);
                continue;
            }
            if (name === 'option_set') {
                this.handleOptionSet(e as RPCValue[]);
                continue;
            }
            if (name === 'default_colors_set') {
                this.handleDefaultColors(e as RPCValue[]);
                continue;
            }
            if (name === 'flush' || name === 'update_menu' || name === 'win_viewport' || name === 'hl_group_set') {
                continue;
            }

            const args = e[1] as RPCValue[];
            switch (name) {
                case 'put':
                    const cells = e.slice(1) as string[][];
                    if (cells.length !== 0) {
                        log.debug('put text', cells);
                        d.dispatch(Action.putText(cells));
                    }
                    break;
                case 'cursor_goto':
                    if (Array.isArray(args)) {
                        d.dispatch(Action.cursor(args[0] as number, args[1] as number));
                    }
                    break;
                case 'highlight_set':
                    const highlightSegments = e.slice(1);
                    const highlights = [].concat.apply([], highlightSegments) as Action.HighlightSet[];
                    highlights.unshift({});
                    const mergedHighlight = Object.assign.apply(Object, highlights) as Action.HighlightSet;

                    d.dispatch(Action.highlight(mergedHighlight));
                    break;
                case 'clear':
                    d.dispatch(Action.clearAll());
                    break;
                case 'eol_clear':
                    d.dispatch(Action.clearEndOfLine());
                    break;
                case 'scroll':
                    d.dispatch(Action.scrollScreen(args[0] as number, 0));
                    break;
                case 'set_scroll_region':
                    d.dispatch(
                        Action.setScrollRegion({
                            top: args[0] as number,
                            bottom: args[1] as number,
                            left: args[2] as number,
                            right: args[3] as number,
                        }),
                    );
                    break;
                case 'resize':
                    d.dispatch(Action.resize(args[1] as number, args[0] as number));
                    break;
                case 'update_fg':
                    d.dispatch(Action.updateForeground(args[0] as number));
                    this.resetHighlightCache(this.buildDefaultHighlight(), true);
                    break;
                case 'update_bg':
                    d.dispatch(Action.updateBackground(args[0] as number));
                    this.resetHighlightCache(this.buildDefaultHighlight(), true);
                    break;
                case 'update_sp':
                    d.dispatch(Action.updateSpecialColor(args[0] as number));
                    break;
                case 'mode_info_set':
                    // Note:
                    // [{mode_info_set}, {mode_info_set}]
                    //   -> { [mode_name]: {mode_info_set} }
                    const modeInfo = args[1] as Action.ModeInfo[];

                    d.dispatch(
                        Action.modeInfo(
                            modeInfo.reduce((set, info) => {
                                set[info.name] = info;
                                return set;
                            }, Object.create(null)),
                        ),
                    );
                    break;
                case 'mode_change':
                    debugLog('mode_change', { mode: args[0] });
                    d.dispatch(Action.changeMode(args[0] as string));
                    break;
                case 'busy_start':
                    d.dispatch(Action.startBusy());
                    break;
                case 'busy_stop':
                    d.dispatch(Action.stopBusy());
                    break;
                case 'mouse_on':
                    d.dispatch(Action.enableMouse());
                    break;
                case 'mouse_off':
                    d.dispatch(Action.disableMouse());
                    break;
                case 'bell':
                    d.dispatch(Action.bell(false));
                    break;
                case 'visual_bell':
                    d.dispatch(Action.bell(true));
                    break;
                case 'set_title':
                    d.dispatch(Action.setTitle(args[0] as string));
                    break;
                case 'set_icon':
                    d.dispatch(Action.setIcon(args[0] as string));
                    break;
                default:
                    log.warn('Unhandled event: ' + name, args);
                    break;
            }
        }
        if (this.extLineGridEnabled && !this.lineGridPrimed) {
            this.flushPendingGridEvents();
        }
    }

    private handleGridLine(event: RPCValue[]) {
        const cursorUpdates = new Map<number, { col: number | null; highlightId?: number }>();
        for (let idx = 1; idx < event.length; idx++) {
            const segment = event[idx] as RPCValue[];
            if (!Array.isArray(segment) || segment.length < 4) {
                continue;
            }
            const grid = segment[0] as number;
            if (grid !== 1) {
                continue;
            }
            const row = segment[1] as number;
            const colStart = segment[2] as number;
            const cellDefs = segment[3] as RPCValue[];
            if (!Array.isArray(cellDefs)) {
                continue;
            }
            const { cells, debugCells, cursorColumns } = this.buildGridCells(grid, cellDefs);
            if (cells.length === 0) {
                continue;
            }
            debugLog('grid_line_segment', {
                grid,
                row,
                colStart,
                rawSegment: segment,
                rawCells: cellDefs,
                cursorColumns: cursorColumns.map(info => ({
                    column: colStart + info.offset,
                    sourceHighlightId: info.sourceHighlightId,
                    kind: this.cursorHighlightKinds.get(info.sourceHighlightId) || 'other',
                })),
                expandedCells: debugCells.map((entry, idx) => ({
                    column: colStart + idx,
                    text: entry.text,
                    sourceHighlightId: entry.sourceHighlightId,
                    highlightId: entry.highlightId,
                    repeatIndex: entry.repeatIndex,
                    repeatCount: entry.repeatCount,
                    highlight: entry.highlight,
                    sourceIndex: entry.sourceIndex,
                })),
            });
            if (row === 0 || row === this.store.size.lines - 1) {
                debugLog('grid_line_debug', {
                    row,
                    colStart,
                    length: cells.length,
                    sample: cells.slice(0, Math.min(8, cells.length)).map(cell => ({
                        text: cell.text,
                        bg: cell.highlight?.bg,
                        fg: cell.highlight?.fg,
                    })),
                });
            }
            this.store.dispatcher.dispatch(Action.gridLine(row, colStart, cells));
            debugLog('grid_line', {
                row,
                colStart,
                cellCount: cells.length,
                firstHighlight: cells[0]?.highlight,
            });
            this.updateGridState(row, colStart, cells);
            const lastHighlight = cursorColumns.length > 0 ? cursorColumns[cursorColumns.length - 1] : null;
            if (lastHighlight) {
                cursorUpdates.set(row, {
                    col: colStart + lastHighlight.offset,
                    highlightId: lastHighlight.sourceHighlightId,
                });
            } else if (!cursorUpdates.has(row)) {
                cursorUpdates.set(row, { col: null });
            }
        }
        for (const [row, info] of cursorUpdates) {
            this.updateCursorFromHighlight(row, info.col, info.highlightId);
        }
    }

    private handleGridFill(event: RPCValue[]) {
        for (let idx = 1; idx < event.length; idx++) {
            const segment = event[idx] as RPCValue[];
            if (!Array.isArray(segment) || segment.length < 7) {
                continue;
            }
            const grid = segment[0] as number;
            if (grid !== 1) {
                continue;
            }
            const row = segment[1] as number;
            const col = segment[2] as number;
            const width = segment[3] as number;
            const height = segment[4] as number;
            const text = (segment[5] as string) || ' ';
            const hlId = (segment[6] as number) ?? 0;
            const effectiveHighlightId = this.normalizeHighlightId(hlId);
            const baseHighlight = this.resolveHighlightAttributes(
                this.cloneHighlight(this.getHighlight(effectiveHighlightId)),
            );
            for (let line = 0; line < height; line++) {
                const rowCells = Array.from({ length: width }, () => ({
                    text,
                    highlight: this.cloneHighlight(baseHighlight),
                    highlightId: effectiveHighlightId,
                }));
                this.store.dispatcher.dispatch(Action.gridLine(row + line, col, rowCells));
                this.updateGridState(row + line, col, rowCells);
            }
            this.gridLastHighlight.set(grid, effectiveHighlightId);
        }
    }

    private handleGridClear(event: RPCValue[]) {
        for (let idx = 1; idx < event.length; idx++) {
            const grid = event[idx] as number;
            if (grid === 1) {
                this.store.dispatcher.dispatch(Action.clearAll());
                this.gridLastHighlight.set(grid, 0);
            }
        }
        this.gridState.clear();
    }

    private handleGridScroll(event: RPCValue[]) {
        for (let idx = 1; idx < event.length; idx++) {
            const segment = event[idx] as RPCValue[];
            if (!Array.isArray(segment) || segment.length < 7) {
                continue;
            }
            const grid = segment[0] as number;
            if (grid !== 1) {
                continue;
            }
            const top = segment[1] as number;
            const bottomExclusive = segment[2] as number;
            const left = segment[3] as number;
            const rightExclusive = segment[4] as number;
            const rows = segment[5] as number;
            const cols = segment[6] as number;
            const bottom = Math.max(top, bottomExclusive - 1);
            const right = Math.max(left, rightExclusive - 1);
            this.store.dispatcher.dispatch(
                Action.setScrollRegion({
                    top,
                    bottom,
                    left,
                    right,
                }),
            );
            this.store.dispatcher.dispatch(Action.scrollScreen(rows, cols));
            debugLog('grid_scroll', { top, bottomExclusive, bottom, left, rightExclusive, right, rows, cols });
        }
        this.gridState.clear();
    }

    private handleGridCursor(event: RPCValue[]) {
        for (let idx = 1; idx < event.length; idx++) {
            const segment = event[idx] as RPCValue[];
            if (!Array.isArray(segment) || segment.length < 3) {
                continue;
            }
            const grid = segment[0] as number;
            if (grid !== 1) {
                continue;
            }
            const row = segment[1] as number;
            const col = segment[2] as number;
            this.cursorFromGrid = { row, col };
            debugLog('grid_cursor_goto', { row, col });
            this.syncCursorFromSources();
        }
    }

    private handleGridResize(event: RPCValue[]) {
        let primaryGridResized = false;
        for (let idx = 1; idx < event.length; idx++) {
            const segment = event[idx] as RPCValue[];
            if (!Array.isArray(segment) || segment.length < 3) {
                continue;
            }
            const grid = segment[0] as number;
            const width = segment[1] as number;
            const height = segment[2] as number;
            if (grid === 1) {
                this.store.dispatcher.dispatch(Action.resize(height, width));
                primaryGridResized = true;
            }
            this.gridLastHighlight.set(grid, 0);
        }
        if (primaryGridResized) {
            this.resetHighlightCache(this.buildDefaultHighlight(), true);
            this.gridState.clear();
            this.pendingHighlightRefresh.clear();
            this.highlightRefreshScheduled = false;
        }
    }

    private handleDefaultColors(event: RPCValue[]) {
        let rgbFg: number = null;
        let rgbBg: number = null;
        let rgbSp: number = null;
        if (Array.isArray(event[1])) {
            const tuple = event[1] as number[];
            rgbFg = tuple[0];
            rgbBg = tuple[1];
            rgbSp = tuple[2];
        } else {
            rgbFg = event[1] as number;
            rgbBg = event[2] as number;
            rgbSp = event[3] as number;
        }
        if (typeof rgbFg === 'number' && rgbFg >= 0) {
            this.store.dispatcher.dispatch(Action.updateForeground(rgbFg));
        }
        if (typeof rgbBg === 'number' && rgbBg >= 0) {
            this.store.dispatcher.dispatch(Action.updateBackground(rgbBg));
        }
        if (typeof rgbSp === 'number' && rgbSp >= 0) {
            this.store.dispatcher.dispatch(Action.updateSpecialColor(rgbSp));
        }
        this.resetHighlightCache(this.buildDefaultHighlight(), true);
        debugLog('default_colors_set', { fg: rgbFg, bg: rgbBg, sp: rgbSp });
        if (this.extLineGridEnabled && this.client) {
            this.requestNvim(this.client, 'nvim_command', ['mode']).catch(() => {
                /* noop: mode request is best-effort */
            });
            this.requestNvim(this.client, 'nvim_command', ['redraw!']).catch((error: Error) => {
                debugLog('redraw_request_failed', { message: error?.message });
            });
        }
    }

    private handleOptionSet(event: RPCValue[]) {
        const name = event[1] as string;
        const value = event[2];
        if (typeof name !== 'string') {
            return;
        }
        if (name === 'ext_linegrid') {
            this.extLineGridEnabled = Boolean(value);
        }
        this.store.dispatcher.dispatch(Action.optionSet(name, value as any));
        debugLog('option_set', { name, value });
    }

    private handleHighlightDefine(event: RPCValue[]) {
        debugLog('hl_attr_define_event', { raw: event.slice(1) });
        for (let idx = 1; idx < event.length; idx++) {
            const segment = event[idx];
            if (Array.isArray(segment)) {
                const id = segment[0] as number;
                const primaryAttrs = this.isPlainObject(segment[1]) ? (segment[1] as Record<string, RPCValue>) : undefined;
                const secondaryAttrs = this.isPlainObject(segment[2]) ? (segment[2] as Record<string, RPCValue>) : undefined;
                const mergedAttrs = this.mergeHighlightAttributes(primaryAttrs, secondaryAttrs);
                const info = this.extractHighlightInfo(segment.length > 3 ? segment[3] : undefined);
                debugLog('hl_attr_define_segment_array', { idx, id, primaryAttrs, secondaryAttrs, mergedAttrs, info, segment });
                if (typeof id === 'number' && mergedAttrs) {
                    this.storeHighlightDefinition(id, mergedAttrs, info);
                }
            } else {
                const id = segment as number;
                const attrs = event.length > idx + 1 ? (event[idx + 1] as Record<string, RPCValue>) : undefined;
                const info = event.length > idx + 3 ? (event[idx + 3] as Record<string, RPCValue>) : undefined;
                debugLog('hl_attr_define_segment_legacy', { idx, id, attrs, info });
                if (typeof id === 'number' && attrs) {
                    this.storeHighlightDefinition(id, attrs, info);
                }
                // skip legacy cterm attrs and info tables if present
                idx += attrs ? 1 : 0;
                if (event.length > idx + 1 && typeof event[idx + 1] === 'object' && !Array.isArray(event[idx + 1])) {
                    idx += 1;
                }
                if (event.length > idx + 1 && typeof event[idx + 1] === 'object' && !Array.isArray(event[idx + 1])) {
                    idx += 1;
                }
            }
        }
        this.flushPendingGridEvents();
    }

    private handleHighlightGroupSet(event: RPCValue[]) {
        for (let idx = 1; idx < event.length; idx++) {
            const segment = event[idx];
            if (Array.isArray(segment) && segment.length >= 2) {
                const name = segment[0] as string;
                const id = segment[1] as number;
                if (typeof name === 'string' && typeof id === 'number') {
                    this.highlightGroups.set(name, id);
                    this.highlightGroupCache.set(name, id);
                    this.resolvePendingHighlightDefinitions();
                    debugLog('hl_group_set', { name, id });
                }
            }
        }
    }

    private buildGridCells(
        grid: number,
        cellDefs: RPCValue[],
    ): { cells: Action.GridCell[]; debugCells: GridCellDebugEntry[]; cursorColumns: CursorHighlightInfo[] } {
        const cells: Action.GridCell[] = [];
        const debugCells: GridCellDebugEntry[] = [];
        const cursorColumns: CursorHighlightInfo[] = [];
        let currentHighlightId = this.gridLastHighlight.get(grid) ?? 0;
        for (let rawIndex = 0; rawIndex < cellDefs.length; rawIndex++) {
            const def = cellDefs[rawIndex];
            const cell = def as RPCValue[];
            if (!Array.isArray(cell) || cell.length === 0) {
                continue;
            }
            const textRaw = (cell[0] as string) || ' ';
            const hlId = cell[1] as number;
            let repeat = 1;
            if (cell.length >= 3) {
                const repeatRaw = Number(cell[2]);
                if (!Number.isNaN(repeatRaw) && Number.isFinite(repeatRaw)) {
                    repeat = repeatRaw;
                }
            }
            if (hlId !== undefined && hlId !== null) {
                currentHighlightId = hlId;
                if (currentHighlightId !== 0 && !this.normalHighlightReady) {
                    const candidate = this.highlights.get(currentHighlightId);
                    this.updateDefaultHighlight(candidate, true);
                }
                debugLog('grid_cell_highlight', {
                    grid,
                    hlId,
                    resolved: this.highlights.get(hlId) || null,
                });
            }
            const sourceHighlightId = currentHighlightId;
            const effectiveHighlightId = this.normalizeHighlightId(sourceHighlightId);
            if (effectiveHighlightId !== currentHighlightId) {
                currentHighlightId = effectiveHighlightId;
            }
            const resolvedHighlight = this.resolveHighlightAttributes(
                this.cloneHighlight(this.getHighlight(effectiveHighlightId)),
            );
            const text = textRaw.length === 0 ? ' ' : textRaw;
            if (repeat <= 0) {
                continue;
            }
            for (let i = 0; i < repeat; i++) {
                const highlightClone = this.cloneHighlight(resolvedHighlight);
                cells.push({
                    text,
                    highlight: highlightClone,
                    highlightId: effectiveHighlightId,
                });
                if (this.cursorHighlightIds.has(sourceHighlightId)) {
                    cursorColumns.push({
                        offset: cells.length - 1,
                        sourceHighlightId,
                    });
                }
                debugCells.push({
                    text,
                    sourceHighlightId,
                    highlightId: effectiveHighlightId,
                    highlight: this.cloneHighlight(highlightClone),
                    sourceIndex: rawIndex,
                    repeatIndex: i,
                    repeatCount: repeat,
                });
            }
        }
        this.gridLastHighlight.set(grid, currentHighlightId);
        return { cells, debugCells, cursorColumns };
    }

    private getHighlight(id: number): Action.CellHighlight {
        return this.highlights.get(id) || this.highlights.get(0) || {};
    }

    private cloneHighlight(source: Action.CellHighlight | undefined): Action.CellHighlight {
        if (!source) {
            return {};
        }
        return {
            fg: source.fg,
            bg: source.bg,
            sp: source.sp,
            bold: source.bold,
            italic: source.italic,
            underline: source.underline,
            undercurl: source.undercurl,
            strikethrough: source.strikethrough,
            reverse: source.reverse,
            blend: source.blend,
        };
    }

    private resolveHighlightAttributes(base: Action.CellHighlight): Action.CellHighlight {
        const defaultHighlight = this.highlights.get(0) || {};
        const resolved = this.cloneHighlight(base);
        const fgFallback = resolved.fg || defaultHighlight.fg || this.store.fg_color || '#ffffff';
        const bgFallback = resolved.bg || defaultHighlight.bg || this.store.bg_color || '#000000';
        const spFallback = resolved.sp || defaultHighlight.sp || this.store.sp_color || fgFallback;
        resolved.fg = fgFallback;
        resolved.bg = bgFallback;
        resolved.sp = spFallback;
        if (resolved.reverse) {
            const swappedFg = resolved.bg;
            const swappedBg = resolved.fg;
            resolved.fg = swappedFg;
            resolved.bg = swappedBg;
            resolved.reverse = false;
        }
        return resolved;
    }

    private storeHighlightDefinition(id: number, attrs: Record<string, RPCValue>, info?: Record<string, RPCValue>) {
        if (typeof id !== 'number' || !attrs) {
            return;
        }
        const infoCopy = this.cloneHighlightInfo(info);
        const isCompositeInfo = this.isCompositeHighlightInfo(infoCopy);
        this.storedHighlightDefinitions.set(id, {
            attrs: { ...attrs },
            info: infoCopy,
        });
        debugLog('hl_attr_define_store', { id, attrs, info: infoCopy });
        const linkResolved = this.applyHighlightDefinition(id, attrs, info, true);
        if (infoCopy) {
            const hiName = (infoCopy['hi_name'] as string) || '';
            const uiName = (infoCopy['ui_name'] as string) || '';
            this.updateCursorHighlightRegistration(id, hiName, uiName);
            const hasExplicitColor =
                attrs['foreground'] !== undefined ||
                attrs['background'] !== undefined ||
                attrs['special'] !== undefined;
            if ((hiName === 'Normal' || uiName === 'Normal') && id !== 0 && hasExplicitColor) {
                const normalHighlight = this.cloneHighlight(this.highlights.get(id));
                if (normalHighlight && normalHighlight.reverse !== true && !isCompositeInfo) {
                    this.updateDefaultHighlight(normalHighlight, false, infoCopy);
                    debugLog('hl_attr_define_normal_default', { sourceId: id, attrs, info: infoCopy });
                } else {
                    let reason = 'missing';
                    if (normalHighlight) {
                        if (normalHighlight.reverse === true) {
                            reason = 'reverse';
                        } else if (isCompositeInfo) {
                            reason = 'composite';
                        } else {
                            reason = 'unknown';
                        }
                    }
                    debugLog('hl_attr_define_normal_default_skip', {
                        sourceId: id,
                        reason,
                        attrs,
                        info: infoCopy,
                    });
                }
            }
        }
        if (id === 0) {
            const resolved = {
                ...this.buildDefaultHighlight(),
                ...(this.highlights.get(0) || {}),
            } as Action.CellHighlight;
            this.updateDefaultHighlight(resolved, false, infoCopy);
            this.resetHighlightCache(resolved);
        }
        if (linkResolved) {
            this.resolvePendingHighlightDefinitions();
        }
        debugLog('hl_attr_define', { id, highlight: this.highlights.get(id), info: infoCopy });
        this.scheduleHighlightRefresh(id);
    }

    private applyHighlightDefinition(
        id: number,
        attrs: Record<string, RPCValue>,
        info: Record<string, RPCValue> | undefined,
        allowPending: boolean,
    ): boolean {
        let highlight = this.cloneHighlight(this.highlights.get(0));
        let linkResolved = true;

        const linkName = info && typeof info === 'object' && !Array.isArray(info) ? (info['link'] as string) : undefined;
        if (linkName) {
            const linkedHighlight = this.getHighlightForGroup(linkName);
            if (linkedHighlight) {
                highlight = this.cloneHighlight(linkedHighlight);
                debugLog('hl_attr_define_link_resolved', { id, linkName, linkId: this.highlightGroups.get(linkName) ?? this.highlightGroupCache.get(linkName) });
            } else {
                debugLog('hl_attr_define_link_pending', { id, linkName });
                linkResolved = false;
            }
        }

        const fg = this.colorToCss(attrs['foreground']);
        const bg = this.colorToCss(attrs['background']);
        const sp = this.colorToCss(attrs['special']);
        if (fg) {
            highlight.fg = fg;
        }
        if (bg) {
            highlight.bg = bg;
        }
        if (sp) {
            highlight.sp = sp;
        }
        if (attrs['bold']) {
            highlight.bold = true;
        }
        if (attrs['italic']) {
            highlight.italic = true;
        }
        if (attrs['underline']) {
            highlight.underline = true;
        }
        if (attrs['undercurl']) {
            highlight.undercurl = true;
        }
        if (attrs['strikethrough']) {
            highlight.strikethrough = true;
        }
        if (attrs['reverse']) {
            highlight.reverse = true;
        }
        if (typeof attrs['blend'] === 'number') {
            highlight.blend = attrs['blend'] as number;
        }

        this.highlights.set(id, highlight);
        this.scheduleHighlightRefresh(id);
        if (!linkResolved) {
            if (allowPending) {
                this.pendingLinkedHighlights.set(id, { attrs, info });
                debugLog('hl_attr_define_pending_added', { id, linkName: linkName || null });
            }
            return false;
        }
        this.pendingLinkedHighlights.delete(id);
        debugLog('hl_attr_define_applied', { id, highlight });
        return true;
    }

    private getHighlightForGroup(name: string): Action.CellHighlight | undefined {
        const groupId = this.highlightGroups.get(name) ?? this.highlightGroupCache.get(name);
        if (groupId === undefined) {
            return undefined;
        }
        return this.highlights.get(groupId);
    }

    private resolvePendingHighlightDefinitions() {
        if (this.pendingLinkedHighlights.size === 0) {
            return;
        }
        debugLog('hl_attr_define_pending_resolve_start', {
            pendingIds: Array.from(this.pendingLinkedHighlights.keys()),
        });
        let madeProgress = true;
        while (madeProgress) {
            madeProgress = false;
            const entries = Array.from(this.pendingLinkedHighlights.entries());
            for (const [pendingId, payload] of entries) {
                if (this.applyHighlightDefinition(pendingId, payload.attrs, payload.info, false)) {
                    madeProgress = true;
                }
            }
        }
        debugLog('hl_attr_define_pending_resolve_complete', {
            remainingIds: Array.from(this.pendingLinkedHighlights.keys()),
        });
    }

    private updateCursorFromHighlight(row: number, col: number | null, highlightId?: number) {
        if (col !== null && col !== undefined && highlightId !== undefined) {
            const existing = this.cursorFromHighlight;
            const highlightKind = this.cursorHighlightKinds.get(highlightId) || 'other';
            if (!existing || existing.row !== row || existing.col !== col || existing.highlightId !== highlightId) {
                this.cursorFromHighlight = {
                    row,
                    col,
                    highlightId,
                    highlightKind,
                };
                debugLog('grid_cursor_from_highlight', { row, cursorCol: col, highlightId, highlightKind });
            }
        } else if (this.cursorFromHighlight && this.cursorFromHighlight.row === row) {
            this.cursorFromHighlight = null;
            debugLog('grid_cursor_highlight_cleared', { row });
        }
        this.syncCursorFromSources();
    }

    private syncCursorFromSources() {
        const target = this.determineCursorTarget();
        if (!target) {
            return;
        }
        const current = this.store.cursor;
        if (current && current.line === target.row && current.col === target.col) {
            return;
        }
        const usingHighlight =
            !!this.cursorFromHighlight && this.shouldUseHighlightCursor(this.cursorFromHighlight, this.cursorFromGrid);
        this.store.dispatcher.dispatch(Action.cursor(target.row, target.col));
        debugLog('cursor_sync', {
            source: usingHighlight ? 'highlight' : 'grid',
            target,
            highlight: this.cursorFromHighlight ? { row: this.cursorFromHighlight.row, col: this.cursorFromHighlight.col, highlightId: this.cursorFromHighlight.highlightId, highlightKind: this.cursorFromHighlight.highlightKind } : null,
            grid: this.cursorFromGrid,
        });
    }

    private determineCursorTarget(): { row: number; col: number } | null {
        const highlight = this.cursorFromHighlight;
        const grid = this.cursorFromGrid;
        if (highlight && this.shouldUseHighlightCursor(highlight, grid)) {
            return { row: highlight.row, col: highlight.col };
        }
        if (grid) {
            return grid;
        }
        if (highlight) {
            return { row: highlight.row, col: highlight.col };
        }
        return null;
    }

    private shouldUseHighlightCursor(
        highlight: CursorHighlightState,
        grid: { row: number; col: number } | null,
    ): boolean {
        if (!highlight) {
            return false;
        }
        if (!grid) {
            return true;
        }
        if (grid.row !== highlight.row) {
            return false;
        }
        if (highlight.highlightKind === 'terminal') {
            if (highlight.col === grid.col + 1) {
                return true;
            }
            return false;
        }
        return false;
    }

    private normalizeHighlightId(id: number): number {
        if (this.cursorHighlightIds.has(id)) {
            return 0;
        }
        return id;
    }

    private updateCursorHighlightRegistration(id: number, hiName?: string, uiName?: string) {
        const matches = (name?: string) =>
            typeof name === 'string' && NeovimProcess.CURSOR_HIGHLIGHT_NAMES.has(name);
        const classify = (name?: string): 'terminal' | 'normal' | undefined => {
            if (!name || typeof name !== 'string') {
                return undefined;
            }
            const normalized = name.toLowerCase();
            if (normalized === 'termcursor' || normalized === 'termcursornc') {
                return 'terminal';
            }
            if (normalized === 'cursor' || normalized === 'lcursor' || normalized === 'cursorim') {
                return 'normal';
            }
            return undefined;
        };
        const isCursor = matches(hiName) || matches(uiName);
        if (isCursor) {
            this.cursorHighlightIds.add(id);
            const kind = classify(hiName) || classify(uiName) || 'other';
            this.cursorHighlightKinds.set(id, kind);
        } else {
            this.cursorHighlightIds.delete(id);
            this.cursorHighlightKinds.delete(id);
        }
    }

    private updateGridState(row: number, colStart: number, cells: Action.GridCell[]) {
        if (!cells || cells.length === 0) {
            return;
        }
        let rowState = this.gridState.get(row);
        if (!rowState) {
            rowState = [];
            this.gridState.set(row, rowState);
        }
        const requiredLength = colStart + cells.length;
        if (rowState.length < requiredLength) {
            rowState.length = requiredLength;
        }
        for (let idx = 0; idx < cells.length; idx++) {
            const targetIndex = colStart + idx;
            const cell = cells[idx];
            rowState[targetIndex] = {
                text: cell.text ?? ' ',
                highlightId: cell.highlightId ?? 0,
            };
        }
    }

    private scheduleHighlightRefresh(id: number) {
        if (typeof id !== 'number') {
            return;
        }
        this.pendingHighlightRefresh.add(id);
        if (this.highlightRefreshScheduled) {
            return;
        }
        this.highlightRefreshScheduled = true;
        const trigger = () => {
            this.highlightRefreshScheduled = false;
            this.flushHighlightRefresh();
        };
        if (typeof queueMicrotask === 'function') {
            queueMicrotask(trigger);
        } else {
            setTimeout(trigger, 0);
        }
    }

    private flushHighlightRefresh() {
        if (this.pendingHighlightRefresh.size === 0) {
            return;
        }
        const highlightIds = new Set<number>(this.pendingHighlightRefresh);
        this.pendingHighlightRefresh.clear();
        for (const [row, rowState] of this.gridState.entries()) {
            if (!rowState) {
                continue;
            }
            let rangeStart = -1;
            for (let col = 0; col < rowState.length; col++) {
                const cellState = rowState[col];
                const affected = !!cellState && highlightIds.has(cellState.highlightId);
                if (affected) {
                    if (rangeStart === -1) {
                        rangeStart = col;
                    }
                } else if (rangeStart !== -1) {
                    this.flushGridRange(row, rowState, rangeStart, col);
                    rangeStart = -1;
                }
            }
            if (rangeStart !== -1) {
                this.flushGridRange(row, rowState, rangeStart, rowState.length);
            }
        }
    }

    private flushGridRange(row: number, rowState: GridStateCell[], start: number, end: number) {
        if (start >= end) {
            return;
        }
        const cells: Action.GridCell[] = [];
        for (let col = start; col < end; col++) {
            const cellState = rowState[col];
            if (!cellState) {
                continue;
            }
            const highlightId = cellState.highlightId ?? 0;
            const highlight = this.resolveHighlightAttributes(this.cloneHighlight(this.getHighlight(highlightId)));
            cells.push({
                text: cellState.text ?? ' ',
                highlight,
                highlightId,
            });
        }
        if (cells.length > 0) {
            this.store.dispatcher.dispatch(Action.gridLine(row, start, cells));
        }
    }

    private colorToCss(value: RPCValue): string | undefined {
        if (typeof value !== 'number' || value < 0) {
            return undefined;
        }
        const hex = value.toString(16).padStart(6, '0');
        return `#${hex}`;
    }

    private cssToNumber(color?: string): number | undefined {
        if (!color || typeof color !== 'string') {
            return undefined;
        }
        if (!color.startsWith('#') || color.length !== 7) {
            return undefined;
        }
        const parsed = parseInt(color.slice(1), 16);
        if (Number.isNaN(parsed)) {
            return undefined;
        }
        return parsed;
    }

    private buildDefaultHighlight(): Action.CellHighlight {
        return {
            fg: this.store.fg_color,
            bg: this.store.bg_color,
            sp: this.store.sp_color,
            bold: false,
            italic: false,
            underline: false,
            undercurl: false,
            strikethrough: false,
            reverse: false,
        };
    }

    private resetHighlightCache(defaultHighlight: Action.CellHighlight, _clearPending: boolean = false) {
        this.highlights.clear();
        this.highlights.set(0, defaultHighlight);
        this.highlightGroups.clear();
        for (const [name, id] of this.highlightGroupCache) {
            this.highlightGroups.set(name, id);
        }
        this.gridLastHighlight.clear();
        this.gridLastHighlight.set(1, 0);
        this.pendingLinkedHighlights.clear();
        this.pendingGridEvents = [];
        this.lineGridPrimed = false;
        this.normalHighlightReady = Boolean(defaultHighlight?.bg);
        this.highlightDefsReady = false;
        this.cursorHighlightIds.clear();
        this.cursorHighlightKinds.clear();
        this.cursorFromHighlight = null;
        this.cursorFromGrid = null;
        this.gridState.clear();
        this.pendingHighlightRefresh.clear();
        this.highlightRefreshScheduled = false;
        if (!this.everLineGridPrimed) {
            this.pendingGridEvents = [];
        }
        this.reapplyStoredHighlightDefinitions();
        debugLog('highlight_cache_reapply', {
            storedIds: Array.from(this.storedHighlightDefinitions.keys()),
        });
        debugLog('highlight_cache_reset', { defaultHighlight });
    }

    private reapplyStoredHighlightDefinitions() {
        if (this.storedHighlightDefinitions.size === 0) {
            return;
        }
        const ids = Array.from(this.storedHighlightDefinitions.keys()).sort((a, b) => a - b);
        for (const id of ids) {
            const payload = this.storedHighlightDefinitions.get(id);
            if (!payload) {
                continue;
            }
            debugLog('hl_attr_define_reapply', { id, attrs: payload.attrs, info: payload.info });
            const hiName = (payload.info && (payload.info['hi_name'] as string)) || '';
            const uiName = (payload.info && (payload.info['ui_name'] as string)) || '';
            this.updateCursorHighlightRegistration(id, hiName, uiName);
            this.applyHighlightDefinition(id, payload.attrs, payload.info, true);
        }
        this.resolvePendingHighlightDefinitions();
    }

    private requestNvim(nvim: NvimClient.Nvim, method: string, args: any[]): Promise<any> {
        return new Promise((resolve, reject) => {
            const session = (nvim as any)?._session;
            const decode = (nvim as any)?._decode;
            if (!session || typeof session.request !== 'function') {
                reject(new Error('Neovim session unavailable'));
                return;
            }
            session.request(method, args, (err: any, res: any) => {
                if (err) {
                    const message = Array.isArray(err) && err.length > 1 ? err[1] : err?.message || String(err);
                    reject(new Error(message));
                    return;
                }
                resolve(typeof decode === 'function' ? decode(res) : res);
            });
        });
    }

    private mergeHighlightAttributes(
        primary?: Record<string, RPCValue>,
        fallback?: Record<string, RPCValue>,
    ): Record<string, RPCValue> {
        const merged: Record<string, RPCValue> = {};
        if (fallback) {
            for (const key of Object.keys(fallback)) {
                merged[key] = fallback[key];
            }
        }
        if (primary) {
            for (const key of Object.keys(primary)) {
                merged[key] = primary[key];
            }
        }
        return merged;
    }

    private extractHighlightInfo(raw: RPCValue): Record<string, RPCValue> | undefined {
        if (!raw) {
            return undefined;
        }
        if (this.isPlainObject(raw)) {
            return { ...(raw as Record<string, RPCValue>) };
        }
        if (Array.isArray(raw)) {
            const plainEntries: Record<string, RPCValue>[] = [];
            for (const entry of raw) {
                if (this.isPlainObject(entry)) {
                    plainEntries.push(entry as Record<string, RPCValue>);
                }
            }
            if (plainEntries.length === 0) {
                return undefined;
            }
            const linkEntry = plainEntries.find(entry => entry['link']);
            const primary = linkEntry || plainEntries[0];
            const info: Record<string, RPCValue> = { ...primary };
            if (plainEntries.length > 1) {
                info['__sources'] = plainEntries.map(entry => ({ ...entry }));
            }
            return info;
        }
        return undefined;
    }

    private cloneHighlightInfo(info?: Record<string, RPCValue>): Record<string, RPCValue> | undefined {
        if (!info) {
            return undefined;
        }
        const clone: Record<string, RPCValue> = {};
        for (const key of Object.keys(info)) {
            const value = info[key];
            if (key === '__sources' && Array.isArray(value)) {
                clone[key] = (value as RPCValue[]).map(entry => {
                    if (this.isPlainObject(entry)) {
                        return { ...(entry as Record<string, RPCValue>) };
                    }
                    if (Array.isArray(entry)) {
                        return (entry as RPCValue[]).slice();
                    }
                    return entry;
                });
            } else if (this.isPlainObject(value)) {
                clone[key] = { ...(value as Record<string, RPCValue>) };
            } else if (Array.isArray(value)) {
                clone[key] = (value as RPCValue[]).slice();
            } else {
                clone[key] = value;
            }
        }
        return clone;
    }

    private isCompositeHighlightInfo(info?: Record<string, RPCValue>): boolean {
        if (!info) {
            return false;
        }
        const sources = info['__sources'] as RPCValue[] | undefined;
        return Array.isArray(sources) && sources.length > 1;
    }

    private isPlainObject(value: RPCValue): value is Record<string, RPCValue> {
        return typeof value === 'object' && value !== null && !Array.isArray(value);
    }

    private queueGridEvent(event: RPCValue[]): boolean {
        const name = event[0] as string;
        if (!this.extLineGridEnabled) {
            this.pendingGridEvents.push(event);
            return true;
        }
        if (!this.lineGridPrimed) {
            if (!this.everLineGridPrimed) {
                this.pendingGridEvents.push(event);
                this.inspectGridEvent(event);
                return true;
            }
            this.inspectGridEvent(event);
            if (name === 'grid_line' && this.normalHighlightReady) {
                this.lineGridPrimed = true;
                this.everLineGridPrimed = true;
                return false;
            }
            this.pendingGridEvents.push(event);
            return true;
        }
        return false;
    }

    private flushPendingGridEvents() {
        if (!this.normalHighlightReady && !this.highlightDefsReady) {
            return;
        }
        const hasGridLine = this.pendingGridEvents.some(ev => (ev[0] as string) === 'grid_line');
        if (!hasGridLine) {
            return;
        }
        this.lineGridPrimed = true;
        this.everLineGridPrimed = true;
        const events = this.pendingGridEvents;
        this.pendingGridEvents = [];
        for (const event of events) {
            const name = event[0] as string;
            switch (name) {
                case 'grid_line':
                    this.handleGridLine(event);
                    break;
                case 'grid_fill':
                    this.handleGridFill(event);
                    break;
                case 'grid_clear':
                    this.handleGridClear(event);
                    break;
                case 'grid_scroll':
                    this.handleGridScroll(event);
                    break;
                case 'grid_cursor_goto':
                    this.handleGridCursor(event);
                    break;
                case 'grid_resize':
                    this.handleGridResize(event);
                    break;
                default:
                    break;
            }
        }
    }


    private updateDefaultHighlight(
        source: Action.CellHighlight | undefined,
        provisional: boolean,
        info?: Record<string, RPCValue>,
    ) {
        if (!source || !source.bg) {
            return;
        }
        const existing = this.storedHighlightDefinitions.get(0);
        const existingProv = Boolean(existing?.info && (existing.info as any).__provisional);
        if (provisional && existing && !existingProv) {
            return;
        }
        const attrs: Record<string, RPCValue> = {};
        const fgNum = this.cssToNumber(source.fg);
        const bgNum = this.cssToNumber(source.bg);
        const spNum = this.cssToNumber(source.sp);
        if (fgNum !== undefined) {
            attrs['foreground'] = fgNum;
        }
        if (bgNum !== undefined) {
            attrs['background'] = bgNum;
        }
        if (spNum !== undefined) {
            attrs['special'] = spNum;
        }
        if (source.bold) {
            attrs['bold'] = true;
        }
        if (source.italic) {
            attrs['italic'] = true;
        }
        if (source.underline) {
            attrs['underline'] = true;
        }
        if (source.undercurl) {
            attrs['undercurl'] = true;
        }
        if (source.strikethrough) {
            attrs['strikethrough'] = true;
        }
        if (source.reverse) {
            attrs['reverse'] = true;
        }
        if (typeof source.blend === 'number') {
            attrs['blend'] = source.blend;
        }
        const infoToStore: Record<string, RPCValue> | undefined = provisional
            ? { __provisional: true }
            : info
            ? { ...info }
            : existingProv
            ? undefined
            : existing?.info;
        this.highlights.set(0, this.cloneHighlight(source));
        this.storedHighlightDefinitions.set(0, {
            attrs,
            info: infoToStore,
        });
        this.normalHighlightReady = true;
        this.highlightDefsReady = true;
        this.flushPendingGridEvents();
    }

    private inspectGridEvent(event: RPCValue[]) {
        if (!event || event.length < 2) {
            return;
        }
        const name = event[0] as string;
        if (name !== 'grid_line') {
            return;
        }
        for (let idx = 1; idx < event.length; idx++) {
            const segment = event[idx] as RPCValue[];
            if (!Array.isArray(segment) || segment.length < 5) {
                continue;
            }
            const cells = segment[4] as RPCValue[];
            if (!Array.isArray(cells)) {
                continue;
            }
            for (const cell of cells) {
                const cellArr = cell as RPCValue[];
                if (!Array.isArray(cellArr) || cellArr.length === 0) {
                    continue;
                }
                const hlId = cellArr[1] as number;
                if (typeof hlId !== 'number' || hlId === 0) {
                    continue;
                }
                const highlight = this.highlights.get(hlId);
                if (highlight) {
                    this.updateDefaultHighlight(highlight, true);
                }
            }
        }
    }
}
