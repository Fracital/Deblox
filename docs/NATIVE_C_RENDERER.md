# Native C11 Web Renderer (`deblox-native`)

`deblox-native` is Deblox's standalone pure-C11 web renderer foundation. It has zero
WebKit, Chromium, Electron, or JavaScript engine dependencies and compiles cleanly
with `-Wall -Wextra -Werror -Wstrict-prototypes` across desktop targets and `wasm32`.

## Reference Architecture (`KrunkNative`)

The pipeline mirrors `KrunkNative/client/src/html/engine/`:

| Stage | KrunkNative Reference | Deblox C11 Implementation |
| --- | --- | --- |
| DOM tree | `dom.c` / `dom.h` | `dbx_doc_parse_html()` in `engine/src/web_renderer/deblox_html.c` |
| CSS sheet & cascade | `css_sheet.c`, `css_cascade.c` | `dbx_doc_parse_css()`, `dbx_doc_compute_styles()` |
| Box layout | `layout_build.c`, `layout_block.c`, `layout_flex.c` | `dbx_doc_layout()` (block + flex row/column + gap/padding/margin) |
| Display list | `paint.c`, `paint_types.h` | `dbx_doc_emit_draw_list()` (`DBX_DRAW_RECT`, `DBX_DRAW_BORDER`, `DBX_DRAW_TEXT`, `DBX_DRAW_IMAGE`, `DBX_DRAW_CLIP`) |
| Native driver | `engine.c`, `ui_test.c` | `engine/src/web_renderer/deblox_native_main.c` |

## Current C11 Pipeline

```text
HTML bytes
  -> Arena-backed HTML5 tokenizer & DOM tree (void tags, comments, entities, raw <style>/<script>)
  -> CSS stylesheet parser & specificity cascade (#id, .class, tag, *, inline style="")
  -> Block and Flexbox layout pass (viewport_w x viewport_h -> positioned layout boxes)
  -> 2D draw-command list (RECT, BORDER, TEXT, IMAGE, CLIP)
```

### Supported Features

- HTML5 tokenizer: opening/closing/self-closing tags, void elements, comments,
  doctype declarations, raw `<style>` extraction, ignored `<script>` bodies,
  attribute parsing (`id`, `class`, `style`, `href`, `src`), and entity decoding
  (`&amp;`, `&lt;`, `&gt;`, `&quot;`, `&#39;`, `&apos;`, `&nbsp;`, numeric entities).
- CSS parser and cascade: tag, `.class`, `#id`, and `*` selectors, comma-separated
  selector lists, comment stripping, `@`-rule skipping, specificity ordering, and
  inline `style=""` overrides.
- Colors: `#rgb`, `#rrggbb`, `#rrggbbaa`, `rgb()`, `rgba()`, and basic named colors.
- Layout properties: `display` (`none`, `block`, `flex`, `inline`), `flex-direction`,
  `gap`, `width`, `height`, `padding`, `margin`, `border`, `background`, `color`,
  `font-size`.
- Draw commands: `DBX_DRAW_CLIP`, `DBX_DRAW_RECT`, `DBX_DRAW_BORDER`,
  `DBX_DRAW_TEXT`, `DBX_DRAW_IMAGE`.

## CLI Usage

```sh
make build-engine JOBS=3
make test-engine
./build/release/deblox-native --self-test
./build/release/deblox-native --render-html web/dist/home/index.html --width 1280 --height 720
```

Flags:
- `--version`: Print version, target triple, renderer mode, backend mode, and Wisp relay URL.
- `--self-test`: Parse a multi-element HTML+CSS fixture, assert cascade/layout geometry, and verify emitted draw commands.
- `--render-html <path>`: Run the full pipeline on an HTML file and print a JSON summary of DOM, CSS, layout, and draw-list counts.
- `--width <n>` / `--height <n>`: Viewport dimensions (default `1280` x `720`).
- `--wisp-relay <url>`: Wisp relay URL (default `https://anura.pro/`).
- `--backend-mode=serverless|custom`: Backend mode (default `serverless`).

## Remaining Layers for Full 1:1 Native Rendering Parity

1. **Windowing and GPU Rasterizer**: Submit the `dbx_draw_cmd` list through SDL3 +
   OpenGL/Vulkan (mirroring `KrunkNative`'s `gl_backend.c`).
2. **Font Shaping and Glyph Atlas**: Integrate FreeType glyph rasterization and
   line breaking (mirroring `text.c`) to replace heuristic character advance sizing.
3. **Image and SVG Decoding**: Add lazy image decoding, LRU cache, and SVG
   rasterization for `DBX_DRAW_IMAGE` commands.
4. **Expanded CSS & Layout**: Compound/descendant selectors, CSS Grid, inline flow,
   stacking contexts, clipping/overflow scrolling, and transitions/animations.
5. **Wisp/HTTP Transport & Events**: Fetch remote pages/assets over Wisp relay,
   wire mouse/keyboard hit testing against layout boxes, and dispatch native UI actions.
