# Blocks Specification

The detailed specification of every constructor block.  
Format: fields → types → defaults → YAML example → expected HTML output (described).

---

## Conventions

- Fields marked `*` are **required**
- Types: `string`, `number`, `boolean`, `enum(a|b|c)`, `Block[]` (nested blocks), `Item[]`
- `color` is one of `accent | pos | neg | warn | c1…c6 | muted` and maps to a CSS variable
- **Model-friendly aliases**: the constructor accepts field synonyms that LLMs tend to use (for example `variant` for `kind`, `text`/`content` for `body`, `headers` for `columns`, `code` for `definition`, `title` for `heading`). `build.mjs` validates the schema and normalises the synonyms automatically.

---

## Common fields

**Every** block accepts these fields. The builder applies them to the block's root element (no wrapper is added, so existing CSS selectors keep working). For `markdown` / `markdown-file` they go on `<div class="markdown-body">`.

| Field | Type | Default | Description |
|------|-----|--------|----------|
| `id` | string | automatic for headings | The block's anchor: `href: "#id"` works in any `href` (cards, buttons, toc). Explicit `id`s are reserved first, so generated ids never collide with them |
| `class` | string | — | Extra CSS classes (letters, digits, `_`, `-`) |
| `width` | enum(narrow\|normal\|wide\|full) | — | Block width relative to the page column (`oa-w-*` classes); `full` spans the whole window. **For `image`, `width` stays a CSS width** (`"80%"`, `"320px"`) |
| `spacing` | `{top, bottom}` or one value | — | The block's outer margins: a token `sp-1…sp-8` or a CSS length; a number = px. One value sets both top and bottom. The keys `mt` / `mb` also work |
| `hide` | enum(mobile\|desktop\|print) or a list | — | Hides the block on mobile / desktop / in print (`oa-hide-*` classes) |
| `span` | number | 1 | How many columns the block spans inside a `grid` |
| `row_span` | number | 1 | How many rows the block spans inside a `grid` |
| `toc_label` | string | — | Puts the block in the table of contents (`toc`) under this label, even without a heading |
| `toc_level` | number | 2 | The block's level in the table of contents when `toc_label` is set |

```yaml
- type: alert
  id: risks
  class: my-callout
  width: wide
  spacing: { top: sp-6, bottom: sp-3 }
  hide: print
  toc_label: "Risks"
  kind: warning
  body: "Not shown in the printed version."
```

Automatic anchors: the headings of `hero` (level 1), `text-section` and `section` (by `level`) and every Markdown heading (`markdown`, `markdown-file`) get an `id` from a transliterated slug of the heading (Cyrillic `Выручка Q3` → `vyruchka-q3`). Repeats get a `-2`, `-3` suffix. If the template's root element already has its own `id` and the block sets a different one, an invisible `<a class="oa-anchor" id="…">` is inserted before the block.

---

## Nesting

Blocks that hold other blocks nest **to any depth**: `section`, `grid`, `stack`, `two-columns` (`left` / `right`), and `items[].blocks` in `tabs`, `accordion`, `steps`, `slideshow` and `cards`. Rules:

- Validation is recursive; an error message gives the path, like `Block #3 (blocks) → Block #2`.
- Chart.js, Mermaid and highlight.js are included once per page, however many charts sit inside tabs and accordions.
- Charts and diagrams in hidden panels (a tab, a closed accordion, a slide not on screen) are drawn when shown.
- The old rule "no `two-columns` inside `two-columns`" no longer applies.

```yaml
- type: section
  title: "Summary"
  blocks:
    - type: grid
      cols: 2
      blocks:
        - type: cards
          items:
            - title: "Detail"
              blocks:
                - type: accordion
                  items:
                    - title: "Chart"
                      blocks:
                        - { type: chart-bar, labels: [A, B], datasets: [{ label: X, data: [1, 2] }] }
```

---

## `hero`

The page's heading banner. Usually the first block.

| Field | Type | Default | Description |
|------|-----|--------|----------|
| `title` * | string | — | Main heading (H1) |
| `subtitle` | string | — | Subtitle / description |
| `badge` | string | — | A small label to the right of the heading |
| `badge_color` | color | `accent` | Badge colour |
| `align` | enum(left\|center) | `left` | Text alignment |
| `meta` | string | — | Small text under the heading (date, author) |

```yaml
- type: hero
  title: "Q3 Revenue Report"
  subtitle: "Performance summary for July – September 2026"
  badge: "Final"
  meta: "Generated 2026-09-18"
```

---

## `kpi-row`

A horizontal row of KPI tiles. Adapts to the screen width (auto-fit grid).

| Field | Type | Default | Description |
|------|-----|--------|----------|
| `items` * | Item[] | — | The tiles |
| `cols` | number | auto | Maximum number of columns (1–6) |

**Item fields:**

| Field | Type | Default | Description |
|------|-----|--------|----------|
| `label` * | string | — | Metric name |
| `value` * | string | — | Value (a string; the agent formats it) |
| `delta` | string | — | Change (+18%, −3 pts) |
| `trend` | enum(up\|down\|neutral) | neutral | Trend direction → colour |
| `suffix` | string | — | Unit (shown small next to the value) |
| `icon` | string | — | A Unicode emoji or symbol (💰, 👤) |
| `spark` | number[] | — | A sparkline: inline SVG built at build time without Chart.js; needs at least 2 numbers |

```yaml
- type: kpi-row
  items:
    - label: Revenue
      value: "$4.2M"
      delta: "+18%"
      trend: up
      icon: "💰"
    - label: Customers
      value: "1 240"
      delta: "−3%"
      trend: down
```

---

## `stats-grid`

A grid of stat cards, like kpi-row but with a different emphasis (large numbers, icons).

| Field | Type | Default | Description |
|------|-----|--------|----------|
| `items` * | Item[] | — | The cards |
| `cols` | number | 3 | Number of columns |

