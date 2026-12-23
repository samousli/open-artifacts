# Builder Script Specification — `build.mjs`

The detailed specification of the artifact build script.

---

## Location

```
skills/open-artifacts/constructor/build.mjs
```

Run directly with Node.js: no bundler, and no `package.json` in the constructor folder.

---

## Dependencies

| Package | Why | How it is loaded |
|-------|-------|------------------|
| `js-yaml` | Parses the YAML spec | `npm install -g js-yaml` or the project's `node_modules` |
| `marked` | Markdown → HTML for `body` fields | Same |
| `fs`, `path`, `url` | Built-in Node.js modules | — |
| `child_process` | Runs `oa push` | Built in |

> **Note:** if `js-yaml` or `marked` is not installed globally, `build.mjs` tries `require` from the nearest `node_modules` (walking up). If that fails it falls back to a built-in mini YAML parser, and Markdown is shown as plain text.

---

## CLI

```
Usage: node build.mjs <spec.yaml> [options]

Arguments:
  spec.yaml                Path to YAML specification file

Options:
  --out <file>             Output HTML file path (default: <spec-basename>.html)
  --push                   Push to Open Artifacts after build
  --share                  Create a share link after push (implies --push)
  --title <title>          Override artifact title for oa push
  --org <slug>             Override org for oa push
  --lifetime <duration>    Lifetime for oa push (e.g. 7d, 12h)
  --public                 Create public share link
  --password <pwd>         Create password-protected share link
  --themes-dir <path>      Path to themes directory (default: ./themes)
  --blocks-dir <path>      Path to blocks directory (default: ./blocks)
  --verbose                Print debug info
  --help                   Show this help
```

---

## How it runs

```
build.mjs <spec.yaml>
│
├─ 1. PARSE ARGS
│   └─ Reads argv, sets defaults
│
├─ 2. LOAD SPEC
│   ├─ fs.readFileSync(specPath)
│   └─ yaml.load(content) → spec object
│       Validation:
│         if spec.source: check that the file exists
│         if spec.blocks: check it is an array and every block.type is a string
│
├─ 3. RESOLVE PATHS
│   ├─ themesDir = args['--themes-dir'] || path.join(import.meta.dirname, 'themes')
│   ├─ blocksDir = args['--blocks-dir'] || path.join(import.meta.dirname, 'blocks')
│   └─ specDir  = path.dirname(path.resolve(specPath))  ← base for relative paths
│
├─ 4. PASSTHROUGH MODE (when spec.source is set)
│   ├─ mdPath = resolve(spec.source, relative to specDir)
│   ├─ rawMd  = fs.readFileSync(mdPath, 'utf8')
│   ├─ rawMd  = stripFrontmatter(rawMd)  ← strips ---...--- automatically
│   ├─ bodyHtml = `<article class="markdown-body">${marked.parse(rawMd)}</article>`
│   └─ Goes straight to step 7 (CSS is needed, CDN scripts are not)
│
├─ 5. LOAD CSS
│   ├─ defaultCss = fs.readFileSync(themesDir/default.css)
│   ├─ theme = spec.theme || 'default'
│   ├─ if theme !== 'default': themeCss = fs.readFileSync(themesDir/${theme}.css)
│   └─ combinedCss = defaultCss + '\n' + (themeCss || '')
│       + collectRawCss(spec.blocks)  ← CSS from raw blocks
│
├─ 6. COLLECT CDN SCRIPTS
│   ├─ Scans every block and works out which CDN scripts are needed
│   │   chart-bar | chart-line | chart-pie → Chart.js
│   │   mermaid-diagram → Mermaid.js
│   │   code-block → highlight.js (if there is at least one)
│   │   raw.cdn_scripts → added as given
│   ├─ The scan uses walkBlocks, so it reaches nested blocks at any depth
│   ├─ It also collects runtime modules (lightbox, slideshow, accordion, …); see "Runtime modules"
│   └─ Deduplicates (Chart.js is included once even with 3 charts)
│
├─ 7. RENDER BLOCKS
│   ├─ For each block in spec.blocks:
│   │   ├─ if block.type === 'markdown':
│   │   │   └─ html = `<div class="markdown-body ${block.class||''}">`
│   │   │            + marked.parse(block.content) + `</div>`
│   │   │
│   │   ├─ if block.type === 'markdown-file':
│   │   │   ├─ mdPath = resolve(block.path, relative to specDir)
│   │   │   ├─ rawMd  = fs.readFileSync(mdPath, 'utf8')
│   │   │   ├─ if block.strip_frontmatter !== false: rawMd = stripFrontmatter(rawMd)
│   │   │   └─ html = `<div class="markdown-body ${block.class||''}">`
│   │   │            + marked.parse(rawMd) + `</div>`
│   │   │
│   │   ├─ Otherwise:
│   │   │   ├─ templatePath = blocksDir/${block.type}.html
│   │   │   ├─ if !exists → throw Error(`Unknown block type: ${block.type}`)
│   │   │   ├─ template = fs.readFileSync(templatePath)
│   │   │   └─ html = renderTemplate(template, block)
│   │   │
│   │   ├─ html = injectRootAttrs(html, id/class/width/spacing/hide/span)  ← common fields
│   │   │
│   │   │
│   │   └─ Appends html to bodyParts[]
│   └─ bodyHtml = bodyParts.join('\n')
│
├─ 8. COLLECT INLINE SCRIPTS
│   └─ Scans raw blocks for a `scripts` field and joins them into one <script>
│
├─ 9. ASSEMBLE HTML
│   └─ Builds the final HTML from the skeleton:
│       <!doctype html>
│       <html lang="{lang}">
│       <head>
│         <meta charset="utf-8">
│         <meta name="viewport" ...>
│         <meta name="color-scheme" content="light dark">
│         <title>{title}</title>
│         {cdnScripts (in head, if needed before body)}
│         <style>{combinedCss}</style>
│       </head>
│       <body>
│         <main>
│           {bodyHtml}
│         </main>
│         {cdnScripts (at the end of body, for Chart.js/hljs)}
│         {inlineScripts}
│       </body>
│       </html>
│
├─ 10. WRITE OUTPUT
│   └─ fs.writeFileSync(outPath, html)
│       Prints: ✓ Built: output.html (14.2 KB)
│
└─ 11. PUSH (if --push or --share)
    ├─ child_process.execSync(`oa push ${outPath} --title "${title}" ${shareFlags}`)
    └─ Prints the URL from oa push's stdout
```

