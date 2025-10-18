# WebGL renderer plan

## Current responsibilities
- `src/neovim/screen.ts` binds to store events (`put`, `clear-*`, `screen-scrolled`, `update-bg`) and uses a 2D canvas context to draw text cells, background rectangles, and scroll regions.
- `drawText` lays out per-cell glyphs, fills a background rect, then issues `fillText` for each cell; margin computed from `font_attr`.
- `drawBlock` is used for clearing regions and highlight background fills; coordinates are compute from `font_attr.draw_width/draw_height`.
- `scrollUp`/`scrollDown` use `ctx.drawImage` to copy pixel strips and then clear the newly exposed rows.
- `cursor.ts` creates a separate canvas; when redrawing it captures a cell from the screen canvas via `getImageData`, inverts the pixels, and blits them to the cursor canvas.

Any new renderer must keep:
- Event-driven API surface already used by `NeovimScreen` (`drawText`, `drawBlock`, `scroll`, `clearAll`, resize hooks).
- Font sizing + line height handling.
- Ability for the cursor logic to sample the rendered cell for inversion.

## Proposed architecture
1. **Renderer abstraction**: Introduce `Renderer` interface with methods `resize`, `changeFont`, `clearAll`, `clearEol`, `drawCells`, `drawBlock`, `scroll`, `captureCell(x, y, w, h)`, `present`. Provide a legacy `Canvas2DRenderer` matching current behaviour for fallback/testing.
2. **WebGL renderer implementation**:
   - Wrap the canvas element; request WebGL2 context (fallback to WebGL1). Manage device pixel ratio and viewport updates.
   - Maintain CPU-side cell grid: array of `{ glyph: string, fg: vec4, bg: vec4, underline: bool, undercurl: bool }` sized lines×cols.
   - On screen events, mutate the CPU grid and mark dirty rectangles.
   - Schedule GPU draws via `requestAnimationFrame` batching multiple store events in a single frame.
3. **Glyph atlas**:
   - Build atlas when font / dpi changes by rasterising required glyphs into an offscreen 2D canvas.
   - Start with ASCII printable range plus block characters that neovim sends (█ ░ ▒). Extend lazily: when an unseen glyph arrives, render into atlas space and update its UV in the glyph cache.
   - Store per-glyph metrics (advance, bearing) to align with current layout. For double-width glyphs, map to two cells storing same glyph id + half width flag.
4. **GPU pipeline**:
   - Upload atlas as a texture.
   - Use instanced quads, one instance per cell. Instance attributes: cell position, glyph id, fg colour, bg colour, decoration flags.
   - Vertex shader resolves grid position to clip-space coordinates. Fragment shader samples atlas for glyph alpha and mixes colours: first output background colour, then glyph colour (premultiply alpha).
   - Decorations: add another draw pass (or attributes) for underline/undercurl. Prototype can draw a simple underline via screen-space line in shader; undercurl can be approximated later.

## Event handling mapping
- `drawText(chars)` → iterate over `chars`, update CPU grid cells with glyph id + current highlight colours, mark dirty rect covering the range.
- `drawBlock(line, col, height, width, color)` → update background colour in cells (and reset glyph to space if needed), mark dirty rect.
- `scroll(cols_delta)` → copy rows within CPU grid (use `Array.copyWithin` for segments inside scroll region), fill vacated rows with blank cells. Mark affected rects dirty.
- `clearAll`/`clearEol` → CPU grid reset + mark dirty.
- `resize` → reallocate CPU grid, resize canvas and WebGL viewport, rebuild atlas if font size changed.
- `captureCell` → read back from CPU grid and render into a tiny 2D canvas, or render via WebGL `readPixels` into an `ImageData` for cursor. For the prototype we can blit through an offscreen 2D buffer that mirrors the latest draw (slower but keeps cursor working).

## Implementation phases
1. Introduce renderer abstraction and move existing 2D drawing code into `Canvas2DRenderer` without behaviour change.
2. Implement `WebGLRenderer` with:
   - Context setup, viewport management, simple shader program.
   - Glyph atlas builder for ASCII, storing UVs in a map.
   - CPU cell grid with dirty tracking.
   - Draw loop that, for now, redraws the entire screen each frame (optimize later).
3. Integrate with `NeovimScreen`: select renderer based on feature flag (Polymer attribute/constructor param). Ensure resize/font change path updates both store and renderer.
4. Hook cursor sampling to `captureCell`. Initially call `gl.readPixels` per redraw; later optimise with shared CPU staging buffer.
5. Test end-to-end within example app to confirm msgpack redraw compatibility and cursor behaviour. Measure performance on large grids.

## Open questions / follow-up
- Decoration rendering (undercurl) requires extra geometry; stub with underline first.
- Background transparency: decide whether to support alpha (current renderer disables alpha).
- Ligatures: atlas currently per codepoint; complex graphemes may need Harfbuzz shaping—defer until base renderer is stable.
- WebGL vs CanvasKit: keep API flexible so a future `SkiaRenderer` can implement the same interface if needed.
