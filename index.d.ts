import { EventEmitter } from 'events';
import { Nvim } from 'promised-neovim-client';
import cp = require('child_process');
import NvimClient = require('promised-neovim-client');
export declare type RPCValue = NvimClient.Buffer | NvimClient.Window | NvimClient.Tabpage | number | boolean | string | any[] | {
    [key: string]: any;
};

export interface DOM {
    [key: string]: Element;
}

export declare class Dispatcher<T> {
    register(callback: (payload: T) => void): string;
    unregister(id: string): void;
    dispatch(payload: T): void;
}

export interface HighlightSet {
    background?: number;
    bg?: string;
    bold?: boolean;
    fg?: string;
    special?: string;
    foreground?: number;
    italic?: boolean;
    reverse?: boolean;
    undercurl?: boolean;
    underline?: boolean;
}
export interface Region {
    top: number;
    left: number;
    right: number;
    bottom: number;
}
export interface CellHighlight {
    fg?: string;
    bg?: string;
    sp?: string;
    bold?: boolean;
    italic?: boolean;
    underline?: boolean;
    undercurl?: boolean;
    strikethrough?: boolean;
    reverse?: boolean;
    blend?: number;
}
export interface GridCell {
    text: string;
    highlight: CellHighlight;
}
export declare enum Kind {
    Bell = 0,
    BusyStart = 1,
    BusyStop = 2,
    ChangeCursorDrawDelay = 3,
    ClearAll = 4,
    ClearEOL = 5,
    CompositionStart = 6,
    CompositionEnd = 7,
    Cursor = 8,
    DisableMouse = 9,
    DisableAltKey = 10,
    DisableMetaKey = 11,
    DragEnd = 12,
    DragStart = 13,
    DragUpdate = 14,
    EnableMouse = 15,
    Highlight = 16,
    Input = 17,
    Mode = 18,
    PutText = 19,
    GridLine = 20,
    Resize = 21,
    ScrollScreen = 22,
    SetIcon = 23,
    SetScrollRegion = 24,
    SetTitle = 25,
    StartBlinkCursor = 26,
    StopBlinkCursor = 27,
    UpdateBG = 28,
    UpdateFG = 29,
    UpdateSP = 30,
    UpdateFontFace = 31,
    updateLineHeight = 32,
    UpdateFontPx = 33,
    UpdateFontSize = 34,
    UpdateScreenBounds = 35,
    UpdateScreenSize = 36,
    OptionSet = 37,
    WheelScroll = 38,
    FocusChanged = 39,
}
export interface ActionType {
    type: Kind;
    col?: number;
    color?: number;
    cols?: number;
    rows?: number;
    cells?: GridCell[];
    option?: string;
    value?: string | number | boolean | string[];
    delay?: number;
    disabled?: boolean;
    draw_width?: number;
    draw_height?: number;
    event?: MouseEvent | WheelEvent;
    focused?: boolean;
    font_face?: string;
    font_px?: number;
    height?: number;
    highlight?: HighlightSet;
    icon_path?: string;
    input?: string;
    line?: number;
    lines?: number;
    mode?: string;
    region?: Region;
    text?: string[][];
    title?: string;
    visual?: boolean;
    width?: number;
}
export declare function putText(text: string[][]): {
    type: Kind;
    text: string[][];
};
export declare function cursor(line: number, col: number): {
    type: Kind;
    line: number;
    col: number;
};
export declare function highlight(highlight: HighlightSet): {
    type: Kind;
    highlight: HighlightSet;
};
export declare function clearAll(): {
    type: Kind;
};
export declare function clearEndOfLine(): {
    type: Kind;
};
export declare function compositionStart(): {
    type: Kind;
};
export declare function compositionEnd(): {
    type: Kind;
};
export declare function resize(lines: number, cols: number): {
    type: Kind;
    lines: number;
    cols: number;
};
export declare function updateForeground(color: number): {
    type: Kind;
    color: number;
};
export declare function updateBackground(color: number): {
    type: Kind;
    color: number;
};
export declare function updateSpecialColor(color: number): {
    type: Kind;
    color: number;
};
export declare function gridLine(line: number, col: number, cells: GridCell[]): {
    type: Kind;
    line: number;
    col: number;
    cells: GridCell[];
};
export declare function optionSet(option: string, value: string | number | boolean | string[]): {
    type: Kind;
    option: string;
    value: string | number | boolean | string[];
};
export declare function changeMode(mode: string): {
    type: Kind;
    mode: string;
};
export declare function startBusy(): {
    type: Kind;
};
export declare function stopBusy(): {
    type: Kind;
};
export declare function updateFontSize(draw_width: number, draw_height: number, width: number, height: number): {
    type: Kind;
    draw_width: number;
    draw_height: number;
    width: number;
    height: number;
};
export declare function inputToNeovim(input: string): {
    type: Kind;
    input: string;
};
export declare function updateFontPx(font_px: number): {
    type: Kind;
    font_px: number;
};
export declare function updateFontFace(font_face: string): {
    type: Kind;
    font_face: string;
};
export declare function updateScreenSize(width: number, height: number): {
    type: Kind;
    width: number;
    height: number;
};
export declare function updateScreenBounds(lines: number, cols: number): {
    type: Kind;
    lines: number;
    cols: number;
};
export declare function enableMouse(): {
    type: Kind;
};
export declare function disableMouse(): {
    type: Kind;
};
export declare function dragStart(event: MouseEvent): {
    type: Kind;
    event: MouseEvent;
};
export declare function dragUpdate(event: MouseEvent): {
    type: Kind;
    event: MouseEvent;
};
export declare function dragEnd(event: MouseEvent): {
    type: Kind;
    event: MouseEvent;
};
export declare function bell(visual: boolean): {
    type: Kind;
    visual: boolean;
};
export declare function setTitle(title: string): {
    type: Kind;
    title: string;
};
export declare function setIcon(icon_path: string): {
    type: Kind;
    icon_path: string;
};
export declare function wheelScroll(event: WheelEvent): {
    type: Kind;
    event: WheelEvent;
};
export declare function scrollScreen(rows: number, cols: number): {
    type: Kind;
    rows: number;
    cols: number;
};
export declare function setScrollRegion(region: Region): {
    type: Kind;
    region: Region;
};
export declare function notifyFocusChanged(focused: boolean): {
    type: Kind;
    focused: boolean;
};
export declare function disableAltKey(disabled: boolean): {
    type: Kind;
    disabled: boolean;
};
export declare function disableMetaKey(disabled: boolean): {
    type: Kind;
    disabled: boolean;
};
export declare function changeCursorDrawDelay(delay: number): {
    type: Kind;
    delay: number;
};
export declare function startBlinkCursor(): {
    type: Kind;
};
export declare function stopBlinkCursor(): {
    type: Kind;
};

