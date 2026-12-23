export interface Assets {
  baseCss: string;
  layouts: Record<string, string>;
  templates: Record<string, string>;
  runtime: Record<string, string>;
  palettes: Record<string, string>;
  fonts: Record<string, { imports: string; rules: string }>;
}

export interface Deps {
  yaml?: { load(text: string): unknown } | null;
  marked: { parse(text: string): string };
}

export interface Io {
  readText(path: string): string | null;
  readImageDataUri(path: string): string | null;
}

export interface CompileOptions {
  assets: Assets;
  deps: Deps;
  io?: Io;
  theme?: string;
  font?: string;
  width?: string;
  /** Script URLs that replace the CDN defaults. */
  libs?: Partial<Record<"chartjs" | "mermaid" | "hljs", string>>;
  /** Values for `{ $dataset: name }` references in the blocks. A reference to a missing name is a compile error. */
  datasets?: Record<string, unknown>;
  strict?: boolean;
  lenient?: boolean;
}

export type CompileResult =
  | {
      ok: true;
      html: string;
      warnings: string[];
      notices: string[];
      mappedAliases: string[];
      errors: string[];
      meta: {
        title?: string;
        themeId: string | null;
        fontId: string | null;
        widthName: string | null;
        blockCount: number;
        passthrough: boolean;
      };
    }
  | {
      ok: false;
      stage: 'validate' | 'render';
      errors: string[];
      warnings: string[];
      notices: string[];
      mappedAliases?: string[];
      stack?: string;
    };

export function compileSpec(spec: unknown, options: CompileOptions): CompileResult;

export function parseSpecText(
  text: string,
  deps: Pick<Deps, 'yaml'>,
  options?: { format?: 'json' },
): { ok: true; spec: unknown } | { ok: false; message: string };

export interface BlockCatalog {
  commonFields: string[];
  widths: string[];
  hides: string[];
  blocks: Array<{ type: string; fields: string[]; blockFields: string[]; itemFields: string[] | null; itemsHaveBlocks: boolean }>;
}

export function blockCatalog(): BlockCatalog;
export function bindDatasets<S>(spec: S, datasets?: Record<string, unknown>): { spec: S; errors: string[]; used: string[] };
/** Canonical block types and child-list field names, in place, as the compiler resolves them. */
export function canonicalizeStructure<T>(blocks: T): T;
