import * as yaml from "js-yaml";
import { z } from "zod";
import { blockCatalog, canonicalizeStructure, parseSpecText } from "@open-artifacts/constructor/lib/compile.mjs";

const target = z.string().min(1).describe("A block's `id`, or its path such as /blocks/2/items/0/blocks/1 (paths are listed in the outline)");
const block = z.object({ type: z.string() }).passthrough().describe("A whole block, same shape as in create_artifact's `spec.blocks`");
/** Where an inserted or moved block goes: exactly one of before, after, or into (a block list, at `index`, default the end). */
const anchor = {
  before: target.optional(),
  after: target.optional(),
  into: z.string().optional().describe("A block list path such as /blocks or /blocks/3/left"),
  index: z.number().int().min(0).optional(),
};

export const specOpSchema = z.discriminatedUnion("op", [
  z.object({ op: z.literal("replace"), target, block }),
  z.object({ op: z.literal("merge"), target, fields: z.record(z.unknown()).describe("Fields to set on the block; null removes a field") }),
  z.object({ op: z.literal("remove"), target }),
  z.object({ op: z.literal("insert"), block, ...anchor }),
  z.object({ op: z.literal("move"), target, ...anchor }),
]);

export type SpecOp = z.infer<typeof specOpSchema>;
type Anchor = { before?: string; after?: string; into?: string; index?: number };

type Block = Record<string, unknown> & { type?: unknown };
type Spec = Record<string, unknown>;

export type OutlineEntry = { path: string; type: string; id?: string; title?: string };
export type PatchResult = { ok: true; content: string; outline: OutlineEntry[] } | { ok: false; errors: string[] };

const CHILDREN = new Map(blockCatalog().blocks.map((b) => [b.type, b]));

/** A list that holds blocks. `ensure` creates it when the field is missing (an empty section or tab). */
type Slot = { pointer: string; list: () => Block[] | undefined; ensure: () => Block[] };
type Located = { pointer: string; block: Block; slot: Slot; index: number };

function slotOn(owner: Record<string, unknown>, field: string, pointer: string): Slot {
  return {
    pointer,
    list: () => (Array.isArray(owner[field]) ? (owner[field] as Block[]) : undefined),
    ensure: () => {
      if (!Array.isArray(owner[field])) owner[field] = [];
      return owner[field] as Block[];
    },
  };
}

/** Every block list in the spec, in document order, including empty ones a block could hold. */
function slots(spec: Spec): Slot[] {
  const out: Slot[] = [];
  const visit = (slot: Slot) => {
    out.push(slot);
    (slot.list() ?? []).forEach((block, i) => {
      if (!block || typeof block !== "object") return;
      const p = `${slot.pointer}/${i}`;
      const def = CHILDREN.get(String(block.type));
      for (const f of def?.blockFields ?? []) visit(slotOn(block, f, `${p}/${f}`));
      if (def?.itemsHaveBlocks && Array.isArray(block.items)) {
        (block.items as unknown[]).forEach((item, j) => {
          if (item && typeof item === "object") visit(slotOn(item as Record<string, unknown>, "blocks", `${p}/items/${j}/blocks`));
        });
      }
    });
  };
  visit(slotOn(spec, "blocks", "/blocks"));
  return out;
}

function locateAll(spec: Spec): Located[] {
  return slots(spec).flatMap((slot) =>
    (slot.list() ?? []).flatMap((block, index) =>
      block && typeof block === "object" ? [{ pointer: `${slot.pointer}/${index}`, block, slot, index }] : [],
    ),
  );
}

function locate(spec: Spec, target: string): Located | string {
  const all = locateAll(spec);
  if (target.startsWith("/")) return all.find((l) => l.pointer === target) ?? `no block at ${target}`;
  const hits = all.filter((l) => l.block.id === target);
  if (hits.length === 1) return hits[0]!;
  return hits.length ? `id "${target}" is used by ${hits.length} blocks (${hits.map((h) => h.pointer).join(", ")}); use a path` : `no block with id "${target}"`;
}

function isBlock(v: unknown): v is Block {
  return !!v && typeof v === "object" && !Array.isArray(v) && typeof (v as Block).type === "string";
}

