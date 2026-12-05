import { describe, expect, test } from "bun:test";
import type { PackageDetails } from "../src/catalog";
import {
  escapeHtml,
  renderCataloguePage,
  renderLoginPage,
  renderPackagePage,
  renderPublishPage,
} from "../src/web";

const signedVersion = {
  version: "1.2.0",
  digest: "a".repeat(64),
  revision: "b".repeat(64),
  publishedAt: "2026-12-05T10:00:00.000Z",
  signed: true,
  hidden: false,
  visibility: "public" as const,
};

const unsignedVersion = {
  version: "1.1.0",
  digest: "c".repeat(64),
  revision: "d".repeat(64),
  publishedAt: "2026-12-04T10:00:00.000Z",
  signed: false,
  hidden: true,
  visibility: "public" as const,
};

const details: PackageDetails = {
  name: "infra",
  description: "Infrastructure helpers",
  visibility: "public",
  versions: [signedVersion, unsignedVersion],
};

describe("web rendering", () => {
  test("escapes dynamic HTML", () => {
    expect(escapeHtml(`<script>&"'`)).toBe("&lt;script&gt;&amp;&quot;&#39;");
  });

  test("renders the catalogue with latest versions and search", () => {
    const page = renderCataloguePage({
      query: "inf",
      session: null,
      packages: [
        {
          name: "infra",
          description: "Infrastructure helpers",
          latestVersion: "1.2.0",
          visibility: "internal",
        },
      ],
    });

    expect(page).toContain("Catalogue");
    expect(page).toContain('value="inf"');
    expect(page).toContain("infra");
    expect(page).toContain("1.2.0");
    expect(page).toContain("internal");
  });

  test("renders unsigned and hidden state explicitly", () => {
    const page = renderPackagePage({ details, session: null });

    expect(page).toContain("unsigned");
    expect(page).toContain("hidden");
    expect(page).toContain("signed");
    expect(page).toContain("1.2.0");
    expect(page).toContain("1.1.0");
    expect(page).not.toContain("Administration");
  });

  test("shows administration controls to admins", () => {
    const page = renderPackagePage({
      details,
      session: { tokenId: "1", canPublish: true, canAdmin: true },
      message: "Published infra@1.2.0.",
    });

    expect(page).toContain("Administration");
    expect(page).toContain("/ui/packages/infra/visibility");
    expect(page).toContain("/ui/packages/infra/1.1.0/hide");
    expect(page).toContain("/ui/packages/infra/1.1.0/delete");
    expect(page).toContain("Published infra@1.2.0.");
  });

  test("renders login and publish forms", () => {
    expect(renderLoginPage({ session: null, next: "/ui/publish" })).toContain(
      'action="/ui/login"',
    );
    expect(renderPublishPage({ session: null })).toContain('enctype="multipart/form-data"');
  });
});
