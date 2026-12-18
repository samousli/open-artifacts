import { describe, expect, it } from "vitest";
import { VIEWER_STRINGS } from "../../views/viewer-i18n.js";
import { renderErrorPage, renderPasswordFormPage, renderRestrictedPage } from "../../views/viewer-shell.js";

describe("viewer shell copy", () => {
  it("renders pages in English", () => {
    const html = renderPasswordFormPage("n0nce");
    expect(html).toContain('<html lang="en">');
    expect(html).toContain(VIEWER_STRINGS.passwordRequired);
  });

  it("escapes the login link in the restricted page", () => {
    const html = renderRestrictedPage('/login?next="><script>x</script>', "n0nce");
    expect(html).not.toContain("<script>x</script>");
  });

  it("renders the error page as English", () => {
    expect(renderErrorPage("gone", "n0nce")).toContain('<html lang="en">');
  });

  it("pluralises view counts", () => {
    const view = VIEWER_STRINGS.view;
    expect([view(1), view(2), view(0)]).toEqual(["1 view", "2 views", "0 views"]);
  });
});