**Item fields:** `label`, `value`, `icon`, `color` (accent for the number), `spark` (number[], at least 2 numbers: an inline SVG sparkline)

```yaml
- type: stats-grid
  cols: 4
  items:
    - label: "Uptime"
      value: "99.98%"
      icon: "⬆️"
      color: pos
    - label: "Incidents"
      value: "2"
      icon: "⚠️"
      color: warn
```

---

## `table`

An HTML table, with optional JS sorting (no external libraries).

| Field | Type | Default | Description |
|------|-----|--------|----------|
| `columns` * | string[] | — | Column headings |
| `rows` * | string[][] | — | Data rows |
| `caption` | string | — | Table caption (above it) |
| `sortable` | boolean | false | Sort by clicking a heading (JS) |
| `striped` | boolean | true | Alternating row shading |
| `compact` | boolean | false | Tighter padding |
| `highlight_col` | number | — | Index of a column to highlight (0-based) |

```yaml
- type: table
  caption: "Top accounts by ARR"
  sortable: true
  columns: ["Account", "ARR", "Growth", "Status"]
  rows:
    - ["Acme Corp", "$420k", "+22%", "Active"]
    - ["Globex", "$380k", "+11%", "Active"]
    - ["Initech", "$210k", "−4%", "At risk"]
```

---

## `chart-bar`

A bar chart (Chart.js UMD from cdnjs).

| Field | Type | Default | Description |
|------|-----|--------|----------|
| `title` | string | — | Chart title |
| `labels` * | string[] | — | X-axis labels |
| `datasets` * | Dataset[] | — | One or more datasets |
| `height` | number | 300 | Canvas height in px |
| `stacked` | boolean | false | Stacked bars |
| `horizontal` | boolean | false | Horizontal bars |
| `monochrome` | boolean | false | By default a single dataset is coloured per bar from the palette (`--c1…--c6`); `true`, or an explicit `color` on the dataset, keeps one colour |

**Dataset fields:** `label`, `data` (number[]), `color` (maps to --c1…--c6)

```yaml
- type: chart-bar
  title: "Monthly Revenue ($k)"
  labels: ["Jul", "Aug", "Sep"]
  datasets:
    - label: "2026"
      data: [1200, 1500, 1500]
      color: c1
    - label: "2025"
      data: [980, 1100, 1320]
      color: c2
```

---

## `chart-line`

A line chart (Chart.js UMD).

| Field | Type | Default | Description |
|------|-----|--------|----------|
| `title` | string | — | Title |
| `labels` * | string[] | — | X axis |
| `datasets` * | Dataset[] | — | Datasets |
| `height` | number | 300 | Canvas height |
| `fill` | boolean | false | Fill under the line |
| `tension` | number | 0.3 | Line smoothing (0–1) |
| `monochrome` | boolean | false | By default a single dataset is coloured per segment and point from the palette; `true`, or an explicit `color`, keeps one colour |
| `y_min` | number | — | Y-axis minimum |
| `y_max` | number | — | Y-axis maximum |

```yaml
- type: chart-line
  title: "DAU trend"
  fill: true
  labels: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
  datasets:
    - label: "Users"
      data: [4200, 4800, 5100, 4900, 5400, 3100, 2900]
```

---

## `chart-pie`

A pie or doughnut chart (Chart.js UMD).

| Field | Type | Default | Description |
|------|-----|--------|----------|
| `title` | string | — | Title |
| `labels` * | string[] | — | Segments |
| `data` * | number[] | — | Values |
| `donut` | boolean | false | Doughnut variant |
| `height` | number | 280 | Canvas height |

```yaml
- type: chart-pie
  title: "Revenue by segment"
  donut: true
  labels: ["Enterprise", "Mid-market", "SMB"]
  data: [58, 27, 15]
```

---

## `mermaid-diagram`

Embeds a Mermaid diagram with `mermaid.js` UMD (cdnjs/jsdelivr; served by the instance when rendered on the server).

| Field | Type | Default | Description |
|------|-----|--------|----------|
| `definition` * | string | — | Mermaid source (multiline YAML `\|`) |
| `caption` | string | — | Caption under the diagram |

```yaml
- type: mermaid-diagram
  caption: "Service architecture"
  definition: |
    graph LR
      A[Client] --> B[API Gateway]
      B --> C[Auth Service]
      B --> D[Data Service]
      D --> E[(Database)]
```

---

## `text-section`

A section with a heading and text. The body supports Markdown (converted at build time with `marked`).

| Field | Type | Default | Description |
|------|-----|--------|----------|
| `heading` | string | — | Section heading |
| `level` | number (1–4) | 2 | Heading level (h2, h3…) |
| `body` * | string | — | Text (Markdown) |
| `lead` | boolean | false | Larger first paragraph (lead paragraph) |

```yaml
- type: text-section
  heading: "Key Takeaways"
  body: |
    Revenue grew **18% QoQ** driven by enterprise expansion.

    - Three new Fortune 500 logos
    - Average deal size increased to **$340k**

    > Churn remained flat at 1.2% monthly.
```

---

## `markdown`

**Ready-made Markdown, directly in the YAML.** Use it when you already have written Markdown (a report, an analysis, a README) and want it as one block of the artifact, next to other blocks (KPIs, tables and so on).

Unlike `text-section` there is no separate heading field: the content carries its own headings. All standard Markdown works: h1–h6, lists, tables, quotes, code, bold, italic.

| Field | Type | Default | Description |
|------|-----|--------|----------|
| `content` * | string | — | Markdown text (multiline YAML `\|`) |
| `class` | string | — | Extra CSS class on the wrapper (for styling through `raw.css`) |