---

## Template engine

A small template engine built into build.mjs, with no external dependencies.

### Syntax

```
{{var}}          →  the field's value, HTML-escaped
{{{var}}}        →  the raw HTML value (not escaped)
{{#if cond}}...{{/if}}       →  conditional block
{{#each items}}...{{/each}}  →  loop; {{this.field}} is available inside
{{#color color}}             →  maps a color token to a CSS variable
```

### Example template `blocks/kpi-row.html`

```html
<section class="kpi-row" style="--cols: {{cols_or_auto}}">
  {{#each items}}
  <div class="kpi-tile">
    {{#if this.icon}}<span class="kpi-icon" aria-hidden="true">{{this.icon}}</span>{{/if}}
    <div class="kpi-label">{{this.label}}</div>
    <div class="kpi-value">{{this.value}}{{#if this.suffix}}<span class="kpi-suffix">{{this.suffix}}</span>{{/if}}</div>
    {{#if this.delta}}
    <div class="kpi-delta kpi-delta--{{this.trend}}">{{this.delta}}</div>
    {{/if}}
  </div>
  {{/each}}
</section>
```

### The renderTemplate function

```javascript
function renderTemplate(template, data) {
  let html = template;

  // {{{raw}}}: not escaped
  html = html.replace(/\{\{\{(\w[\w.]*)\}\}\}/g, (_, key) => get(data, key) ?? '');

  // {{#if cond}}...{{/if}}
  html = html.replace(/\{\{#if ([\w.]+)\}\}([\s\S]*?)\{\{\/if\}\}/g, (_, key, inner) =>
    get(data, key) ? inner : ''
  );

  // {{#each arr}}...{{/each}}
  html = html.replace(/\{\{#each (\w+)\}\}([\s\S]*?)\{\{\/each\}\}/g, (_, key, inner) => {
    const arr = get(data, key) ?? [];
    return arr.map(item => renderTemplate(inner, item)).join('');
  });

  // {{var}}: HTML-escaped
  html = html.replace(/\{\{([\w.]+)\}\}/g, (_, key) => escape(get(data, key) ?? ''));

  return html;
}

function escape(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function get(obj, path) {
  return path.split('.').reduce((o, k) => o?.[k], obj);
}
```

---

## Blocks with special handling

### `chart-*` blocks

Chart.js is initialised by an inline `<script>` rendered from the block's data:

```javascript
// Embedded in the chart-bar.html template
new Chart(document.getElementById('chart-{{id}}'), {
  type: 'bar',
  data: {
    labels: {{{labels_json}}},
    datasets: {{{datasets_json}}}
  },
  options: {{{options_json}}}
});
```

