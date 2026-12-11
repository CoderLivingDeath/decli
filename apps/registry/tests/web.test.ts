import { describe, expect, test } from "bun:test";
import type { PackageDetails } from "../src/catalog";
import {
  escapeHtml,
  renderAuditPage,
  renderCataloguePage,
  renderGroupsPage,
  renderLoginPage,
  renderPackagePage,
  renderPublishPage,
  renderTokensPage,
} from "../src/web";

const signedVersion = {
  version: "1.2.0",
  channel: "stable" as const,
  digest: "a".repeat(64),
  revision: "b".repeat(64),
  publishedAt: "2026-12-05T10:00:00.000Z",
  signed: true,
  hidden: false,
  visibility: "public" as const,
};

const unsignedVersion = {
  version: "1.1.0",
  channel: "stable" as const,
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
          latestBeta: "2.0.0-beta.1",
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

  test("renders token administration with a one-time value", () => {
    const page = renderTokensPage({
      session: { tokenId: "1", canPublish: true, canAdmin: true },
      tokens: [
        {
          id: "7",
          name: "ci",
          permissions: ["publish"],
          groups: ["publishers"],
          createdAt: "2026-12-05T10:00:00.000Z",
          revokedAt: null,
        },
      ],
      issued: {
        id: "8",
        name: "deploy",
        permissions: ["publish", "admin"],
        token: "decli_secret",
        createdAt: "2026-12-05T10:00:00.000Z",
      },
    });

    expect(page).toContain("ci");
    expect(page).toContain("/ui/tokens/7/revoke");
    expect(page).toContain("decli_secret");
    expect(page).toContain("publishers");
    expect(page).toContain("shown only once");
  });

  test("renders group administration with assignments", () => {
    const page = renderGroupsPage({
      session: { tokenId: "1", canPublish: true, canAdmin: true },
      groups: [
        {
          name: "publishers",
          permissions: ["publish"],
          createdAt: "2026-12-05T10:00:00.000Z",
        },
      ],
      tokens: [
        {
          id: "7",
          name: "ci",
          permissions: [],
          groups: ["publishers"],
          createdAt: "2026-12-05T10:00:00.000Z",
          revokedAt: null,
        },
      ],
    });

    expect(page).toContain("Permission groups");
    expect(page).toContain('action="/ui/groups"');
    expect(page).toContain('action="/ui/groups/assign"');
    expect(page).toContain("/ui/groups/tokens/7/publishers/remove");
  });

  test("renders the audit log for administrators with a package filter", () => {
    const page = renderAuditPage({
      session: { tokenId: "1", canPublish: true, canAdmin: true },
      packageFilter: "infra",
      entries: [
        {
          id: "2",
          actor: "bootstrap-admin",
          action: "hide",
          packageName: "infra",
          version: "1.2.0",
          createdAt: "2026-12-05T10:00:00.000Z",
        },
        {
          id: "1",
          actor: null,
          action: "delete",
          packageName: "infra",
          version: "1.1.0",
          createdAt: "2026-12-05T09:00:00.000Z",
        },
      ],
    });

    expect(page).toContain("Audit log");
    expect(page).toContain('name="package"');
    expect(page).toContain('value="infra"');
    expect(page).toContain("bootstrap-admin");
    expect(page).toContain("hide");
    expect(page).toContain("/ui/packages/infra");
    expect(page).toContain("1.2.0");
  });

  test("renders an empty audit log", () => {
    const page = renderAuditPage({
      session: { tokenId: "1", canPublish: true, canAdmin: true },
      packageFilter: "",
      entries: [],
    });

    expect(page).toContain("No audit records.");
  });

  test("renders login and publish forms", () => {
    expect(renderLoginPage({ session: null, next: "/ui/publish" })).toContain(
      'action="/ui/login"',
    );
    expect(renderPublishPage({ session: null })).toContain('enctype="multipart/form-data"');
  });
});