```yaml
- type: markdown
  content: |
    ## Summary

    This quarter we achieved **record revenue** of $4.2M, representing an 18% increase QoQ.

    ### Key drivers

    | Driver | Impact |
    |--------|--------|
    | Enterprise expansion | +$420k ARR |
    | New logos (3) | +$180k ARR |
    | Price increase | +$95k ARR |

    > All figures are preliminary pending final reconciliation on Oct 5.

    For detailed breakdown see the [appendix](#appendix).
```

> **When to use `markdown` and when `text-section`:**  
> - `text-section`: you have a separate heading and a short text  
> - `markdown`: you already have a Markdown document or a part of one with its own headings

---

## `markdown-file`

**Loads a whole Markdown file from disk.** The main block for large finished reports: the agent writes a Markdown file and refers to it from the spec, with no copying into the YAML.

| Field | Type | Default | Description |
|------|-----|--------|----------|
| `path` * | string | — | Path to the Markdown file (absolute, or relative to spec.yaml) |
| `strip_frontmatter` | boolean | true | Remove YAML frontmatter (`---…---`) before rendering |
| `class` | string | — | Extra CSS class on the wrapper |

```yaml
- type: markdown-file
  path: /tmp/q3-analysis-report.md
  strip_frontmatter: true
```

```yaml
# A path relative to spec.yaml works too:
- type: markdown-file
  path: ./reports/q3-analysis.md
```

> **Typical agent workflow:**
> 1. The agent writes the report to `/tmp/report.md`
> 2. Writes a minimal `spec.yaml` with one `markdown-file` block (optionally with a hero/kpi above it)
> 3. Runs `build.mjs spec.yaml --share`

**A combined spec example**: KPIs at the top, the full Markdown report below:

```yaml
title: "Q3 Full Report"
layout: document

blocks:
  - type: hero
    title: "Q3 Analysis Report"
    subtitle: "July – September 2026"
    badge: "Preliminary"
    meta: "Generated 2026-09-18"

  - type: kpi-row
    items:
      - label: Revenue
        value: "$4.2M"
        delta: "+18%"
        trend: up
      - label: Churn
        value: "1.2%"
        delta: "0%"
        trend: neutral

  - type: divider
    label: "Full Report"

  - type: markdown-file
    path: /tmp/q3-analysis.md
    strip_frontmatter: true
```

---

## Passthrough mode (no `blocks`)

If the agent needs to publish **a whole Markdown file as the artifact**, with no blocks above it, use a top-level `source` field in the spec instead of `blocks`:

```yaml
title: "Q3 Analysis Report"
layout: document
lang: en
source: /tmp/q3-analysis.md   # path to the Markdown file; no blocks needed
```

This is the shortest option for a finished report. The builder reads the file, renders it with `marked` and wraps it in HTML with the `document` layout (or any other). YAML frontmatter is removed automatically.

---



## `alert`

A warning / note / success block. It needs at least one of `body` (or `text`) or `title` (otherwise the alert has no content).

| Field | Type | Default | Aliases (synonyms) | Description |
|------|-----|--------|-------------------|----------|
| `kind` | enum(info\|warning\|error\|success) | info | `variant`, `type`, `status`, `severity` | Kind (also accepts `warn` → `warning`, `danger` → `error`) |
| `title` | string | — | `heading`, `header` | Title |
| `body` | string | — | `text`, `content`, `message`, `description` | Text (Markdown) |
| `icon` | string | automatic | — | A custom icon/emoji (default: ℹ️, ⚠️, ❌, ✅) |

```yaml
- type: alert
  kind: warning # or variant: warning
  title: "Data lag"
  body: "Figures for Sep 30 may shift by up to 2% once invoices are reconciled." # or text: "..."
```

---

## `code-block`

A code block with syntax highlighting (highlight.js UMD from cdnjs, included once and only when the document has at least one `code-block`).

| Field | Type | Default | Description |
|------|-----|--------|----------|
| `lang` | string | plaintext | Language to highlight |
| `code` * | string | — | The code (multiline YAML `\|`) |
| `caption` | string | — | Caption under the block |
| `line_numbers` | boolean | false | Show line numbers |

```yaml
- type: code-block
  lang: python
  caption: "Churn prediction model"
  code: |
    def predict_churn(features):
        return model.predict_proba(features)[:, 1]
```

---

## `image`

An image from a URL, a `data:` URI or a local file (inlined as base64 automatically).

| Field | Type | Default | Description |
|------|-----|--------|----------|
| `src` * | string | — | A URL, data:image/... or a local path (inlined as base64 automatically) |
| `alt` | string | `caption` / file name | Alt text (accessibility) |
| `title` | string | — | A heading **above** the image (it used to be a synonym of `caption`) |
| `caption` | string (Markdown) | — | Caption under the image; supports inline Markdown |
| `credit` | string | — | Source / author, in small type in the caption |
| `link` | string | — | Makes the image a link (`https://…`, `#anchor`); alias `href`. External links open in a new tab |
| `width` | string | 100% | **A CSS width** (px, %, auto); not the common `width` field of other blocks |
| `height` | string/number | — | Height (a number = px); `fit` applies with it |
| `aspect` | string | — | Proportions: `"16:9"`, `"4/3"`, `1.5` |
| `fit` | enum(cover\|contain) | cover | How the image fits when `aspect` / `height` is set |
| `align` | enum(left\|center\|right) | center | Alignment |
| `float` | enum(left\|right) | — | Text wraps around it on desktop; without `width` it takes 45% |
| `zoomable` | boolean | false | Opens full screen on click (lightbox) |
| `group` | string | — | Lightbox group name: images with the same `group` page with arrows like a gallery |
| `rounded` | boolean | true | `false` for square corners |
| `border` | boolean | false | Border |
| `shadow` | boolean | false | Shadow |
| `lazy` | boolean | true | Lazy loading (`loading="lazy"`) |

