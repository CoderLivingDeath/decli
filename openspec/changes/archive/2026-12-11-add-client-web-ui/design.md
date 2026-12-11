# Design

## Context

See `proposal.md` — Why.

- `apps/client/src/bin/decli.ts` already dispatches reserved platform verbs before config loading; `ui` is in the roadmap verb list but not in `PLATFORM_VERBS`.
- `runPlatformCommand("run", ...)` calls `runCli` in-process with `stdout`/`stderr` sinks, resolves one installed version from the local store, verifies its blob and returns the runtime exit code.
- The runtime binds typed values from an argv array (`packages/core/src/runtime`). Handlers may write directly to `process.stdout`, not only through the sink.
- `web/client-ui` and `web/forms` already define the external behaviour; this design only fills the gaps the specs leave open.
- ADR-0005 fixes loopback, Origin/CSRF and a session token; ADR-0010 fixes a separately delivered UI build verified by digest and cached by version.

## Goals / Non-Goals

**Goals:**

- A single `decli ui` command that starts a loopback-only server and serves a verified UI build.
- A small, versioned local API that the separately built UI can rely on.
- Guaranteed CLI/UI execution parity for exit code and output.
- A cache that survives offline restarts, never serves a partial build and fails loudly when the build is missing.
- Form generation from the loaded specification with no second declaration.

**Non-Goals:**

- Streaming output and transports from stages 04 and 07; the MVP polls a completed-output buffer.
- Preloading the UI at install time, a config editor, audit screens or a form designer.
- Signing UI builds; integrity is digest-based, as in ADR-0010.
- Multi-registry aggregation, authentication to the local UI and remote access.
- Changes to `packages/core`, the registry service or stored package formats.

## Decisions

### D1. Command dispatch and process layout

`ui` joins `PLATFORM_VERBS`; the existing rule stays: it is a platform verb only when no file with that name exists in `cwd`. `decli ui` accepts `--host` (default `127.0.0.1`) and `--port` (default `7373`). The host is validated before binding: only `127.0.0.1`, `localhost` and `::1` are accepted, anything else is a usage error with code `2`. There is no way to bind a wildcard address.

Server code lives in `apps/client/src/ui/` (`server.ts`, `session.ts`, `guard.ts`, `runs.ts`, `build-cache.ts`, `static.ts`). It is client-side code, so Bun-only APIs are allowed. The React/Vite sources live in `apps/client-web/` and are built separately; the server only reads a cached build.

Alternative: put the server in `packages/core` — rejected, core stays Node-compatible and knows nothing about the platform.

### D2. Local API v1

