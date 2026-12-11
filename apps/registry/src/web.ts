import {
  assignTokenGroup,
  createGroup,
  createTokenProvider,
  hasPermission,
  issueToken,
  listGroups,
  listTokens,
  normalizeGroupName,
  normalizePermissions,
  removeTokenGroup,
  revokeToken,
  type AuthProvider,
  type GroupSummary,
  type IssuedToken,
  type TokenSummary,
} from "./auth";
import {
  getPackage,
  listAudit,
  listPackages,
  recordDeletionAttempt,
  setPackageVisibility,
  setVersionHidden,
  type AuditEntry,
  type PackageDetails,
  type PackageSummary,
  type PackageVisibility,
} from "./catalog";
import type { RegistryConfig } from "./config";
import type { Database } from "./db";
import { HttpError } from "./errors";
import { publishPackage } from "./publish";

const COOKIE_NAME = "decli_registry_token";
const SESSION_MAX_AGE = 24 * 60 * 60;

export interface WebSession {
  tokenId: string;
  canPublish: boolean;
  canAdmin: boolean;
}

export interface WebContext {
  sql: Database;
  config: RegistryConfig;
  auth?: AuthProvider;
}

export interface CataloguePageData {
  packages: PackageSummary[];
  query: string;
  session: WebSession | null;
}

export interface PackagePageData {
  details: PackageDetails;
  session: WebSession | null;
  message?: string;
  error?: string;
}

export interface LoginPageData {
  session: WebSession | null;
  next: string;
  error?: string;
}

export interface PublishPageData {
  session: WebSession | null;
  error?: string;
}

export interface TokensPageData {
  session: WebSession | null;
  tokens: TokenSummary[];
  issued?: IssuedToken;
  message?: string;
  error?: string;
}

export interface GroupsPageData {
  session: WebSession | null;
  groups: GroupSummary[];
  tokens: TokenSummary[];
  message?: string;
  error?: string;
}

export interface AuditPageData {
  session: WebSession | null;
  entries: AuditEntry[];
  packageFilter: string;
}