> **Changed in 0.13.0:** `title` is no longer a synonym of `caption`. If you set a caption with `title` before, rename the field to `caption`.

**Lightbox** (shared by `image`, `gallery`, `slideshow`, `cards`): page through the group with on-screen arrows, the ← / → keys or a swipe; caption and a "3 / 12" counter; clicking the image zooms 2× with drag-to-pan; Esc or a click on the backdrop closes it. The module is included only when the page has at least one `zoomable`.

```yaml
- type: image
  src: "https://example.com/af/token123"
  alt: "Q3 revenue trend chart"
  title: "Revenue trend"
  caption: "Source: *Salesforce export*, 2026-09-15"
  credit: "Finance team"
  width: "80%"
  aspect: "16:9"
  zoomable: true
  group: report
  shadow: true
```

---

## `two-columns`

A two-column layout. Each column is a list of blocks (of any type, nested containers included). A special case of `grid` with two columns, kept as its own type for compatibility.

| Field | Type | Default | Description |
|------|-----|--------|----------|
| `left` * | Block[] | — | Blocks in the left column |
| `right` * | Block[] | — | Blocks in the right column |
| `ratio` | string | 1:1 | Proportion (1:2, 2:3, etc.) |
| `gap` | number | 24 | Gap between the columns (px) |
| `breakpoint` | number | 640 | Width (px) below which it becomes one column |

```yaml
- type: two-columns
  ratio: 2:1
  left:
    - type: text-section
      heading: "Analysis"
      body: "Details here..."
  right:
    - type: kpi-row
      items:
        - label: "Score"
          value: "8.4"
```

---

## `tabs`

Switchable tabs (the JS is built into the template, with no external dependencies).

| Field | Type | Default | Description |
|------|-----|--------|----------|
| `items` * | TabItem[] | — | The tabs |
| `default` | number | 0 | Index of the tab open by default |

**TabItem fields:**
- `label` * — string: the tab's name
- `blocks` * — Block[]: the tab's content (any blocks, nested containers included)

```yaml
- type: tabs
  items:
    - label: "Overview"
      blocks:
        - type: text-section
          body: "Summary of Q3 results..."
    - label: "Details"
      blocks:
        - type: table
          columns: ["Month", "Revenue"]
          rows: [["Jul", "$1.2M"], ["Aug", "$1.5M"]]
```

---

## `timeline`

A vertical timeline of events.

| Field | Type | Default | Description |
|------|-----|--------|----------|
| `items` * | TimelineItem[] | — | The events |

**TimelineItem fields:**
- `date` * — string: a date or time label
- `title` * — string: the event's title
- `body` — string: description (Markdown)
- `status` — enum(done\|active\|pending): the dot's icon/colour

```yaml
- type: timeline
  items:
    - date: "2026-07-01"
      title: "Q3 kickoff"
      status: done
      body: "Targets set: $4M revenue, 1200 customers."
    - date: "2026-09-30"
      title: "Q3 close"
      status: done
      body: "Achieved **$4.2M**, 1240 customers."
```

---

## `progress-bars`

A set of horizontal progress bars.

| Field | Type | Default | Description |
|------|-----|--------|----------|
| `items` * | ProgressItem[] | — | The bars |

**ProgressItem fields:**
- `label` * — string
- `value` * — number
- `max` — number (default: 100)
- `color` — color (default: accent)
- `show_value` — boolean (default: true): show the number on the right

```yaml
- type: progress-bars
  items:
    - label: "Enterprise"
      value: 58
      color: c1
    - label: "Mid-market"
      value: 27
      color: c2
    - label: "SMB"
      value: 15
      color: c3
```

---

## `cards`

A grid of cards: title, text, image, badge, tags, buttons, link and nested blocks. Replaces `list-cards`; the type `list-cards` (and `card`) remains a working alias of the same block, so old spec files build unchanged.

| Field | Type | Default | Description |
|------|-----|--------|----------|
| `items` * | CardItem[] | — | The cards |
| `cols` | number | 3 | Number of columns |
| `variant` | enum(elevated\|outline\|flat\|accent) | elevated | Card style |
| `layout` | enum(grid\|list\|scroll) | grid | A grid, a vertical list or a horizontal strip |
| `equal_height` | boolean | false | Make the cards the same height |
| `image_aspect` | string | — | Proportions of the card images (`"16:9"`) |
| `align` | enum(left\|center\|right) | left | Text alignment |

**CardItem fields:**

| Field | Type | Description |
|------|-----|----------|
| `title` * | string | Title |
| `subtitle` | string | Subtitle |
| `body` | string (Markdown) | Text |
| `image` | string | A URL or a local file (inlined) |
| `image_position` | enum(top\|left\|background) | Where the image goes (default `top`) |
| `image_alt` | string | Alt text (default: `title`) |
| `zoomable` | boolean | Open the image in the lightbox |
| `icon` | string | Emoji / symbol |
| `badge`, `badge_color` | string, color | Badge (default colour `accent`) |
| `tags` | string[] | Tags |
| `meta` | string | A small line (date, author) |
| `href` | string | Link. Without `link_label`, `buttons` and `blocks` the whole card is clickable |
| `link_label` | string | Text of a separate link at the bottom (default "Open") |
| `new_tab` | boolean | Force a new tab (external `http(s)` links always open in a new one) |
| `buttons` | Button[] | Buttons (same format as the `buttons` block) |
| `footer` | string | Card footer |
| `color` | color | Colour of the accent strip |
| `blocks` | Block[] | Nested content |

```yaml
- type: cards
  cols: 3
  variant: outline
  equal_height: true
  items:
    - title: "API Gateway"
      icon: "🔌"
      badge: "v2.4"
      body: "Handles **12k req/s** at peak."
      tags: [edge, go]
      href: "#gateway"
    - title: "Auth Service"
      image: "./auth.png"
      image_position: top
      badge: "Healthy"
      badge_color: pos
      body: "Zero incidents this quarter."
      buttons:
        - { label: "Runbook", href: "https://example.com/runbook" }
```

