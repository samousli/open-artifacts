#!/usr/bin/env node
/**
 * Open Artifacts Constructor — build.mjs
 * Assembles a self-contained HTML artifact from a YAML specification.
 *
 * Usage:
 *   node build.mjs <spec.yaml> [options]
 *
 * Options:
 *   --out <file>         Output HTML path (default: <spec-basename>.html)
 *   --push               Push to Open Artifacts after build
 *   --share              Create share link after push (implies --push)
 *   --title <title>      Override artifact title for oa push
 *   --org <slug>         Override org for oa push
 *   --lifetime <dur>     Lifetime for oa push (e.g. 7d, 12h)
 *   --public             Create public share link
 *   --password <pwd>     Create password-protected share link
 *   --theme <id>         Colour theme: sand | graphite | ocean | editorial | terminal
 *   --font <id>          Body font: system | inter | onest | plex-sans | source-serif | jetbrains-mono
 *   --width <w>          Page width: narrow | normal | wide | full (or a px value)
 *   --themes-dir <path>  Path to the directory holding the base stylesheet (default.css)
 *   --layouts-dir <path> Path to layout presets (data, document, promo, diagram)
 *   --blocks-dir <path>  Path to blocks directory
 *   --strict             Fail build on any unknown fields or alias warnings
 *   --lenient            Proceed with build even if validation errors are found
 *   --verbose            Debug output
 *   --help               Show help
 */

import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { compileSpec, parseSpecText } from './lib/compile.mjs';
import { loadAssets } from './lib/assets.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// ─── Dependency resolution ───────────────────────────────────────────────────