export function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function layout(title: string, session: WebSession | null, body: string): string {
  const account =
    session === null
      ? `<a href="/ui/login">Sign in</a>`
      : `<span class="muted">Signed in</span>
        <form class="inline" method="post" action="/ui/logout"><button type="submit" class="link">Sign out</button></form>`;

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(title)} · DeclI registry</title>
  <style>
    :root { color-scheme: light dark; font-family: system-ui, sans-serif; }
    body { margin: 0; background: Canvas; color: CanvasText; }
    header { display: flex; gap: 1.5rem; align-items: center; padding: 1rem 2rem; border-bottom: 1px solid color-mix(in srgb, CanvasText 20%, transparent); }
    header .brand { font-weight: 700; text-decoration: none; color: inherit; }
    nav { display: flex; gap: 1rem; align-items: center; margin-left: auto; }
    nav a { color: inherit; }
    main { max-width: 72rem; margin: 0 auto; padding: 2rem; }
    table { width: 100%; border-collapse: collapse; margin: 1rem 0; }
    th, td { text-align: left; padding: 0.55rem 0.65rem; border-bottom: 1px solid color-mix(in srgb, CanvasText 15%, transparent); vertical-align: top; }
    code { overflow-wrap: anywhere; }
    input, select, button { font: inherit; }
    input[type="search"], input[type="text"], input[type="password"] { padding: 0.45rem; min-width: 16rem; }
    button { padding: 0.4rem 0.7rem; cursor: pointer; }
    form.inline { display: inline; }
    .row { display: flex; gap: 0.6rem; align-items: center; flex-wrap: wrap; }
    .badge { display: inline-block; padding: 0.12rem 0.45rem; border-radius: 999px; font-size: 0.8rem; border: 1px solid currentColor; }
    .muted { opacity: 0.7; }
    .error { color: #b42318; }
    .ok { color: #067647; }
    .panel { border: 1px solid color-mix(in srgb, CanvasText 20%, transparent); border-radius: 0.6rem; padding: 1rem; margin: 1rem 0; }
    .link { background: none; border: 0; padding: 0; text-decoration: underline; color: inherit; }
  </style>
</head>
<body>
<header>
  <a class="brand" href="/ui">DeclI registry</a>
  <nav>
    <a href="/ui">Catalogue</a>
    ${session?.canPublish ? `<a href="/ui/publish">Publish</a>` : ""}
    ${session?.canAdmin ? `<a href="/ui/tokens">Tokens</a>` : ""}
    ${session?.canAdmin ? `<a href="/ui/groups">Groups</a>` : ""}
    ${session?.canAdmin ? `<a href="/ui/audit">Audit</a>` : ""}
    ${account}
  </nav>
</header>
<main>
${body}
</main>
</body>
</html>`;
}

function messageBlock(message?: string, error?: string): string {
  const parts: string[] = [];
  if (message !== undefined && message.length > 0) {
    parts.push(`<p class="ok">${escapeHtml(message)}</p>`);
  }
  if (error !== undefined && error.length > 0) {
    parts.push(`<p class="error">${escapeHtml(error)}</p>`);
  }
  return parts.join("\n");
}

function visibilityBadge(visibility: PackageVisibility): string {
  return `<span class="badge">${escapeHtml(visibility)}</span>`;
}

export function renderCataloguePage(data: CataloguePageData): string {
  const rows =
    data.packages.length === 0
      ? `<tr><td colspan="4" class="muted">No packages found.</td></tr>`
      : data.packages
          .map(
            (entry) => `<tr>
  <td><a href="/ui/packages/${encodeURIComponent(entry.name)}">${escapeHtml(entry.name)}</a></td>
  <td>${escapeHtml(entry.latestVersion ?? "—")}</td>
  <td>${escapeHtml(entry.description)}</td>
  <td>${visibilityBadge(entry.visibility)}</td>
</tr>`,
          )
          .join("\n");

  return layout(
    "Catalogue",
    data.session,
    `<h1>Catalogue</h1>
<form class="row" method="get" action="/ui">
  <input type="search" name="q" value="${escapeHtml(data.query)}" placeholder="Search packages">
  <button type="submit">Search</button>
  ${data.query.length > 0 ? `<a href="/ui">Clear</a>` : ""}
</form>
<table>
  <thead><tr><th>Package</th><th>Latest stable</th><th>Description</th><th>Visibility</th></tr></thead>
  <tbody>
${rows}
  </tbody>
</table>`,
  );
}

function adminPackageControls(details: PackageDetails): string {
  return `<section class="panel">
  <h2>Administration</h2>
  <form class="row" method="post" action="/ui/packages/${encodeURIComponent(details.name)}/visibility">
    <label for="visibility">Visibility</label>
    <select id="visibility" name="visibility">
      <option value="public"${details.visibility === "public" ? " selected" : ""}>public</option>
      <option value="internal"${details.visibility === "internal" ? " selected" : ""}>internal</option>
    </select>
    <button type="submit">Save visibility</button>
  </form>
</section>`;
}

function versionAdminControls(details: PackageDetails, version: string, hidden: boolean): string {
  const encodedName = encodeURIComponent(details.name);
  const encodedVersion = encodeURIComponent(version);
  return `<div class="row">
  <form method="post" action="/ui/packages/${encodedName}/${encodedVersion}/hide">
    <input type="hidden" name="hidden" value="${hidden ? "false" : "true"}">
    <button type="submit">${hidden ? "Unhide" : "Hide"}</button>
  </form>
  <form method="post" action="/ui/packages/${encodedName}/${encodedVersion}/delete">
    <button type="submit">Delete</button>
  </form>
</div>`;
}

export function renderPackagePage(data: PackagePageData): string {
  const versions =
    data.details.versions.length === 0
      ? `<tr><td colspan="7" class="muted">No visible versions.</td></tr>`
      : data.details.versions
          .map(
            (entry) => `<tr>
  <td><code>${escapeHtml(entry.version)}</code></td>
  <td><code title="${escapeHtml(entry.revision)}">${escapeHtml(entry.revision.slice(0, 12))}</code></td>
  <td><code title="${escapeHtml(entry.digest)}">${escapeHtml(entry.digest.slice(0, 16))}</code></td>
  <td>${escapeHtml(entry.publishedAt)}</td>
  <td>${entry.signed ? '<span class="ok">signed</span>' : '<span class="error">unsigned</span>'}</td>
  <td>${entry.hidden ? '<span class="badge">hidden</span>' : '<span class="badge">visible</span>'}</td>
  <td>${data.session?.canAdmin ? versionAdminControls(data.details, entry.version, entry.hidden) : ""}</td>
</tr>`,
          )
          .join("\n");

  return layout(
    data.details.name,
    data.session,
    `<p><a href="/ui">← Catalogue</a></p>
<h1>${escapeHtml(data.details.name)} ${visibilityBadge(data.details.visibility)}</h1>
<p>${escapeHtml(data.details.description) || '<span class="muted">No description.</span>'}</p>
${messageBlock(data.message, data.error)}
${data.session?.canAdmin ? `<p><a href="/ui/audit?package=${encodeURIComponent(data.details.name)}">Audit log</a></p>` : ""}
<table>
  <thead><tr><th>Version</th><th>Revision</th><th>Digest</th><th>Published</th><th>Signature</th><th>State</th><th></th></tr></thead>
  <tbody>
${versions}
  </tbody>
</table>
${data.session?.canAdmin ? adminPackageControls(data.details) : ""}`,
  );
}

export function renderLoginPage(data: LoginPageData): string {
  return layout(
    "Sign in",
    data.session,
    `<h1>Sign in</h1>
<p class="muted">Enter a registry token with publish or admin permissions.</p>
${messageBlock(undefined, data.error)}
<form class="panel" method="post" action="/ui/login">
  <input type="hidden" name="next" value="${escapeHtml(data.next)}">
  <div class="row">
    <label for="token">Token</label>
    <input id="token" type="password" name="token" autocomplete="off" required>
    <button type="submit">Sign in</button>
  </div>
</form>`,
  );
}

export function renderPublishPage(data: PublishPageData): string {
  return layout(
    "Publish",
    data.session,
    `<h1>Publish a package</h1>
<p class="muted">Upload a signed <code>.tar.gz</code> package archive.</p>
${messageBlock(undefined, data.error)}
<form class="panel" method="post" action="/ui/publish" enctype="multipart/form-data">
  <div class="row">
    <label for="archive">Archive</label>
    <input id="archive" type="file" name="archive" accept=".gz,.tgz,application/gzip" required>
    <button type="submit">Publish</button>
  </div>
</form>`,
  );
}

export function renderGroupsPage(data: GroupsPageData): string {
  const groupRows =
    data.groups.length === 0
      ? `<tr><td colspan="3" class="muted">No groups.</td></tr>`
      : data.groups
          .map(
            (entry) => `<tr>
  <td>${escapeHtml(entry.name)}</td>
  <td>${escapeHtml(entry.permissions.join(", "))}</td>
  <td>${escapeHtml(entry.createdAt)}</td>
</tr>`,
          )
          .join("\n");

  const tokenRows =
    data.tokens.length === 0
      ? `<tr><td colspan="2" class="muted">No tokens.</td></tr>`
      : data.tokens
          .map((entry) => {
            const assigned =
              entry.groups.length === 0
                ? '<span class="muted">—</span>'
                : entry.groups
                    .map(
                      (group) => `<form class="inline" method="post" action="/ui/groups/tokens/${encodeURIComponent(entry.id)}/${encodeURIComponent(group)}/remove"><span class="badge">${escapeHtml(group)}</span> <button type="submit" class="link">remove</button></form>`,
                    )
                    .join(" ");
            return `<tr>
  <td>${escapeHtml(entry.name)}</td>
  <td>${assigned}</td>
</tr>`;
          })
          .join("\n");

  const tokenOptions = data.tokens
    .map((entry) => `<option value="${escapeHtml(entry.id)}">${escapeHtml(entry.name)}</option>`)
    .join("\n");
  const groupOptions = data.groups
    .map((entry) => `<option value="${escapeHtml(entry.name)}">${escapeHtml(entry.name)}</option>`)
    .join("\n");

  return layout(
    "Groups",
    data.session,
    `<h1>Permission groups</h1>
${messageBlock(data.message, data.error)}
<table>
  <thead><tr><th>Group</th><th>Permissions</th><th>Created</th></tr></thead>
  <tbody>
${groupRows}
  </tbody>
</table>
<form class="panel" method="post" action="/ui/groups">
  <h2>Create group</h2>
  <div class="row">
    <label for="group-name">Name</label>
    <input id="group-name" type="text" name="name" required>
  </div>
  <div class="row">
    <label><input type="checkbox" name="permissions" value="publish"> publish</label>
    <label><input type="checkbox" name="permissions" value="admin"> admin</label>
    <button type="submit">Create</button>
  </div>
</form>
<h2>Assignments</h2>
<table>
  <thead><tr><th>Token</th><th>Groups</th></tr></thead>
  <tbody>
${tokenRows}
  </tbody>
</table>
<form class="panel" method="post" action="/ui/groups/assign">
  <h2>Assign group</h2>
  <div class="row">
    <label for="assign-token">Token</label>
    <select id="assign-token" name="token">${tokenOptions}</select>
    <label for="assign-group">Group</label>
    <select id="assign-group" name="group">${groupOptions}</select>
    <button type="submit">Assign</button>
  </div>
</form>`,
  );
}

export function renderTokensPage(data: TokensPageData): string {
  const rows =
    data.tokens.length === 0
      ? `<tr><td colspan="6" class="muted">No tokens.</td></tr>`
      : data.tokens
          .map(
            (entry) => `<tr>
  <td>${escapeHtml(entry.name)}</td>
  <td>${escapeHtml(entry.permissions.join(", "))}</td>
  <td>${escapeHtml(entry.groups.join(", "))}</td>
  <td>${escapeHtml(entry.createdAt)}</td>
  <td>${entry.revokedAt === null ? '<span class="badge">active</span>' : `<span class="badge">revoked ${escapeHtml(entry.revokedAt)}</span>`}</td>
  <td>${
    entry.revokedAt === null
      ? `<form method="post" action="/ui/tokens/${encodeURIComponent(entry.id)}/revoke"><button type="submit">Revoke</button></form>`
      : ""
  }</td>
</tr>`,
          )
          .join("\n");

  const issued =
    data.issued === undefined
      ? ""
      : `<section class="panel">
  <h2>Token issued</h2>
  <p class="muted">Copy this value now: it is shown only once.</p>
  <p><code>${escapeHtml(data.issued.token)}</code></p>
</section>`;

  return layout(
    "Tokens",
    data.session,
    `<h1>API tokens</h1>
${messageBlock(data.message, data.error)}
${issued}
<table>
  <thead><tr><th>Name</th><th>Permissions</th><th>Created</th><th>State</th><th></th></tr></thead>
  <tbody>
${rows}
  </tbody>
</table>
<form class="panel" method="post" action="/ui/tokens">
  <h2>Issue token</h2>
  <div class="row">
    <label for="token-name">Name</label>
    <input id="token-name" type="text" name="name" required>
  </div>
  <div class="row">
    <label><input type="checkbox" name="permissions" value="publish"> publish</label>
    <label><input type="checkbox" name="permissions" value="admin"> admin</label>
    <button type="submit">Issue</button>
  </div>
</form>`,
  );
}

export function renderAuditPage(data: AuditPageData): string {
  const rows =
    data.entries.length === 0
      ? `<tr><td colspan="5" class="muted">No audit records.</td></tr>`
      : data.entries
          .map(
            (entry) => `<tr>
  <td>${escapeHtml(entry.createdAt)}</td>
  <td>${entry.actor === null ? '<span class="muted">—</span>' : escapeHtml(entry.actor)}</td>
  <td><code>${escapeHtml(entry.action)}</code></td>
  <td><a href="/ui/packages/${encodeURIComponent(entry.packageName)}">${escapeHtml(entry.packageName)}</a></td>
  <td>${entry.version === null ? '<span class="muted">—</span>' : `<code>${escapeHtml(entry.version)}</code>`}</td>
</tr>`,
          )
          .join("\n");

  return layout(
    "Audit",
    data.session,
    `<h1>Audit log</h1>
<p class="muted">Administrative actions on published packages, newest first.</p>
<form class="row" method="get" action="/ui/audit">
  <input type="search" name="package" value="${escapeHtml(data.packageFilter)}" placeholder="Filter by package">
  <button type="submit">Filter</button>
  ${data.packageFilter.length > 0 ? `<a href="/ui/audit">Clear</a>` : ""}
</form>
<table>
  <thead><tr><th>Time</th><th>Actor</th><th>Action</th><th>Package</th><th>Version</th></tr></thead>
  <tbody>
${rows}
  </tbody>
</table>`,
  );
}

export function renderErrorPage(status: number, message: string, session: WebSession | null): string {
  return layout(
    `Error ${status}`,
    session,
    `<h1>Error ${status}</h1>
<p class="error">${escapeHtml(message)}</p>
<p><a href="/ui">← Catalogue</a></p>`,
  );
}

function html(content: string, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(content, {
    status,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      ...headers,
    },
  });
}

function redirect(location: string, headers: Record<string, string> = {}): Response {
  return new Response(null, {
    status: 303,
    headers: { location, "cache-control": "no-store", ...headers },
  });
}

function readCookie(header: string | null, name: string): string | undefined {
  if (header === null) {
    return undefined;
  }
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) {
      const raw = rest.join("=");
      try {
        return decodeURIComponent(raw);
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

function sessionCookie(token: string, secure: boolean): string {
  return `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${SESSION_MAX_AGE}${secure ? "; Secure" : ""}`;
}

function clearSessionCookie(secure: boolean): string {
  return `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure ? "; Secure" : ""}`;
}

async function currentSession(
  request: Request,
  auth: AuthProvider,
): Promise<WebSession | null> {
  const raw = readCookie(request.headers.get("cookie"), COOKIE_NAME);
  if (raw === undefined) {
    return null;
  }
  const token = await auth.authenticate(`Bearer ${raw}`);
  if (token === null) {
    return null;
  }
  return {
    tokenId: token.id,
    canPublish: hasPermission(token, "publish"),
    canAdmin: hasPermission(token, "admin"),
  };
}

function safeNext(value: string | null): string {
  return value !== null && value.startsWith("/ui") ? value : "/ui";
}

function isSecure(request: Request): boolean {
  return new URL(request.url).protocol === "https:";
}

async function formValue(request: Request, name: string): Promise<string | undefined> {
  const form = await request.formData();
  const value = form.get(name);
  return typeof value === "string" ? value : undefined;
}

export async function handleWeb(request: Request, context: WebContext): Promise<Response | null> {
  const url = new URL(request.url);
  if (url.pathname === "/") {
    return redirect("/ui");
  }
  if (url.pathname !== "/ui" && !url.pathname.startsWith("/ui/")) {
    return null;
  }

  const segments = url.pathname
    .split("/")
    .filter((segment) => segment.length > 0)
    .map((segment) => decodeURIComponent(segment));
  const auth = context.auth ?? createTokenProvider(context.sql);
  const session = await currentSession(request, auth);
  const secure = isSecure(request);

  if (segments.length === 1) {
    const query = url.searchParams.get("q") ?? "";
    const packages = await listPackages(context.sql, query, {
      includeInternal: session?.canAdmin ?? false,
    });
    return html(renderCataloguePage({ packages, query, session }));
  }

  if (segments[1] === "login") {
    if (segments.length !== 2) {
      return html(renderErrorPage(404, "route not found", session), 404);
    }
    if (request.method === "GET") {
      return html(renderLoginPage({ session, next: safeNext(url.searchParams.get("next")) }));
    }
    if (request.method === "POST") {
      const form = await request.formData();
      const token = form.get("token");
      const next = safeNext(typeof form.get("next") === "string" ? String(form.get("next")) : null);
      if (typeof token !== "string" || token.length === 0) {
        return html(renderLoginPage({ session, next, error: "token is required" }), 401);
      }
      const authenticated = await auth.authenticate(`Bearer ${token}`);
      if (authenticated === null) {
        return html(renderLoginPage({ session, next, error: "invalid or revoked token" }), 401);
      }
      return redirect(next, { "set-cookie": sessionCookie(token, secure) });
    }
    return html(renderErrorPage(405, "method not allowed", session), 405);
  }

  if (segments[1] === "logout") {
    if (request.method !== "POST") {
      return html(renderErrorPage(405, "method not allowed", session), 405);
    }
    return redirect("/ui", { "set-cookie": clearSessionCookie(secure) });
  }

  if (segments[1] === "tokens") {
    if (session === null) {
      return redirect("/ui/login?next=%2Fui%2Ftokens");
    }
    if (!session.canAdmin) {
      return html(renderErrorPage(403, "admin permission required", session), 403);
    }

    if (segments.length === 2 && request.method === "GET") {
      return html(
        renderTokensPage({
          session,
          tokens: await listTokens(context.sql),
          message: url.searchParams.get("message") ?? undefined,
        }),
      );
    }

    if (segments.length === 2 && request.method === "POST") {
      const form = await request.formData();
      const name = typeof form.get("name") === "string" ? String(form.get("name")).trim() : "";
      const permissions = normalizePermissions(form.getAll("permissions"));
      if (name.length === 0 || permissions === null) {
        return html(
          renderTokensPage({
            session,
            tokens: await listTokens(context.sql),
            error:
              name.length === 0
                ? "name is required"
                : "choose at least one of publish or admin",
          }),
          400,
        );
      }
      return html(
        renderTokensPage({
          session,
          tokens: await listTokens(context.sql),
          issued: await issueToken(context.sql, { name, permissions }),
        }),
      );
    }

    if (segments.length === 4 && segments[3] === "revoke" && request.method === "POST") {
      const id = segments[2]!;
      const revoked = /^\d+$/.test(id) ? await revokeToken(context.sql, id) : null;
      if (revoked === null) {
        return html(renderErrorPage(404, `token ${id} not found`, session), 404);
      }
      return redirect(`/ui/tokens?message=${encodeURIComponent(`Token ${revoked.name} revoked.`)}`);
    }

    return html(renderErrorPage(404, "route not found", session), 404);
  }

  if (segments[1] === "groups") {
    if (session === null) {
      return redirect("/ui/login?next=%2Fui%2Fgroups");
    }
    if (!session.canAdmin) {
      return html(renderErrorPage(403, "admin permission required", session), 403);
    }

    if (segments.length === 2 && request.method === "GET") {
      return html(
        renderGroupsPage({
          session,
          groups: await listGroups(context.sql),
          tokens: await listTokens(context.sql),
          message: url.searchParams.get("message") ?? undefined,
        }),
      );
    }

    if (segments.length === 2 && request.method === "POST") {
      const form = await request.formData();
      const name = normalizeGroupName(form.get("name"));
      const permissions = normalizePermissions(form.getAll("permissions"));
      if (name === null || permissions === null) {
        return html(
          renderGroupsPage({
            session,
            groups: await listGroups(context.sql),
            tokens: await listTokens(context.sql),
            error:
              name === null
                ? "name must be 1-64 characters of letters, digits, dot, dash or underscore"
                : "choose at least one of publish or admin",
          }),
          400,
        );
      }
      const created = await createGroup(context.sql, { name, permissions });
      if (created === null) {
        return html(
          renderGroupsPage({
            session,
            groups: await listGroups(context.sql),
            tokens: await listTokens(context.sql),
            error: `group ${name} already exists`,
          }),
          409,
        );
      }
      return redirect(`/ui/groups?message=${encodeURIComponent(`Group ${name} created.`)}`);
    }

    if (segments.length === 3 && segments[2] === "assign" && request.method === "POST") {
      const form = await request.formData();
      const id = typeof form.get("token") === "string" ? String(form.get("token")) : "";
      const group = normalizeGroupName(form.get("group"));
      const assigned =
        group !== null && /^\d+$/.test(id)
          ? await assignTokenGroup(context.sql, id, group)
          : false;
      if (!assigned) {
        return html(
          renderErrorPage(404, `token ${id} or group ${group ?? ""} not found`, session),
          404,
        );
      }
      return redirect(`/ui/groups?message=${encodeURIComponent(`Group ${group} assigned.`)}`);
    }

    if (
      segments.length === 6 &&
      segments[2] === "tokens" &&
      segments[5] === "remove" &&
      request.method === "POST"
    ) {
      const id = segments[3]!;
      const group = normalizeGroupName(segments[4]);
      const removed =
        group !== null && /^\d+$/.test(id)
          ? await removeTokenGroup(context.sql, id, group)
          : false;
      if (!removed) {
        return html(
          renderErrorPage(404, `token ${id} group ${segments[4]} not found`, session),
          404,
        );
      }
      return redirect(`/ui/groups?message=${encodeURIComponent(`Group ${group} removed.`)}`);
    }

    return html(renderErrorPage(404, "route not found", session), 404);
  }

  if (segments[1] === "audit") {
    if (segments.length !== 2) {
      return html(renderErrorPage(404, "route not found", session), 404);
    }
    if (session === null) {
      return redirect("/ui/login?next=%2Fui%2Faudit");
    }
    if (!session.canAdmin) {
      return html(renderErrorPage(403, "admin permission required", session), 403);
    }
    if (request.method !== "GET") {
      return html(renderErrorPage(405, "method not allowed", session), 405);
    }
    const packageFilter = (url.searchParams.get("package") ?? "").trim();
    const entries = await listAudit(
      context.sql,
      packageFilter === "" ? {} : { packageName: packageFilter },
    );
    return html(renderAuditPage({ session, entries, packageFilter }));
  }

  if (segments[1] === "publish") {
    if (segments.length !== 2) {
      return html(renderErrorPage(404, "route not found", session), 404);
    }
    if (request.method === "GET") {
      if (session === null) {
        return redirect("/ui/login?next=%2Fui%2Fpublish");
      }
      if (!session.canPublish) {
        return html(renderErrorPage(403, "publish permission required", session), 403);
      }
      return html(renderPublishPage({ session }));
    }
    if (request.method === "POST") {
      if (session === null) {
        return html(renderErrorPage(401, "authentication required to publish", session), 401);
      }
      if (!session.canPublish) {
        return html(renderErrorPage(403, "publish permission required", session), 403);
      }
      const form = await request.formData();
      const upload = form.get("archive");
      if (!(upload instanceof File) || upload.size === 0) {
        return html(renderPublishPage({ session, error: "archive is required" }), 400);
      }
      const bytes = new Uint8Array(await upload.arrayBuffer());
      if (bytes.byteLength > context.config.maxPackageBytes) {
        return html(renderPublishPage({ session, error: "package body is too large" }), 413);
      }
      try {
        const published = await publishPackage(context.sql, context.config, bytes);
        return redirect(
          `/ui/packages/${encodeURIComponent(published.name)}?published=${encodeURIComponent(published.version)}`,
        );
      } catch (error) {
        if (error instanceof HttpError) {
          return html(renderPublishPage({ session, error: `${error.code}: ${error.message}` }), error.status);
        }
        throw error;
      }
    }
    return html(renderErrorPage(405, "method not allowed", session), 405);
  }

  if (segments[1] === "packages" && segments.length >= 3) {
    const name = segments[2]!;
    const canAdmin = session?.canAdmin ?? false;

    if (segments.length === 3 && request.method === "GET") {
      const details = await getPackage(context.sql, name, {
        includeHidden: canAdmin,
        includeInternal: session !== null,
      });
      if (details === null) {
        return html(renderErrorPage(404, `package ${name} not found`, session), 404);
      }
      const published = url.searchParams.get("published");
      return html(
        renderPackagePage({
          details,
          session,
          message: published === null ? undefined : `Published ${name}@${published}.`,
          error: url.searchParams.get("error") ?? undefined,
        }),
      );
    }

    if (segments.length === 4 && segments[3] === "visibility" && request.method === "POST") {
      if (session === null) {
        return html(renderErrorPage(401, "authentication required", session), 401);
      }
      if (!canAdmin) {
        return html(renderErrorPage(403, "admin permission required", session), 403);
      }
      const visibility = await formValue(request, "visibility");
      if (visibility !== "public" && visibility !== "internal") {
        return html(renderErrorPage(400, "visibility must be public or internal", session), 400);
      }
      const updated = await setPackageVisibility(context.sql, name, visibility, session.tokenId);
      if (!updated) {
        return html(renderErrorPage(404, `package ${name} not found`, session), 404);
      }
      return redirect(
        `/ui/packages/${encodeURIComponent(name)}?message=${encodeURIComponent(`visibility changed to ${visibility}`)}`,
      );
    }

    if (segments.length === 5 && (segments[4] === "hide" || segments[4] === "delete")) {
      const version = segments[3]!;
      const action = segments[4]!;
      if (request.method !== "POST") {
        return html(renderErrorPage(405, "method not allowed", session), 405);
      }
      if (session === null) {
        return html(renderErrorPage(401, "authentication required", session), 401);
      }
      if (!canAdmin) {
        return html(renderErrorPage(403, "admin permission required", session), 403);
      }

      if (action === "hide") {
        const hidden = (await formValue(request, "hidden")) === "true";
        const updated = await setVersionHidden(context.sql, name, version, hidden, session.tokenId);
        if (!updated) {
          return html(renderErrorPage(404, `${name}@${version} not found`, session), 404);
        }
        return redirect(
          `/ui/packages/${encodeURIComponent(name)}?message=${encodeURIComponent(
            `${name}@${version} ${hidden ? "hidden" : "unhidden"}`,
          )}`,
        );
      }

      await recordDeletionAttempt(context.sql, name, version, session.tokenId);
      const details = await getPackage(context.sql, name, {
        includeHidden: true,
        includeInternal: true,
      });
      if (details === null) {
        return html(renderErrorPage(404, `package ${name} not found`, session), 404);
      }
      return html(
        renderPackagePage({
          details,
          session,
          error: "Released versions cannot be deleted. Hide the version instead.",
        }),
        409,
      );
    }
  }

  return html(renderErrorPage(404, "route not found", session), 404);
}