export interface CellSampler {
    getImageData(x: number, y: number, width: number, height: number): ImageData;
}
export class NeovimCursor {
    constructor(store: NeovimStore, sampler: CellSampler);
    updateSize(): void;
    redraw(): void;
    onModeChanged(): void;
    updateCursorPos(): void;
}

export class NeovimInput {
    element: HTMLInputElement;
    ime_running: boolean;
    static shouldHandleModifier(event: KeyboardEvent): boolean;
    static getVimSpecialChar(code: number, shift: boolean): string;
    constructor(store: NeovimStore);
    startComposition(event: Event): void;
    endComposition(event: Event): void;
    focus(): void;
    onInsertControlChar(event: KeyboardEvent): void;
    inputToNeovim(input: string, event: Event): void;
    onInsertNormalChar(event: KeyboardEvent): void;
}

export class NeovimProcess {
    command: string;
    argv: string[];
    neovim_process: cp.ChildProcess;
    client: NvimClient.Nvim;
    started: boolean;
    constructor(store: NeovimStore, command: string, argv: string[]);
    attach(lines: number, columns: number): Promise<void>;
    onRequested(method: string, args: RPCValue[], response: RPCValue): void;
    onNotified(method: string, args: RPCValue[]): void;
    onDisconnected(): void;
    finalize(): Promise<void>;
}