- `id` is generated as `chart-N` (N = position in the document)
- `datasets_json`: colours are mapped, `c1` → `getComputedStyle(root).getPropertyValue('--c1')`
- Chart.js reads the CSS variables with `getComputedStyle` in a `beforeInit` plugin, so dark mode works

### `mermaid-diagram` block

```html
<figure class="mermaid-figure">
  <div class="mermaid">
    {{{definition}}}
  </div>
  {{#if caption}}<figcaption>{{caption}}</figcaption>{{/if}}
</figure>
```

Mermaid.js is included once at the end of body and calls `mermaid.initialize({ startOnLoad: true })`.

### `text-section` block

The `body` field goes through `marked.parse()` at build time (not in the browser):

```javascript
// In renderTemplate, special handling for text-section
if (block.type === 'text-section' && block.body) {
  block._body_html = marked.parse(block.body);
}
```

The template uses `{{{_body_html}}}` (not escaped).

### `markdown` block

The simplest case: the content is already in the YAML, so no files are read:

```javascript
if (block.type === 'markdown') {
  const html = marked.parse(block.content ?? '');
  const cls = block.class ? ` ${block.class}` : '';
  return `<div class="markdown-body${cls}">\n${html}\n</div>`;
}
```

### `markdown-file` block

```javascript
if (block.type === 'markdown-file') {
  const mdPath = path.resolve(specDir, block.path);
  let rawMd = fs.readFileSync(mdPath, 'utf8');
  if (block.strip_frontmatter !== false) {
    rawMd = stripFrontmatter(rawMd);
  }
  const html = marked.parse(rawMd);
  const cls = block.class ? ` ${block.class}` : '';
  return `<div class="markdown-body${cls}">\n${html}\n</div>`;
}
```

### The `stripFrontmatter` function

Used in passthrough mode and in `markdown-file` blocks:

```javascript
function stripFrontmatter(md) {
  // Strips YAML frontmatter: the block between two "---" lines at the start of the file
  return md.replace(/^---[\s\S]*?^---\s*\n?/m, '').trimStart();
}
```

### `raw` block

```html
<!-- raw block CSS goes into a <style> in head -->
<!-- raw block scripts go into a <script> before </body> -->
<div class="raw-block">
  {{{html}}}
</div>
```

---

## Block tree, common fields, anchors and runtime (0.13)

### The generic block tree

Nesting is described by one table, `CHILD_SPEC` (in `build.mjs`). For each type it says where the child blocks are: the block's own arrays (`own`: `left`/`right` for `two-columns`, `blocks` for `section` / `grid` / `stack`) or `blocks` arrays inside `items` entries (`items`: `tabs`, `accordion`, `steps`, `slideshow`, `cards`).

```
CHILD_SPEC  →  childSlots(block)  →  walkBlocks(blocks, visit)
```

- `childSlots(b)` returns the slots `{ obj, key, label }` that hold a block's child arrays.
- `walkBlocks(blocks, visit)` walks the tree recursively in document order.
- These drive recursive normalisation and validation (`normalizeAndValidateBlock`, with error paths like `Block #3 (blocks) → Block #2`), the needs collector `collectNeeds`, and the reservation of explicit `id`s. There are no hand-written branches for `two-columns` / `tabs`: for a new container to work at any depth, add an entry to `CHILD_SPEC` and a template.
- Child blocks are rendered by `renderKids(list, ctx)`, which calls `renderBlockList` and passes the result through `shield`.

### Common fields and `injectRootAttrs`

`COMMON_FIELDS` (`id`, `class`, `width`, `spacing`, `hide`, `span`, `row_span`, `toc_label`, `toc_level`) is added to every type's `canonical`, so the validator does not report them as unknown. After rendering the template, `renderBlock` calls `rootAttrsFor(block)` (which collects the id, the `oa-w-*` / `oa-hide-*` / user classes, and an inline style for `spacing` and `span` / `row_span`) and `injectRootAttrs(html, attrs)`, which adds the attributes to the **first real tag** of the result. There are no wrappers, so existing selectors keep working. If the root tag already has its own `id` and the block sets a different one, an `<a class="oa-anchor" id="…">` is inserted before the block. The same mechanism works for `markdown` / `markdown-file`.

Exception: for `image`, `width` is the CSS width of the image itself, not an `oa-w-*` class.

### Anchor registry and the two-pass table of contents

Each build creates a `STATE` (`resetState(spec)` at the start of `main()`): the `uid(prefix)` counters (instead of separate `_chartIdx` / `_tabIdx`), the set of used ids, the `headings[]` registry, the list of `tocs[]` configurations, the set of runtime modules, and warnings.

