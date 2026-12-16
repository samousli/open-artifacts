import type { Assets } from './compile.mjs';

export function loadAssets(
  dir?: string,
  overrides?: { themesDir?: string; layoutsDir?: string; blocksDir?: string },
): Assets;