export class ScreenDrag {
    line: number;
    col: number;
    static buildInputOf(e: MouseEvent, type: string, line: number, col: number): string;
    constructor(store: NeovimStore);
    start(down_event: MouseEvent): string;
    drag(move_event: MouseEvent): string;
    end(up_event: MouseEvent): string;
}

export class ScreenWheel {
    x: number;
    y: number;
    shift: boolean;
    ctrl: boolean;
    constructor(store: NeovimStore);
    handleEvent(e: WheelEvent): string;
}

export interface ScreenOptions {
    renderer?: 'canvas2d' | 'webgl';
}
export class NeovimScreen {
    canvas: HTMLCanvasElement;
    ctx: CanvasRenderingContext2D | null;
    cursor: NeovimCursor;
    input: NeovimInput;
    constructor(store: NeovimStore, canvas: HTMLCanvasElement, options?: ScreenOptions);
    wheel(e: WheelEvent): void;
    mouseDown(e: MouseEvent): void;
    mouseUp(e: MouseEvent): void;
    mouseMove(e: MouseEvent): void;
    resizeWithPixels(width_px: number, height_px: number): void;
    resize(lines: number, cols: number): void;
    changeFontSize(specified_px: number): void;
    changeLineHeight(new_value: number): void;
    scroll(cols_delta: number): void;
    focus(): void;
    clearAll(): void;
    clearEol(): void;
    convertPositionToLocation(line: number, col: number): {
        x: number;
        y: number;
    };
    convertLocationToPosition(x: number, y: number): {
        line: number;
        col: number;
    };
    checkShouldResize(): void;
}

export interface Size {
    lines: number;
    cols: number;
    width: number;
    height: number;
}
export interface Cursor {
    line: number;
    col: number;
}
export interface FontAttributes {
    fg: string;
    bg: string;
    sp: string;
    bold: boolean;
    italic: boolean;
    underline: boolean;
    undercurl: boolean;
    draw_width: number;
    draw_height: number;
    width: number;
    height: number;
    face: string;
    specified_px: number;
}
export declare type DispatcherType = Dispatcher<ActionType>;
export class NeovimStore extends EventEmitter {
    blink_cursor: boolean;
    cursor_blink_interval: number;
    cursor_draw_delay: number;
    dispatch_token: string;
    size: Size;
    focused: boolean;
    font_attr: FontAttributes;
    line_height: number;
    fg_color: string;
    bg_color: string;
    cursor: Cursor;
    mode: string;
    busy: boolean;
    mouse_enabled: boolean;
    dragging: ScreenDrag;
    title: string;
    icon_path: string;
    wheel_scrolling: ScreenWheel;
    scroll_region: Region;
    dispatcher: Dispatcher<ActionType>;
}

export class Neovim extends EventEmitter {
    process: NeovimProcess;
    screen: NeovimScreen;
    store: NeovimStore;
    constructor(
        dom: DOM,
        command: string,
        argv: string[],
        font: string,
        font_size: number,
        line_height: number,
        disable_alt_key: boolean,
        disable_meta_key: boolean,
        draw_delay: number,
        blink_cursor: boolean,
        window_title: string,
        screenOptions?: ScreenOptions,
    );
    attachCanvas(width: number, height: number, canvas: HTMLCanvasElement, options?: ScreenOptions): void;
    quit(): void;
    getClient(): Nvim;
    focus(): void;
    setArgv(argv: string[]): Promise<void>;
}

export class NeovimElement extends HTMLElement {
    disableAltKey: boolean;
    drawDelay: number;
    editor: Neovim;
    width: number;
    height: number;
    fontSize: number;
    font: string;
    lineHeight: number;
    noBlinkCursor: boolean;
    windowTitle: string;
    nvimCmd: string;
    argv: string[];
    renderer: 'canvas2d' | 'webgl';
    onProcessAttached: () => void;
    onQuit: () => void;
    onError: (err: Error) => void;
}