function findModule(name) {
  // Walk up from __dirname looking for node_modules
  let dir = __dirname;
  for (let i = 0; i < 8; i++) {
    const candidate = path.join(dir, 'node_modules', name);
    if (fs.existsSync(candidate)) return candidate;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

async function loadDependencies() {
  const req = createRequire(import.meta.url);
  const deps = {};

  // js-yaml
  try {
    deps.yaml = req('js-yaml');
  } catch {
    const p = findModule('js-yaml');
    if (p) {
      deps.yaml = req(p);
    } else {
      // Don't exit here — JSON files don't need js-yaml
      deps.yaml = null;
    }
  }

  // marked
  try {
    deps.marked = req('marked');
  } catch {
    const p = findModule('marked');
    if (p) deps.marked = req(p);
    else {
      // Fallback: minimal Markdown converter (bold, italic, headers, code, links, lists)
      deps.marked = { parse: minimalMarkdown };
      if (args['--verbose']) console.log('[warn] marked not found, using minimal Markdown fallback');
    }
  }

  return deps;
}

// Minimal Markdown fallback (covers common patterns when marked is unavailable)
function minimalMarkdown(md) {
  return md
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    // fenced code blocks
    .replace(/```[\w]*\n([\s\S]*?)```/g, (_, c) => `<pre><code>${c.trimEnd()}</code></pre>`)
    // inline code
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    // headers
    .replace(/^#{6} (.+)$/gm, '<h6>$1</h6>')
    .replace(/^#{5} (.+)$/gm, '<h5>$1</h5>')
    .replace(/^#{4} (.+)$/gm, '<h4>$1</h4>')
    .replace(/^#{3} (.+)$/gm, '<h3>$1</h3>')
    .replace(/^#{2} (.+)$/gm, '<h2>$1</h2>')
    .replace(/^# (.+)$/gm, '<h1>$1</h1>')
    // bold + italic
    .replace(/\*\*\*(.+?)\*\*\*/g, '<strong><em>$1</em></strong>')
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\*(.+?)\*/g, '<em>$1</em>')
    // blockquotes
    .replace(/^> (.+)$/gm, '<blockquote><p>$1</p></blockquote>')
    // horizontal rule
    .replace(/^---$/gm, '<hr>')
    // unordered lists
    .replace(/(^- .+(\n|$))+/gm, m =>
      '<ul>' + m.trim().split('\n').map(l => `<li>${l.replace(/^- /, '')}</li>`).join('') + '</ul>')
    // ordered lists
    .replace(/(^\d+\. .+(\n|$))+/gm, m =>
      '<ol>' + m.trim().split('\n').map(l => `<li>${l.replace(/^\d+\. /, '')}</li>`).join('') + '</ol>')
    // links + images
    .replace(/!\[([^\]]*)\]\(([^)]+)\)/g, '<img src="$2" alt="$1">')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2">$1</a>')
    // paragraphs (double newline)
    .replace(/\n\n+/g, '\n\n')
    .split('\n\n')
    .map(b => b.startsWith('<') ? b : `<p>${b.replace(/\n/g, '<br>')}</p>`)
    .join('\n');
}

// ─── Argument parsing ────────────────────────────────────────────────────────

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a;
      const next = argv[i + 1];
      if (next && !next.startsWith('--')) {
        args[key] = next;
        i++;
      } else {
        args[key] = true;
      }
    } else {
      args._.push(a);
    }
  }
  return args;
}

const args = parseArgs(process.argv.slice(2));

if (args['--help'] || args._.length === 0) {
  console.log(`
Open Artifacts Constructor — build.mjs

Usage: node build.mjs <spec.yaml> [options]

Options:
  --out <file>         Output HTML file path (default: <spec-basename>.html)
  --push               Push to Open Artifacts after build
  --share              Create share link after push (implies --push)
  --title <title>      Override artifact title for oa push
  --org <slug>         Override org for oa push
  --lifetime <dur>     Lifetime (e.g. 7d, 12h)
  --public             Public share link
  --password <pwd>     Password-protected share link
  --theme <id>         Colour theme: sand | graphite | ocean | editorial | terminal
  --font <id>          Body font: system | inter | onest | plex-sans | source-serif | jetbrains-mono
  --width <w>          Page width: narrow | normal | wide | full (or a px value)
  --themes-dir <path>  Custom directory with the base stylesheet (default.css)
  --layouts-dir <path> Custom layout presets directory
  --blocks-dir <path>  Custom blocks directory
  --strict             Fail on any unknown fields or unmapped properties
  --lenient            Proceed with build even if validation errors are found
  --verbose            Verbose output
  --help               This help

Spec format (YAML):
  title: "My Artifact"
  layout: default | data | document | promo | diagram   # spacing/density preset
  theme: sand | graphite | ocean | editorial | terminal   # colour theme (omit to inherit the team's/service's)
  font: system | inter | onest | plex-sans | source-serif | jetbrains-mono   # body font (omit = the theme's own)
  width: narrow | normal | wide | full                    # page width ("full" is fluid)
  lang: en
  source: /path/to/report.md        # passthrough mode (whole MD file)
  blocks:                            # or blocks mode
    - type: hero
      title: "..."
    - type: kpi-row
      items: [...]
    - type: markdown
      content: |
        ## My Markdown
        ...
    - type: markdown-file
      path: ./report.md
`);
  process.exit(0);
}


// ─── Main ─────────────────────────────────────────────────────────────────────

function resolvePath(filePath, base) {
  if (path.isAbsolute(filePath)) return filePath;
  return path.resolve(base, filePath);
}

function mimeOf(file) {
  const ext = path.extname(file).slice(1).toLowerCase();
  return { svg: 'image/svg+xml', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', avif: 'image/avif' }[ext] || 'image/png';
}

function fileIo(specDir) {
  return {
    readText(p) {
      const file = resolvePath(p, specDir);
      return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
    },
    readImageDataUri(p) {
      const file = resolvePath(p, specDir);
      if (!fs.existsSync(file)) return null;
      return `data:${mimeOf(file)};base64,${fs.readFileSync(file).toString('base64')}`;
    },
  };
}

async function main() {
  const specPath = path.resolve(args._[0]);
  if (!fs.existsSync(specPath)) {
    console.error(`Error: spec file not found: ${specPath}`);
    process.exit(1);
  }

  const deps = await loadDependencies();

  const parsed = parseSpecText(fs.readFileSync(specPath, 'utf8'), deps, { format: specPath.endsWith('.json') ? 'json' : undefined });
  if (!parsed.ok) {
    console.error(`Error: ${parsed.message} in ${specPath}`);
    if (parsed.message.startsWith('js-yaml')) console.error(`Run: npm install --prefix "${__dirname}"`);
    process.exit(1);
  }

  const specDir = path.dirname(specPath);
  const outPath = path.resolve(args['--out'] || specPath.replace(/\.(ya?ml|json)$/i, '.html'));
  const verbose = !!args['--verbose'];
  if (verbose) console.log('[build] spec:', specPath, '\n[build] out:', outPath);

  const themesDir = args['--themes-dir'];
  if (themesDir && !fs.existsSync(path.join(themesDir, 'default.css'))) {
    console.error(`Error: themes/default.css not found at ${path.join(themesDir, 'default.css')}`);
    process.exit(1);
  }
  const assets = loadAssets(__dirname, { themesDir, layoutsDir: args['--layouts-dir'], blocksDir: args['--blocks-dir'] });

  const result = compileSpec(parsed.spec, {
    assets,
    deps,
    io: fileIo(specDir),
    theme: args['--theme'],
    font: args['--font'],
    width: args['--width'],
    strict: !!args['--strict'],
    lenient: !!args['--lenient'],
  });

  result.notices.forEach(n => console.warn(`[warn] ${n}`));

  if (result.mappedAliases?.length > 0) {
    if (verbose) {
      console.log(`ℹ Spec: auto-mapped ${result.mappedAliases.length} model-friendly alias(es):`);
      result.mappedAliases.forEach(m => console.log(`  • ${m}`));
    } else {
      console.log(`ℹ Spec: auto-mapped ${result.mappedAliases.length} model-friendly field alias(es) (use --verbose to view details)`);
    }
  }

  if (result.warnings.length > 0) {
    console.warn(`⚠️ Spec warnings (${result.warnings.length}):`);
    result.warnings.forEach(w => console.warn(`  • ${w}`));
  }

  const validationErrors = result.ok || result.stage === 'validate' ? result.errors : [];
  if (validationErrors.length > 0) {
    console.error(`\n❌ Spec validation failed with ${validationErrors.length} error${validationErrors.length > 1 ? 's' : ''}:`);
    validationErrors.forEach(err => console.error(`  • ${err}`));
    if (!result.ok) {
      console.error('\nBuild aborted. Fix the spec issues above, or run with --lenient to force build anyway.\n');
      process.exit(1);
    }
    console.warn('\n[warn] --lenient active: proceeding despite validation errors.\n');
  }

  if (!result.ok) {
    console.error(`Error rendering blocks: ${result.errors.join('; ')}`);
    if (verbose && result.stack) console.error(result.stack);
    process.exit(1);
  }

  const { meta } = result;
  if (verbose && validationErrors.length === 0 && !meta.passthrough && meta.blockCount > 0) {
    console.log(`✓ Spec validated: ${meta.blockCount} block(s) ok`);
  }

  fs.writeFileSync(outPath, result.html, 'utf8');
  const sizeKb = (fs.statSync(outPath).size / 1024).toFixed(1);
  console.log(`✓ Built: ${outPath} (${sizeKb} KB)`);

  const doPush = args['--push'] || args['--share'];
  if (doPush) {
    const title    = args['--title'] || meta.title || path.basename(outPath, '.html');
    const orgFlag  = args['--org']      ? `--org "${args['--org']}"` : '';
    const lifeFlag = args['--lifetime'] ? `--lifetime ${args['--lifetime']}` : '';
    const shareFlag = args['--share']   ? '--share' : '';
    const pubFlag   = args['--public']  ? '--public' : '';
    const pwdFlag   = args['--password'] ? `--password "${args['--password']}"` : '';
    const themeFlag = meta.themeId ? `--theme ${meta.themeId}` : '';
    const widthFlag = meta.widthName ? `--width ${meta.widthName}` : '';
    const fontFlag  = meta.fontId ? `--font ${meta.fontId}` : '';

    const cmd = `oa push "${outPath}" --title "${title.replace(/"/g, '\\"')}" ${orgFlag} ${lifeFlag} ${shareFlag} ${pubFlag} ${pwdFlag} ${themeFlag} ${widthFlag} ${fontFlag}`.replace(/\s+/g, ' ').trim();
    if (verbose) console.log('[push]', cmd);
    try {
      const out = execSync(cmd, { encoding: 'utf8', stdio: ['inherit', 'pipe', 'inherit'] });
      console.log(out.trim());
    } catch (e) {
      console.error(`Error: oa push failed — ${e.message}`);
      process.exit(1);
    }
  }
}

main().catch(e => {
  console.error('Fatal:', e.message);
  process.exit(1);
});