---

## `badge-row`

A horizontal row of badges/tags.

| Field | Type | Default | Description |
|------|-----|--------|----------|
| `items` * | BadgeItem[] | — | The badges |
| `align` | enum(left\|center\|right) | left | Alignment |

**BadgeItem fields:**
- `label` * — string
- `color` — color (default: accent)

```yaml
- type: badge-row
  align: center
  items:
    - label: "Python"
      color: c1
    - label: "React"
      color: c2
    - label: "PostgreSQL"
      color: c3
```

---

## `divider`

A horizontal divider line.

| Field | Type | Default | Description |
|------|-----|--------|----------|
| `label` | string | — | Text in the middle of the divider |

```yaml
- type: divider
  label: "Appendix"
```

---

## `spacer`

Empty vertical space.

| Field | Type | Default | Description |
|------|-----|--------|----------|
| `size` | string | sp-5 (24px) | A CSS value or an sp token (sp-1…sp-8) |

```yaml
- type: spacer
  size: sp-7
```

---

## `section`

A container with an optional header (eyebrow, title, subtitle) and any nested blocks. Type aliases: `container`, `wrapper`. The title gets an automatic `id` and appears in the table of contents. A `section` with `body` / `text` and no `blocks` is still read as `text-section`.

| Field | Type | Default | Description |
|------|-----|--------|----------|
| `blocks` * | Block[] | — | Nested blocks (aliases: `items`, `children`, `content`) |
| `title` | string | — | Section title |
| `subtitle` | string | — | Subtitle |
| `eyebrow` | string | — | A label above the title |
| `level` | number | 2 | Heading level (1–6), also its level in the table of contents |
| `background` | enum(none\|surface\|accent-soft\|gradient) or an image | none | Background; any other value is a URL or a local file used as `background-image` |
| `padding` | string/number | — | Inner padding: an `sp-*` token or a CSS length (a number = px) |
| `border` | boolean | false | Border |
| `align` | enum(left\|center\|right) | left | Alignment of the header text |

```yaml
- type: section
  eyebrow: "Part 2"
  title: "Results"
  subtitle: "The quarter's key figures"
  background: surface
  padding: sp-6
  width: full
  blocks:
    - type: kpi-row
      items: [{ label: Revenue, value: "$4.2M" }]
```

---

## `grid`

A grid of nested blocks. A special case: `two-columns` is a two-column grid with `left` / `right`, and it stays a separate, unchanged block. The type `columns` with `blocks` is read as `grid`, without `blocks` as `two-columns`; `grid` with `items` and no `blocks` still means `stats-grid`.

| Field | Type | Default | Description |
|------|-----|--------|----------|
| `blocks` * | Block[] | — | The grid cells (aliases: `items`, `children`, `content`) |
| `cols` | number \| string | auto | A column count, a track string (`"2fr 1fr"`, `"200px 1fr"`) or `auto` (columns by `min`) |
| `min` | string/number | 240px | Minimum column width with `cols: auto` |
| `gap` | string/number | — | Gap (`sp-*` or a CSS length) |
| `align` | enum(start\|center\|end\|stretch) | — | Vertical alignment of the cells |
| `cols_mobile` | number | 1 | Number of columns on narrow screens |

Child blocks control their placement with the common fields `span` (columns) and `row_span` (rows).

```yaml
- type: grid
  cols: "2fr 1fr"
  gap: sp-4
  blocks:
    - { type: chart-line, labels: [Q1, Q2], datasets: [{ label: Sales, data: [3, 5] }], span: 1, row_span: 2 }
    - { type: kpi-row, items: [{ label: NPS, value: "62" }] }
    - { type: alert, kind: info, body: "Two blocks on the right." }
```

---

## `stack`

A flex container: a row or column of nested blocks. Type aliases: `row`, `flex`.

| Field | Type | Default | Description |
|------|-----|--------|----------|
| `blocks` * | Block[] | — | Nested blocks |
| `direction` | enum(row\|column) | column | Direction (synonyms: `horizontal`, `vertical`) |
| `gap` | string/number | — | Gap |
| `align` | enum(start\|center\|end\|stretch\|baseline) | — | `align-items` |
| `justify` | enum(start\|center\|end\|between\|around) | — | `justify-content` |
| `wrap` | boolean | true | `false`: don't wrap items, and don't fold a `row` into a column on mobile |
| `fill` | boolean | false | Child blocks share the width equally |

```yaml
- type: stack
  direction: row
  gap: sp-3
  align: center
  justify: between
  blocks:
    - { type: badge-row, items: [Beta, Internal] }
    - { type: buttons, items: [{ label: "Open", href: "#details" }] }
```

---

## `anchor`

An invisible jump target, for an anchor where there is no heading.

| Field | Type | Default | Description |
|------|-----|--------|----------|
| `id` * | string | — | Identifier (aliases: `name`, `target`) |
| `label` | string | — | If set, the anchor appears in the table of contents under this label |

```yaml
- type: anchor
  id: pricing
  label: "Pricing"
```

---

## `toc`

A table of contents built from the page's headings and/or marked blocks. Type aliases: `contents`, `table-of-contents`. Built in two passes: a placeholder stays where the block is and is replaced by the list after the whole page renders, so the table of contents sees headings that come after it.

