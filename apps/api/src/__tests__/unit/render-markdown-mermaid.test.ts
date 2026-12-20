import { describe, expect, it } from "vitest";
import { renderArtifactHtml } from "../../services/render.js";

describe("markdown with mermaid fences", () => {
  it("turns a ```mermaid fence into a diagram and loads mermaid once", () => {
    const out = renderArtifactHtml("markdown", "# T\n\n```mermaid\ngraph LR; A-->B\n```\n\n```mermaid\ngraph TD; C-->D\n```\n");
    expect(out).toContain('<pre class="mermaid">graph LR; A--&gt;B\n</pre>');
    expect(out.match(/vendor\/mermaid@/g)).toHaveLength(1);
  });

  it("escapes markup inside the diagram source", () => {
    const out = renderArtifactHtml("markdown", "```mermaid\ngraph LR; A[\"<img src=x onerror=alert(1)>\"]-->B\n```\n");
    expect(out).not.toContain("<img src=x");
  });

  it("leaves other code blocks alone and adds no script without a diagram", () => {
    const out = renderArtifactHtml("markdown", "```js\nconst a = 1;\n```\n");
    expect(out).toContain('<code class="language-js">');
    expect(out).not.toContain("/vendor/mermaid@");
  });
});
