import { describe, expect, it } from "vitest";
import * as yaml from "js-yaml";
import { patchSpecContent, type SpecOp } from "../../services/spec-patch.js";

const spec = {
  title: "Report",
  blocks: [
    { type: "hero", title: "Q3" },
    { type: "chart-bar", id: "sales", title: "Sales", data: { labels: ["a"], datasets: [] } },
    { type: "tabs", items: [{ label: "One", blocks: [{ type: "text-section", id: "t1", content: "hi" }] }, { label: "Empty" }] },
    { type: "two-columns", left: [{ type: "text-section", content: "L" }] },
  ],
};
const json = JSON.stringify(spec);

function apply(ops: SpecOp[], content = json) {
  const r = patchSpecContent(content, ops);
  if (!r.ok) throw new Error(r.errors.join("; "));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { spec: JSON.parse(r.content) as { blocks: any[] }, outline: r.outline };
}

function fails(ops: SpecOp[]) {
  const r = patchSpecContent(json, ops);
  expect(r.ok).toBe(false);
  return r.ok ? "" : r.errors.join("; ");
}

describe("patchSpecContent", () => {
  it("merges fields into a block found by id, and null removes a field", () => {
    const { spec: s } = apply([{ op: "merge", target: "sales", fields: { title: "Revenue", data: null } }]);
    expect(s.blocks[1]).toEqual({ type: "chart-bar", id: "sales", title: "Revenue" });
  });

  it("replaces a nested block found by path", () => {
    const { spec: s } = apply([{ op: "replace", target: "/blocks/2/items/0/blocks/0", block: { type: "alert", content: "x" } }]);
    expect(s.blocks[2].items[0].blocks).toEqual([{ type: "alert", content: "x" }]);
  });

  it("inserts into an empty tab, before a block, and at the end of the page", () => {
    const { spec: s } = apply([
      { op: "insert", into: "/blocks/2/items/1/blocks", block: { type: "text-section", content: "new" } },
      { op: "insert", before: "sales", block: { type: "divider" } },
      { op: "insert", into: "/blocks", block: { type: "footer" } },
    ]);
    expect(s.blocks[3].items[1].blocks).toEqual([{ type: "text-section", content: "new" }]);
    expect(s.blocks.map((b: { type: string }) => b.type)).toEqual(["hero", "divider", "chart-bar", "tabs", "two-columns", "footer"]);
  });

  it("moves a block out of a tab into a column, and removes one", () => {
    const { spec: s, outline } = apply([
      { op: "move", target: "t1", into: "/blocks/3/right" },
      { op: "remove", target: "/blocks/0" },
    ]);
    expect(s.blocks[1].items[0].blocks).toEqual([]);
    expect(s.blocks[2].right).toEqual([{ type: "text-section", id: "t1", content: "hi" }]);
    expect(outline.map((o) => o.path)).toContain("/blocks/2/right/0");
  });

  it("names the op and the problem when a target is wrong", () => {
    expect(fails([{ op: "merge", target: "sales", fields: {} }, { op: "remove", target: "nope" }])).toMatch(/^ops\[1\] \(remove\): no block with id "nope"/);
    expect(fails([{ op: "insert", into: "/blocks/0/blocks", block: { type: "text" } }])).toMatch(/no block list at \/blocks\/0\/blocks/);
    expect(fails([{ op: "move", target: "/blocks/3", into: "/blocks/3/left" }])).toMatch(/into itself/);
    expect(fails([{ op: "merge", target: "sales", fields: { type: null } }])).toMatch(/type/);
  });

  it("refuses an ambiguous id and points to paths", () => {
    const dup = JSON.stringify({ title: "x", blocks: [{ type: "text", id: "a" }, { type: "text", id: "a" }] });
    const r = patchSpecContent(dup, [{ op: "remove", target: "a" }]);
    expect(r.ok ? "" : r.errors[0]).toMatch(/used by 2 blocks \(\/blocks\/0, \/blocks\/1\)/);
  });

  it("keeps YAML specs as YAML and does not edit alias twins", () => {
    const text = "title: x\nblocks:\n  - &b {type: text, id: one, content: a}\n  - *b\n";
    const r = patchSpecContent(text, [{ op: "merge", target: "/blocks/1", fields: { content: "b" } }]);
    expect(r.ok).toBe(true);
    const out = yaml.load(r.ok ? r.content : "") as { blocks: { content: string }[] };
    expect(out.blocks.map((b) => b.content)).toEqual(["a", "b"]);
    expect(r.ok && r.content.trim().startsWith("{")).toBe(false);
  });
});

describe("patchSpecContent with type and field aliases", () => {
  it("addresses children of aliased containers by their canonical paths", () => {
    const text = JSON.stringify({ title: "x", blocks: [{ type: "Container", blocks: [{ type: "note", content: "a" }] }, { type: "stack", items: [{ type: "text", content: "g" }] }] });
    const r = patchSpecContent(text, [{ op: "merge", target: "/blocks/1/blocks/0", fields: { content: "G" } }]);
    if (!r.ok) throw new Error(r.errors.join("; "));
    const out = JSON.parse(r.content);
    expect(out.blocks[0].type).toBe("section");
    expect(out.blocks[0].blocks[0].type).toBe("alert");
    expect(out.blocks[1]).toEqual({ type: "stack", blocks: [{ type: "text-section", content: "G" }] });
  });
});