| Field | Type | Default | Description |
|------|-----|--------|----------|
| `title` | string | "Contents" (localised by `spec.lang`) | Title of the table of contents; an empty string means no title |
| `variant` | enum(inline\|sticky\|sidebar) | inline | `inline`: a plain list; `sticky`: a sticky bar at the top with the top-level entries; `sidebar`: a side column next to `main` on wide screens, inline on narrow ones |
| `min_level` | number | 2 | Lowest heading level listed |
| `depth` | number | 3 | Highest heading level listed |
| `numbered` | boolean | false | Numbering (1, 1.1, …) |
| `include` | enum(headings\|blocks\|both) | headings | `headings`: automatic headings (hero, text-section, section, Markdown); `blocks`: blocks with `toc_label` and `anchor`s with a `label`; `both`: all of them |

`sticky` and `sidebar` add a small script that highlights the current section while scrolling and scrolls smoothly. `sidebar` works best with the spec-level `width: wide`.

```yaml
- type: toc
  variant: sidebar
  numbered: true
  depth: 3
  include: both
```

Spec-level options that affect navigation (at the spec root, next to `title` and `theme`):

| Field | Type | Default | Description |
|------|-----|--------|----------|
| `heading_links` | boolean | true | A "#" link on hover over any heading with an `id` |
| `back_to_top` | boolean | false | A floating "back to top" button |
| `width` | enum(narrow\|normal\|wide) or px | normal | Page column width: 720 / 920 / 1200 px, or a number of px |
| `specVersion` | integer | 1 | Spec format version. Any value other than 1 is a validation error. The server (`kind: spec`) compiles the spec at view time |

---

## `gallery`

An image gallery. Local files are inlined as base64. A click opens the lightbox, which pages through the whole gallery.

| Field | Type | Default | Description |
|------|-----|--------|----------|
| `items` * | GalleryItem[] | — | Images (a plain list of URL strings works; aliases: `images`, `photos`) |
| `layout` | enum(grid\|masonry\|strip) | grid | `masonry`: columns at natural height; `strip`: a horizontal strip with scroll-snap |
| `cols` | number | 3 | Number of columns |
| `aspect` | string | 4:3 | Cell proportions (not set by default for `masonry`) |
| `fit` | enum(cover\|contain) | cover | How images fit the cell |
| `gap` | string/number | — | Gap |
| `captions` | enum(below\|overlay\|hover\|none) | below | Where captions show |
| `zoomable` | boolean | true | Lightbox; all items form one group |
| `max_visible` | number | — | Show N items and fold the rest into a "+N" tile that opens the lightbox |

**GalleryItem fields:** `src` * (or `url`, `path`, `image`), `alt`, `title`, `caption`, `link` (a link instead of the lightbox; works with `zoomable: false`).

```yaml
- type: gallery
  layout: masonry
  cols: 3
  captions: hover
  max_visible: 6
  items:
    - { src: "./shots/a.jpg", title: "Lobby", caption: "View from the entrance" }
    - { src: "./shots/b.jpg" }
    - { src: "https://example.com/af/xyz", alt: "Facade" }
```

---

## `slideshow`

A slideshow / carousel. A slide is either an image or any `blocks`. Controls: arrows, dots / thumbnails, the keyboard (← / →), swipe. With `prefers-reduced-motion: reduce`, autoplay is off and animations are shortened. Type aliases: `carousel`, `slider`, `slides`.

| Field | Type | Default | Description |
|------|-----|--------|----------|
| `items` * | SlideItem[] | — | The slides (aliases: `slides`, `images`; a list of URL strings works) |
| `effect` | enum(slide\|fade) | slide | How slides change |
| `nav` | enum(dots\|thumbs\|counter\|none) | dots | Navigation |
| `arrows` | boolean | true | Arrows |
| `autoplay` | number \| true | — | Interval in ms (`true` = 5000); adds a pause button; stops on hover and focus |
| `loop` | boolean | true | Loop |
| `per_view` | number (1–4) | 1 | How many slides show at once (always 1 for `fade`) |
| `aspect` | string | 16:9 for images | Slide proportions |
| `fit` | enum(cover\|contain) | cover | How images fit |
| `captions` | enum(overlay\|below) | overlay | Where captions go |
| `zoomable` | boolean | false | Open images in the lightbox |
| `label` | string | "Slideshow" | The carousel's aria-label |

**SlideItem fields:** `src`, `alt`, `title`, `caption` (inline Markdown) for an image slide; or `blocks` (Block[]) for a slide with any content.

```yaml
- type: slideshow
  effect: fade
  nav: thumbs
  autoplay: 6000
  aspect: "16:9"
  zoomable: true
  items:
    - { src: "./slides/1.jpg", caption: "Before" }
    - { src: "./slides/2.jpg", caption: "After" }
    - title: "Result"
      blocks:
        - { type: kpi-row, items: [{ label: "Growth", value: "+18%" }] }
```

---

## `image-compare`

A before / after comparison with a slider. The slider moves with the mouse, touch and keyboard (a slider with `aria` markup). Type aliases: `before-after`, `image-comparison`.

| Field | Type | Default | Description |
|------|-----|--------|----------|
| `before` * | string | — | The "before" image (URL or local file) |
| `after` * | string | — | The "after" image |
| `before_label` | string | "Before" (localised) | Left label (an empty string hides it) |
| `after_label` | string | "After" (localised) | Right label |
| `start` | number | 50 | Starting slider position, % |
| `aspect` | string | 16:9 | Proportions |
| `caption` | string (Markdown) | — | Caption under the block |

```yaml
- type: image-compare
  before: "./old.png"
  after: "./new.png"
  start: 40
  caption: "Login form redesign"
```

---

## `accordion`

Collapsible sections built on native `<details>` / `<summary>`: they work without JS and print fully open. The JS module only draws charts and diagrams inside a section when it opens. Type aliases: `faq`, `collapse`, `collapsible`, `details`.

| Field | Type | Default | Description |
|------|-----|--------|----------|
| `items` * | AccItem[] | — | The sections |
| `multiple` | boolean | true | `false` (or `single: true`): at most one section open |
| `default_open` | enum(first\|all\|none) | none | Which sections start open |
| `variant` | enum(bordered\|separated\|minimal) | bordered | Style |

