import { z } from "zod";
import { blockCatalog } from "@open-artifacts/constructor/lib/compile.mjs";

const catalog = blockCatalog();

// Reads a file from the publisher's disk; a spec compiled on the server has none.
const SERVER_UNSUPPORTED = new Set(["markdown-file"]);

const block: z.ZodTypeAny = z.lazy(() => blockUnion);
const blocks = z.array(block);
// A fresh instance per field: a shared one is emitted as long `$ref` paths in the JSON Schema.
const anyField = () => z.unknown().optional();

// `{ $dataset: name }` stands in for any field value; the compiler substitutes the named dataset.
const datasetRef = z.object({ $dataset: z.string(), path: z.string().optional() }).strict();

function itemSchema(fields: string[], withBlocks: boolean) {
  return z.object(Object.fromEntries(fields.map((f) => [f, f === "blocks" && withBlocks ? blocks.optional() : anyField()]))).passthrough();
}

const variants = catalog.blocks
  .filter((b) => !SERVER_UNSUPPORTED.has(b.type))
  .map((b) =>
    z
      .object({
        type: z.literal(b.type),
        ...Object.fromEntries(
          b.fields.map((f) => {
            if (b.blockFields.includes(f)) return [f, blocks.optional()];
            if (f === "items" && b.itemFields) return [f, z.union([z.array(itemSchema(b.itemFields, b.itemsHaveBlocks)), datasetRef]).optional()];
            return [f, anyField()];
          }),
        ),
      })
      .passthrough(),
  );

const blockUnion = z.discriminatedUnion("type", variants as unknown as [z.ZodDiscriminatedUnionOption<"type">, ...z.ZodDiscriminatedUnionOption<"type">[]]);

/**
 * A constructor page as structured input, generated from the compiler's own block table so the
 * advertised fields can't drift from what it accepts. Field values stay loose here: the compiler's
 * validation on publish is what reports a wrong value, with a field-level message.
 */
export const specInputSchema = z
  .object({
    title: z.string().min(1),
    lang: z.string().optional(),
    layout: z.string().optional().describe("Spacing preset, e.g. default, compact, airy"),
    blocks: blocks.describe(
      `Page blocks, rendered in order. Every block also accepts the common fields ${catalog.commonFields.join(", ")} (width: ${catalog.widths.join("|")}; hide: ${catalog.hides.join("|")}).`,
    ),
    heading_links: z.boolean().optional(),
    back_to_top: z.boolean().optional(),
  })
  .passthrough();

export type SpecInput = z.infer<typeof specInputSchema>;