1. **Reserve.** Before rendering, `walkBlocks` reserves every explicit `id` in the spec.
2. **Anchor assign.** Before rendering, `assignAnchor(block)` gives ids to the headings of `hero` (level 1), `text-section` and `section` (`level`) and to blocks with `toc_label` / `anchor.label`. `uniqueId` makes a slug (`slugify`: transliterates Cyrillic, keeps Latin letters, uses hyphens) and adds `-2`, `-3` on repeats. Markdown headings are handled by `addHeadingIds`, which sets `id` on `<h1>…<h6>` and registers them in `headings[]`.
3. **Placeholder.** On the first pass a `toc` block puts its configuration (`variant`, `include`, `min_level`, `depth`, `numbered`) into `STATE.tocs` and outputs a placeholder `<!--OA_TOC_LIST:n-->`.
4. **Fill.** After every block is rendered, `renderTocLists(bodyHtml)` replaces the placeholders with `<ol class="oa-toc__list">` lists, filtering the registry by the configuration (so a table of contents sees headings below it). For `sticky`, only entries at `min_level` are kept.
5. **Sidebar CSS.** If a `toc` has `variant: sidebar`, a media query with `min-width = main width + 2 × (240 + 24) px` is added to the CSS: the side column is pinned left of `main` only when there is room, otherwise it stays inline.

### Spec-level options

| Spec field | Effect |
|-----------|--------|
| `width: narrow\|normal\|wide\|<px>` | Width of the `main` column: 720 / 920 (default) / 1200 px, or a number; written to the `--oa-main-w` CSS variable (on `<main>` through `mainStyle`). An invalid value gives a warning and is ignored |
| `heading_links` (default `true`) | If `false`, the `anchors` runtime module adds no "#" links to headings |
| `back_to_top` (default `false`) | Outputs `<a class="oa-top" hidden>` after `<main>`; the `anchors` module shows it on scroll |
| `lang` | Language of the built-in labels (table of contents, slideshow, "Back to top") |

### Runtime modules

Block JS lives in `constructor/runtime/*.js`, not in the templates. Modules: `core` (`__oaReady`, `__oaReveal`: draws charts and Mermaid in panels that were just shown), `lightbox`, `slideshow`, `accordion`, `compare` (`image-compare`), `toc`, `anchors` ("#" and "back to top" links).

```
collectNeeds(blocks)  →  needs.runtime : Set<string>
        ↓  (+ 'anchors' when heading_links is on and there are headings, or with back_to_top)
loadRuntime(names, runtimeDir)  →  string[]   // order fixed by RUNTIME_ORDER; 'core' is always added
        ↓
inlineScripts = [...runtimeScripts, ...rawScripts]  →  one <script> before </body>
```

- `collectNeeds` (the successor of `collectCdnNeeds`) walks the tree with `walkBlocks` and returns the CDN flags (`chartjs`, `mermaid`, `hljs`), the CSS / scripts / CDN links from `raw`, and the set of runtime modules: `lightbox` for `zoomable` on `image`, `slideshow`, `cards` items and by default for `gallery`; `slideshow`, `accordion`, `compare` by block type; `toc` only for `sticky` / `sidebar`; `core` for `tabs`.
- Each module goes into the page once and only when needed: without `zoomable` there is no lightbox in the HTML. Each module is wrapped in a `/* oa-runtime: name */` comment and guarded against initialising twice.
- Modules use no external libraries and no network (CSP: inline scripts only).

### `shield` / `unshield` for child block HTML

The template engine scans its output again for `{{ … }}`. HTML already rendered by a child block or by Markdown (which may contain, say, `{{x}}` in a code block) goes through `shield` (`{{` → `{`, `}}` → `}`) when it is inserted into the parent template, and the finished template HTML goes back through `unshield` (`{` → `{{`). So braces from user content reach the page unchanged and are never read as template tags. Rule for new blocks: pass any finished HTML inserted into a template (`_*_html`) through `shield(…)` / `renderKids` / `mdb`, and output it with triple braces `{{{ }}}`.

### Other 0.13 changes