**AccItem fields:** `title` * (aliases: `question`, `label`), `body` (Markdown; alias `answer`), `blocks` (Block[]), `open` (boolean, overrides `default_open`), `icon`, `badge`. `body` and `blocks` can be used together.

```yaml
- type: accordion
  single: true
  default_open: first
  variant: separated
  items:
    - title: "How do I get access?"
      body: "Ask in **#access**."
    - title: "Flow diagram"
      icon: "🧭"
      blocks:
        - type: mermaid-diagram
          definition: "graph LR; A-->B"
```

---

## `steps`

Step-by-step instructions with emphasis on the numbers (unlike `timeline`, no dates). Type aliases: `howto`, `instructions`.

| Field | Type | Default | Description |
|------|-----|--------|----------|
| `items` * | StepItem[] | — | The steps |
| `variant` | enum(vertical\|horizontal) | vertical | Layout |
| `numbered` | boolean | true | Numbers in the markers (`false`: dots) |

**StepItem fields:** `title` *, `body` (Markdown), `blocks` (Block[]), `status` (`done` | `active` | `pending`; `done` shows a check mark in the marker).

```yaml
- type: steps
  items:
    - title: "Install the CLI"
      body: "`npm i -g oa`"
      status: done
    - title: "Sign in"
      body: "Run `oa login`."
    - title: "Publish"
      blocks:
        - { type: code-block, lang: bash, code: "oa push report.html" }
```

---

## `quote`

A quote or testimonial. For several, put `quote` blocks in a `grid`. Type aliases: `testimonial`, `pullquote`, `blockquote`.

| Field | Type | Default | Description |
|------|-----|--------|----------|
| `text` * | string (Markdown) | — | The quote (aliases: `quote`, `body`) |
| `author` | string | — | Author |
| `role` | string | — | Role / company |
| `avatar` | string | — | Author picture (URL or local file) |
| `source` | string | — | Source name |
| `href` | string | — | Link to the source |
| `variant` | enum(plain\|card\|large) | plain | Style |

```yaml
- type: quote
  variant: card
  text: "A report that used to take two days to put together is now ready in an hour."
  author: "Anna T."
  role: "Head of analytics"
```

---

## `compare`

A comparison of two sides, A and B. Type aliases: `comparison`, `vs`.

| Field | Type | Default | Description |
|------|-----|--------|----------|
| `left` * | Side | — | Left side (aliases: `a`, `before`, `pros`) |
| `right` * | Side | — | Right side (aliases: `b`, `after`, `cons`) |
| `variant` | enum(vs\|pros-cons\|before-after) | vs | Default tones: `vs`, both neutral; `pros-cons`, `pos` / `neg`; `before-after`, `neutral` / `pos` |