All responses are JSON with `Content-Type: application/json`; errors use `{"error":{"code","message"}}`. The API is versioned by an integer that the UI build declares.

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/v1/apps?q=` | installed apps, merged with registry results when reachable |
| `GET` | `/api/v1/apps/{name}` | installed versions, available versions, runnable commands |
| `GET` | `/api/v1/apps/{name}/commands/{command}` | normalized command descriptor |
| `POST` | `/api/v1/installs` | install `{name, version}` from the configured registry |
| `POST` | `/api/v1/runs` | start `{app, version?, command, values}`, returns `202 {runId}` |
| `GET` | `/api/v1/runs/{runId}` | `{status, stdout, stderr, exitCode, truncated, startedAt, finishedAt}` |
| `POST` | `/api/v1/runs/{runId}/cancel` | terminate a running command |
| `GET` | `/api/v1/health` | liveness for tests and operators |

Catalogue reads consult the local store first and then the registry. A registry error is not a catalogue error: the response carries `registry: {status: "unavailable", message}` and still lists installed applications. Command descriptors come from loading the installed config with `loadConfig`; no descriptor is stored.

Install reuses `runPlatformCommand("install", [reference], sinks)` and returns the captured message. Installs are serialized through one promise chain because the local store opens a SQLite handle per operation. Failure keeps the previous state and returns the CLI error message with status `502` for registry errors and `400` for bad references.

Runs are held in memory with a generated id and a finished-status retention of the last 20 runs or 10 minutes, whichever ends first. Run state is not persisted; restarting the server drops history, matching the CLI.

Alternative: REST resources per command execution or a task queue — rejected as unnecessary for a single-user local server.

### D3. Execution through the CLI entry point

Each run spawns the current `decli` entry point with `run <name>[@version] <command> ...argv` using `Bun.spawn` with an argument array and no shell. The entry point is `process.execPath` when the process is a compiled binary, otherwise `process.execPath` plus `Bun.main`. Spawn cwd is the server's cwd and the environment is inherited, so hooks, storages and `cwd`-relative paths behave as in the terminal.

Output is decoded as UTF-8 and accumulated per stream with a 1 MiB cap; beyond the cap the buffer stops growing, `truncated` becomes `true` and the child is not killed. The child's exit code is returned unchanged (`0`, `1`, `2` or a clamped handler value). Concurrent runs are independent processes and do not share buffers. Child processes are killed when the server shuts down.

Alternative: call `runPlatformCommand("run", ...)` in-process with captured sinks — rejected because handlers that write to `process.stdout` bypass sinks, and a handler crash or `process.exit` would take down the UI server. The child process makes parity structural.

Alternative: interpret the command in the web server and validate values there — rejected; it duplicates binding and would drift from the CLI.

### D4. Session token

At startup the server generates 32 random bytes encoded as base64url. The build is served from `/` and `/assets/*`; only the HTML response is personalized: the token is inserted into a `<meta name="decli-session">` tag with `Cache-Control: no-store`. Assets stay cacheable and token-free.

Every `/api/v1` request must carry `X-Decli-Session` equal to the current token. Comparison uses a constant-time comparison. Missing or stale token returns `401 {"error":{"code":"unauthorized"}}` before any work happens. The token is never written to disk, logs, error messages or URLs; restarting `decli ui` invalidates the previous token.

Alternative: cookie-scoped token — rejected; a header avoids cookie scope and `SameSite` reasoning and keeps the token out of the HTML response cache.

Alternative: token in the URL — rejected; it leaks through history, referrers and logs.

### D5. Host, Origin and CORS

Before routing, every request must pass a Host allowlist: `127.0.0.1:<port>`, `localhost:<port>` or `[::1]:<port>` for the bound port. This defeats DNS rebinding, where a foreign hostname resolves to `127.0.0.1`.

State-changing requests (`POST`, `PUT`, `PATCH`, `DELETE`) additionally require an `Origin` header equal to `http://` plus the request Host. A missing or foreign Origin returns `403` and performs no action; `Sec-Fetch-Site: cross-site` is rejected for the same reason. `GET` requests do not require Origin, because navigation and tests send none.

The server never emits `Access-Control-Allow-Origin`, `Access-Control-Allow-Credentials` or preflight handling. Without CORS headers a foreign page cannot read API responses even if it guesses the port, and cannot send non-simple requests.

Alternative: CSRF cookies and double-submit tokens — rejected; no cookies are used at all, so the header token is the whole defence.

### D6. UI build source, verification and cache

The source is `--ui-source <url>` or `DECLI_UI_SOURCE`; there is no built-in default in the MVP. Non-loopback sources must use `https:`; plain `http:` is accepted only for loopback hosts so tests can serve a fixture build. A missing source with no cache is the "UI build is not available" error from the spec.

The source exposes `<base>/manifest.json`:

```json
{
  "version": "1.2.0",
  "apiVersion": 1,
  "clientVersion": "^0.1.0",
  "files": [{"path": "index.html", "sha256": "...", "size": 512}]
}
```

Startup order:

1. Read cached manifests under `DECLI_HOME/ui/<version>/` and pick the highest build whose `apiVersion` equals the local API version and whose `clientVersion` accepts the running client.
2. Verify every listed file of that build exists and matches its digest. Failure is a hard error: report the path and exit with code `1` instead of silently falling back to an older build.
3. If no compatible build is cached, fetch the manifest, require matching `apiVersion` and `clientVersion`, download every listed file, verify size and digest, write them into `ui/.tmp-<random>/`, write `manifest.json` last and rename the directory into place.
4. If a cached build is incompatible or the download fails, leave the existing cache untouched and report the reason with exit code `1`.

A partially downloaded build stays in `.tmp-*` and is cleaned on the next start; it is never served. File digests are re-verified before each launch, so corruption after caching is detected offline. The manifest digest protects against corrupted transfers but not against a compromised source; build signing is out of scope, as recorded in ADR-0010.

Alternative: cache a `tar.gz` and extract per launch — rejected; doubles disk usage and adds extraction time to every launch.

Alternative: one `latest` pointer file — rejected; scanning a handful of version directories is cheap and survives an interrupted rename.

### D7. Forms and descriptors

`packages/sdk` exposes `describeApp(config)`: a JSON-safe descriptor of groups and commands with args/options (name, type, description, required, default, choices, variadic/repeatable, env, deprecated, hidden). It reads the loaded `CliConfig` the runtime already produces; it does not re-parse files or introduce a second schema. `packages/ui-forms` renders React fields from that descriptor and is consumed only by `apps/client-web`.

The API returns descriptors per command. Hidden commands are omitted from listings; deprecated commands are marked. A command with a value type the form renderer does not know is returned with `runnable: false` and a `reason`; the UI then shows the exact `decli run ...` invocation instead of a partial form.

Submission posts field values keyed by argument order and option name. The server builds argv without coercion:

- positional arguments in declaration order, including variadic values consecutively;
- options as `--name value`, repeated for repeatable options;
- booleans as `--name` for true and `--no-name` for false, matching the runtime parser;
- unset optional fields omitted entirely, so declared defaults apply;
- `json` fields passed as the raw text, which the runtime parses and rejects with its own message.

Coercion, validation order and error text therefore come from the runtime, not the web layer. An exit code of `2` is shown as a form error with the CLI message; other codes are shown as run output.

Alternative: typed JSON values validated in the browser — rejected; it would duplicate coercion and diverge on edge cases such as `int` overflow or `path` resolution.

Alternative: generate forms on the server — rejected; the UI is a static React build and descriptors are already JSON.

### D8. Static serving

`/` returns the cached `index.html` with the session meta tag and `Cache-Control: no-store`. Paths under `/assets/` are resolved inside the build directory, traversal outside it returns `404`, and content types come from a small extension map. Unknown non-API paths fall back to `index.html` only when the path has no file extension, so client-side routing cannot mask a missing asset. Responses include `X-Content-Type-Options: nosniff` and a restrictive `Content-Security-Policy` that allows only same-origin scripts and styles.

### D9. Tests

Unit tests (no network): host/Origin/token guards, argv mapping for every value type, descriptor shape, manifest verification, cache atomicity with a temp `DECLI_HOME`, output truncation.

End-to-end tests: a fixture UI build served by a loopback `Bun.serve`, `decli ui` started as a child process, page fetch without a token, install/run round trip against a fixture package and a fixture registry, offline restart from cache, corrupted cache and incompatible API version.

## Risks / Trade-offs

- **Any local process can read the token from the served HTML** → the token defends against browser origins, not against local processes that already have the user's rights and can call `decli` directly. Documented as a boundary, not a bug.
- **DNS rebinding** → Host allowlist plus Origin equality for mutations.
- **Handler writes unbounded output** → per-stream cap with a `truncated` flag and full exit code.
- **Orphaned child processes** → track children and kill them on server shutdown.
- **Handler calls `process.exit`** → isolated in the child; the run reports the resulting exit code.
- **Installs race with runs** → installs are serialized; runs only read installed data, and a version removed mid-run keeps its process alive.
- **UI source is compromised** → digests detect corruption, not malicious builds; HTTPS is required off-loopback and signing remains future work per ADR-0010.
- **Child entry resolution differs in dev and compiled binaries** → resolve once at startup and cover both shapes with a test; fail with a clear message if unresolved.
- **Windows paths and quoting** → argument arrays, no shell, `node:path`; form values never pass through a command line string.
- **Server restart loses run history** → documented; matches CLI semantics and avoids a new persistence layer.
- **A stale browser tab after restart** → the old token returns `401`; the UI tells the user to reload.

## Migration Plan

1. Ship the `ui` verb and server; existing commands are untouched.
2. Publish the first compatible static build to the configured source; the client creates `DECLI_HOME/ui/` on first launch.
3. Rollback is removing the command; cached UI directories and run buffers are disposable, and no user data or package store changes are involved.

## Open Questions

- Where published UI builds will be hosted, and whether a default source URL ships later. The MVP works with an explicit source, so this does not change the specs or tasks.