- `resolveImageSrc(src, specDir)` inlines a local file as a `data:` URI (image, gallery, slideshow, cards, quote, image-compare, section / cta backgrounds).
- `safeHref(href)` drops `javascript:`, `data:` and any scheme other than `http(s)`, `mailto:`, `tel:`; `linkAttrs(href, newTab)` adds `target="_blank" rel="noopener noreferrer"` to external `http(s)` links (the artifact lives in a sandboxed iframe).
- `sparklineSvg(values)` is the inline SVG for `spark` in `kpi-row` / `stats-grid`.
- Block type aliases: `BLOCK_TYPE_ALIASES` (a synonym → type map), plus `resolveLegacyType` for names whose meaning changed: `grid` with `items` and no `blocks` → `stats-grid`; `columns` → `grid` (with `blocks`) or `two-columns`; `section` with no `blocks` but with `body` / `text` → `text-section`.
- A block can define `warn(b)` for non-fatal warnings (for example, an `embed video` from another domain).

---

## Spec validation and error handling

`build.mjs` validates the spec before building:
1. **Model-friendly aliases**: common field synonyms are mapped automatically (for example `variant` → `kind`, `text` → `body`, `headers` → `columns`, `code` → `definition`).
2. **Empty-content check**: blocks with no meaningful content (for example an `alert` with no `body`/`text` and no `title`) are rejected with exit code 1, so empty badges are never published.
3. **Did you mean?**: for a misspelt property the builder computes the Levenshtein distance and suggests the right name.
4. **Strictness flags**:
   - `--strict`: treat any unknown property as a fatal error (exit 1).
   - `--lenient`: ignore validation errors and keep building.

| Situation | Behaviour |
|----------|-----------| 
| Spec file not found | `Error: spec file not found: path/to/spec.yaml` → exit 1 |
| Invalid YAML / JSON | `Error: YAML/JSON parse error: <message>` → exit 1 |
| Structural validation error (empty alert, missing required fields) | `❌ Spec validation failed: [Block #N]: ...` → exit 1 |
| Unknown block property | Warning + a "Did you mean?" suggestion (exit 1 in `--strict` mode) |
| Synonyms used (`variant` for `kind`, `text` for `body`) | Mapped to the canonical field automatically, logged as `ℹ Spec: auto-mapped N alias(es)` |
| `spec.source` file not found | `Error: source file not found: path/to/report.md` → exit 1 |
| `markdown-file` file not found | `Error: markdown-file not found: path/to/file.md (block #N)` → exit 1 |
| Unknown block type | `❌ Spec validation failed: Unknown block type "xyz"` + similar names suggested → exit 1 |
| Non-fatal block warning (`warn`, e.g. an `embed video` from another domain) | Listed under `⚠️ Spec warnings`; the build continues |
| Block template not found | `Error: Template not found: blocks/xyz.html` → exit 1 |
| `oa push` failed | Prints oa's stderr and exits 1 |
| `--share` without `--push` | Adds `--push` automatically |

---

## Integration with the `oa` CLI

```javascript
// Step 10: push + share
const titleFlag = title ? `--title "${title.replace(/"/g, '\\"')}"` : '';
const orgFlag = org ? `--org ${org}` : '';
const shareFlag = args['--share'] ? '--share' : '';
const publicFlag = args['--public'] ? '--public' : '';
const passwordFlag = args['--password'] ? `--password "${args['--password']}"` : '';
const lifetimeFlag = args['--lifetime'] ? `--lifetime ${args['--lifetime']}` : '';

const cmd = `oa push ${outPath} ${titleFlag} ${orgFlag} ${shareFlag} ${publicFlag} ${passwordFlag} ${lifetimeFlag}`;

const result = execSync(cmd, { encoding: 'utf8' });
console.log(result);
```

---

## Output artifact

The final HTML:
- Is fully self-contained (no external CSS files)
- Passes all of Open Artifacts' CSP rules (cdnjs/jsdelivr scripts only)
- Has dark mode through `@media (prefers-color-scheme: dark)`, with no JS toggle
- Is print-ready (rules in default.css)
- Is responsive from 400px
- Meets WCAG AA contrast

---

## Example of a full run by an agent

```bash
# 1. The agent writes a spec
cat > /tmp/q3-report.yaml << 'EOF'
title: "Q3 Revenue Report"
theme: data
blocks:
  - type: hero
    title: "Q3 Revenue Report"
    subtitle: "July – September 2026"
  - type: kpi-row
    items:
      - label: Revenue
        value: "$4.2M"
        delta: "+18%"
        trend: up
EOF

# 2. The agent runs the builder
node skills/open-artifacts/constructor/build.mjs /tmp/q3-report.yaml --share

# 3. The builder prints:
# ✓ Built: q3-report.html (8.4 KB)
# ✓ Pushed: artifact-id abc123
# Share URL: https://artifacts.example.com/s/xyz789 (mode: team)
```