/** Resolves an anchor to a list and an insertion index. Call it after the moved block is detached. */
function resolveAnchor(spec: Spec, a: Anchor): { list: Block[]; index: number } | string {
  const given = [a.before, a.after, a.into].filter((v) => v !== undefined).length;
  if (given !== 1) return "give exactly one of before, after, into";
  if (a.into !== undefined) {
    const slot = slots(spec).find((s) => s.pointer === a.into);
    if (!slot) return `no block list at ${a.into} (block lists: ${slots(spec).map((s) => s.pointer).join(", ")})`;
    const list = slot.ensure();
    const index = a.index ?? list.length;
    if (!Number.isInteger(index) || index < 0 || index > list.length) return `index ${index} is outside 0..${list.length} for ${a.into}`;
    return { list, index };
  }
  const at = locate(spec, (a.before ?? a.after)!);
  if (typeof at === "string") return at;
  return { list: at.slot.ensure(), index: a.before !== undefined ? at.index : at.index + 1 };
}

function applyOp(spec: Spec, op: SpecOp): string | undefined {
  switch (op.op) {
    case "replace": {
      if (!isBlock(op.block)) return "block must be an object with a string `type`";
      canonicalizeStructure([op.block]);
      const at = locate(spec, op.target);
      if (typeof at === "string") return at;
      at.slot.ensure()[at.index] = op.block;
      return;
    }
    case "merge": {
      const at = locate(spec, op.target);
      if (typeof at === "string") return at;
      for (const [k, v] of Object.entries(op.fields ?? {})) {
        if (v === null) delete at.block[k];
        else at.block[k] = v;
      }
      if (typeof at.block.type !== "string") return "merge removed the block's `type`";
      return;
    }
    case "remove": {
      const at = locate(spec, op.target);
      if (typeof at === "string") return at;
      at.slot.ensure().splice(at.index, 1);
      return;
    }
    case "insert": {
      if (!isBlock(op.block)) return "block must be an object with a string `type`";
      canonicalizeStructure([op.block]);
      const to = resolveAnchor(spec, op);
      if (typeof to === "string") return to;
      to.list.splice(to.index, 0, op.block);
      return;
    }
    case "move": {
      const at = locate(spec, op.target);
      if (typeof at === "string") return at;
      if (op.before === op.target || op.after === op.target) return "a block can't be moved next to itself";
      if (op.into !== undefined && (op.into + "/").startsWith(at.pointer + "/")) return `can't move ${at.pointer} into itself`;
      const [moved] = at.slot.ensure().splice(at.index, 1);
      const to = resolveAnchor(spec, op);
      if (typeof to === "string") return to;
      to.list.splice(to.index, 0, moved!);
      return;
    }
    default:
      return `unknown op ${JSON.stringify((op as { op?: unknown }).op)} (use replace, merge, remove, insert, move)`;
  }
}

export function specOutline(spec: Spec): OutlineEntry[] {
  return locateAll(spec).map(({ pointer, block }) => ({
    path: pointer,
    type: String(block.type),
    ...(typeof block.id === "string" ? { id: block.id } : {}),
    ...(typeof block.title === "string" ? { title: block.title } : {}),
  }));
}

/**
 * Applies `ops` in order to spec text and re-serialises it in the format it came in (JSON stays
 * JSON; YAML is re-emitted as YAML, so comments are lost). Block types and child-list fields are
 * stored under their canonical names, so outline paths are the ones the compiler renders. Paths
 * are resolved when each op runs, so a later op sees the indexes an earlier one produced. The
 * result is not compiled here: the caller stores it as a new version, which runs the compiler's checks.
 */
export function patchSpecContent(content: string, ops: SpecOp[]): PatchResult {
  const parsed = parseSpecText(content, { yaml });
  if (!parsed.ok) return { ok: false, errors: [parsed.message] };
  if (!parsed.spec || typeof parsed.spec !== "object" || Array.isArray(parsed.spec)) return { ok: false, errors: ["stored spec is not an object"] };
  // A JSON round trip drops YAML aliases, so editing one block can't silently edit its alias twins.
  const spec = JSON.parse(JSON.stringify(parsed.spec)) as Spec;
  canonicalizeStructure(spec.blocks);
  for (const [i, op] of ops.entries()) {
    const err = applyOp(spec, op);
    if (err) return { ok: false, errors: [`ops[${i}] (${op.op}): ${err}`] };
  }
  const isJson = content.trim().startsWith("{");
  const out = isJson ? JSON.stringify(spec, null, 2) : yaml.dump(spec, { noRefs: true, lineWidth: -1 });
  return { ok: true, content: out, outline: specOutline(spec) };
}
