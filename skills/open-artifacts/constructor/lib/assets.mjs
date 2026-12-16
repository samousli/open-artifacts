import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const constructorDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return {}; }
}

function readDir(dir, ext) {
  if (!fs.existsSync(dir)) return {};
  return Object.fromEntries(
    fs.readdirSync(dir)
      .filter(f => f.endsWith(ext))
      .map(f => [f.slice(0, -ext.length), fs.readFileSync(path.join(dir, f), 'utf8')]),
  );
}

/** Reads every file the compiler needs, once. The only place outside the CLI that touches disk. */
export function loadAssets(dir = constructorDir, { themesDir, layoutsDir, blocksDir } = {}) {
  const themes = themesDir || path.join(dir, 'themes');
  const baseCssPath = path.join(themes, 'default.css');
  if (!fs.existsSync(baseCssPath)) throw new Error(`themes/default.css not found at ${baseCssPath}`);
  return {
    baseCss: fs.readFileSync(baseCssPath, 'utf8'),
    // layouts/ wins over themes/, matching the lookup order the CLI always had
    layouts: { ...readDir(themes, '.css'), ...readDir(layoutsDir || path.join(dir, 'layouts'), '.css') },
    templates: readDir(blocksDir || path.join(dir, 'blocks'), '.html'),
    runtime: readDir(path.join(dir, 'runtime'), '.js'),
    palettes: readJson(path.join(dir, 'themes', 'palettes.json')),
    fonts: readJson(path.join(dir, 'themes', 'fonts.json')),
  };
}