**Side fields:** `title`, `badge`, `tone` (`pos` | `neg` | `neutral`, overrides the variant's tone), `items` (string[], inline Markdown; markers ✓ / ✗ / •) or `body` (Markdown).

```yaml
- type: compare
  variant: pros-cons
  left:
    title: "Pros"
    items: ["Fast build", "One output file"]
  right:
    title: "Cons"
    items: ["No iframes"]
```

---

## `feature-matrix`

A feature matrix: features in rows, plans or products in columns. Type aliases: `matrix`, `features`.

| Field | Type | Default | Description |
|------|-----|--------|----------|
| `columns` * | (string \| Col)[] | — | Columns. Col: `name`, `sub`, `badge` |
| `rows` * | Row[] | — | Rows |
| `highlight_col` | number \| string | — | Highlighted column (0-based index or name) |
| `note` | string | — | A note under the table (a row's own `note` is set on the Row) |
| `caption` | string | — | Table title |

**Row fields:** `feature` * (the feature's name), `values` (one per column), `note`; or `{ group: "Name" }` for a group subheading row. Values: `true` / `false` (or `yes` / `no`) show as ✓ and ✗; empty, `-` or `—` show a dash; anything else is inline Markdown. A row can also be an array `[feature, v1, v2, …]`.

```yaml
- type: feature-matrix
  columns: [Free, { name: Pro, badge: "Popular" }, Team]
  highlight_col: Pro
  rows:
    - { group: "Publishing" }
    - { feature: "Public links", values: [true, true, true] }
    - { feature: "Password on a link", values: [false, true, true] }
    - { feature: "Retention", values: ["7 days", "90 days", "unlimited"] }
```

---

## `buttons`

A row of buttons. Type aliases: `button`, `cta-row`, `button-row`. Links: `https://…` (new tab), `#anchor`, `mailto:`, `tel:`; `javascript:` and `data:` are dropped, and a button with no allowed `href` is drawn as static.

| Field | Type | Default | Description |
|------|-----|--------|----------|
| `items` * | Button[] | — | The buttons (a list of label strings works) |
| `align` | enum(left\|center\|right) | left | Row alignment |
| `size` | string | — | Size (for example `sm`, `lg`; class `oa-buttons--<size>`) |

**Button fields:** `label` *, `href`, `variant` (`primary` | `secondary` | `ghost` | `link`; by default the first is `primary` and the rest `secondary`), `icon`, `new_tab` (boolean; external links open in a new tab by default).

```yaml
- type: buttons
  align: center
  items:
    - { label: "Open the dashboard", href: "https://example.com/dash", icon: "↗" }
    - { label: "Go to the section", href: "#details", variant: ghost }
```

---

## `cta`

A call-to-action banner. Type alias: `banner`.

| Field | Type | Default | Description |
|------|-----|--------|----------|
| `title` * | string | — | Title |
| `body` | string (Markdown) | — | Text |
| `buttons` | Button[] | — | Buttons (same format as `buttons`) |
| `background` | enum(accent\|surface\|accent-soft\|gradient) or an image | accent | Background |
| `align` | enum(left\|center\|right) | left | Alignment |

```yaml
- type: cta
  title: "Ready to start?"
  body: "Publish your first artifact in a minute."
  align: center
  buttons:
    - { label: "Start", href: "https://example.com/start" }
```

---

## `embed`

A video, or a link card for external material. Type alias: `video`. **iframes are not possible**: the viewer's CSP (`default-src 'none'`, no `frame-src`) blocks every embedded page (YouTube, Vimeo, Loom, Figma). See "CSP limits for media".

| Field | Type | Default | Description |
|------|-----|--------|----------|
| `src` * | string | — | For `video`, the file URL (`/af/…` on this instance); for `link`, the page address |
| `kind` | enum(video\|link) | automatic | If unset: `video` for `.mp4 / .webm / .mov / .m4v / .ogv`, otherwise `link` |
| `title` | string | the provider | Card title (`link`) |
| `caption` | string (Markdown) | — | Caption |
| `poster` | string | — | Video poster (URL or local file) |
| `thumbnail` | string | — | Preview for a `link` card; filled in automatically for YouTube (`i.ytimg.com`) |
| `provider` | string | automatic | Service name (YouTube, or the domain) |
| `aspect` | string | 16:9 | Proportions |
| `autoplay`, `loop`, `muted` | boolean | false | `<video>` flags (`autoplay` turns on `muted`) |

`kind: video` works only with files on this instance's domain (`/af/…`): local files are not inlined, and another domain is blocked by `media-src`, which the builder warns about. `kind: link` draws a card with a preview and a Play button; the link opens in a new tab.

```yaml
- type: embed
  kind: link
  src: "https://www.youtube.com/watch?v=dQw4w9WgXcQ"
  title: "Product demo"
  caption: "Opens on YouTube"

- type: embed
  kind: video
  src: "https://artifacts.example.com/af/abc123"
  poster: "./poster.jpg"
```

---

## `definition-list`

A glossary and key-value pairs. Type aliases: `glossary`, `key-value`, `facts`, `dl`. Instead of an `items` list, a plain mapping `Term: definition` works.

| Field | Type | Default | Description |
|------|-----|--------|----------|
| `items` * | DefItem[] \| mapping | — | The terms |
| `layout` | enum(stacked\|inline\|grid) | stacked | Term above the definition / on one line / in two columns |

**DefItem fields:** `term` * (aliases: `key`, `name`, `label`), `definition` (inline Markdown; aliases: `value`, `description`, `body`).

```yaml
- type: definition-list
  layout: inline
  items:
    ARR: "Annual recurring revenue"
    Churn: "Share of customers lost in the period"
```

---

## `checklist`

A task list with states and overall progress. Type aliases: `todo`, `tasks`.

| Field | Type | Default | Description |
|------|-----|--------|----------|
| `items` * | CheckItem[] | — | The items (strings work: `"[x] done"`, `"[ ] to do"`) |
| `summary` | boolean | false | A "7 / 10" counter and a progress bar (`skip` items are not counted) |
| `title` | string | — | List title |

**CheckItem fields:** `label` *, `status` (`done` | `todo` | `blocked` | `skip`) or `checked` (boolean; `true` = `done`), `note`.

```yaml
- type: checklist
  title: "Before release"
  summary: true
  items:
    - { label: "Tests green", status: done }
    - { label: "Update the CHANGELOG", status: todo, note: "by Friday" }
    - { label: "DB migration", status: blocked }
```

---

## `raw`

**The general escape hatch.** Use it when no other block fits.

| Field | Type | Default | Description |
|------|-----|--------|----------|
| `html` | string | — | Any HTML (multiline `\|`) |
| `css` | string | — | Extra CSS (goes into a `<style>` in head) |
| `scripts` | string | — | JS code (goes into a `<script>` at the end of body) |
| `cdn_scripts` | string[] | — | CDN script URLs (UMD, cdnjs/jsdelivr) |

```yaml
- type: raw
  css: |
    .my-custom { background: var(--surface-2); border-radius: var(--radius); padding: var(--sp-4); }
  html: |
    <div class="my-custom">
      <h3>Custom layout</h3>
      <p>Any HTML can go here, using the theme's CSS tokens.</p>
    </div>
  scripts: |
    document.querySelector('.my-custom').addEventListener('click', () => {
      console.log('clicked');
    });
```

> **Important:** the theme's CSS variables (`--bg`, `--surface`, `--accent`, etc.) are available in raw blocks; use them instead of hard-coded colours.

---

## CSP limits for media

The finished artifact opens in a sandboxed iframe under the instance's CSP (`packages/shared/src/csp.ts`) with `default-src 'none'`. For blocks this means:

| Resource | What is allowed | Consequence |
|--------|---------------|-----------|
| Images (`img-src`) | `https:`, `data:` | Any `https://` URL works; the builder inlines local files as base64 (`image`, `gallery`, `slideshow`, `cards`, `quote`, `image-compare`, backgrounds) |
| Video (`media-src`) | only this instance's files (`/af/…`) | `embed kind: video` works only with files uploaded to the instance; local videos are not inlined and other domains are blocked |
| Frames (`frame-src`) | not set | **iframes are not possible**: YouTube / Vimeo / Loom / Figma cannot be embedded. Use `embed kind: link`, a preview card with a link (the YouTube preview comes from `i.ytimg.com`, allowed by `img-src`) |
| Scripts | inline | Block runtime modules are inlined into the page; the only external scripts are the chart, diagram and highlighting libraries (Chart.js, Mermaid, highlight.js), served by the instance itself for server-rendered pages and from a CDN for local builds |
| Links | sandbox with `allow-popups` | External `http(s)` links get `target="_blank" rel="noopener noreferrer"` automatically; `javascript:` and `data:` in `href` are dropped; `#anchor` links work inside the page |
