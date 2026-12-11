# web/client-ui Specification

## Purpose

Defines the local web interface that lets a user browse, install and run DeclI applications in a browser while executing everything on the local machine.

## Requirements

### Requirement: Loopback-only server
`decli ui` SHALL serve the client interface on `http://127.0.0.1:7373` by default and SHALL refuse to bind to a non-loopback interface.

#### Scenario: Default launch
- **WHEN** the user runs `decli ui`
- **THEN** the interface is reachable at `127.0.0.1:7373` and nowhere else

#### Scenario: Non-loopback binding refused
- **WHEN** the user requests a non-loopback host
- **THEN** the command exits with a usage error and code `2` instead of exposing the interface

### Requirement: Application catalogue
The client interface SHALL list applications available from the configured registry together with locally installed applications and their installed versions.

#### Scenario: Installed application is marked
- **WHEN** an application is installed locally
- **THEN** the catalogue shows it as installed with its version

#### Scenario: Empty catalogue
- **WHEN** no registry is configured and nothing is installed
- **THEN** the catalogue shows an empty state without failing

### Requirement: Install and run from the browser
The interface SHALL allow installing a selected version and running a command through a generated form. The execution result and exit code SHALL match the same operation performed through the CLI.

#### Scenario: Run parity
- **WHEN** the user runs `status` from the browser for an installed application
- **THEN** the displayed output and exit code equal those of `decli run <name> status`

#### Scenario: Install updates the list
- **WHEN** the user installs an application from the catalogue
- **THEN** the application appears as installed without restarting the server

### Requirement: Local request protection
The local API SHALL validate the request Origin against the loopback address and SHALL require a per-session token for state-changing operations. Requests that fail these checks SHALL be rejected.

#### Scenario: Foreign origin rejected
- **WHEN** a page from another origin submits an install request
- **THEN** the local API rejects it and no installation occurs

#### Scenario: Missing session token
- **WHEN** a state-changing request arrives without the session token
- **THEN** the API responds with an authorization error

### Requirement: Local execution boundary
The client interface SHALL NOT expose command execution, file access or stored credentials to non-loopback clients, and SHALL NOT send local file contents to the registry unless the command itself performs that request.

#### Scenario: Registry does not receive local files
- **WHEN** the user runs a local command from the interface
- **THEN** the registry receives no local command output or file data

### Requirement: UI bundle acquisition
`decli ui` SHALL obtain a separate, versioned client UI static build compatible with the running client from the configured distribution source and SHALL cache it by version. If no cached build exists and the source is unavailable, the command SHALL fail with exit code `1` and an explicit error naming the missing UI.

#### Scenario: First launch downloads
- **WHEN** `decli ui` runs with no cached UI and a reachable source
- **THEN** the compatible build is downloaded, verified and cached before the server starts

#### Scenario: No cache and no network
- **WHEN** `decli ui` runs offline with no cached UI build
- **THEN** the command exits with code `1` and a clear message instead of starting an empty interface

### Requirement: UI bundle verification and offline reuse
Before serving a UI build, the client SHALL verify its digest and its compatibility with the client version. A mismatched or corrupted build SHALL be rejected. A verified cached build SHALL be served without network access.

#### Scenario: Corrupted cache
- **WHEN** a cached UI build no longer matches its recorded digest
- **THEN** the client refuses to serve it, reports the corruption and exits with code `1`

#### Scenario: Offline cached launch
- **WHEN** a verified UI build is cached and the distribution source is unreachable
- **THEN** `decli ui` starts and serves the cached build

#### Scenario: Incompatible build
- **WHEN** the available UI build requires a newer client version
- **THEN** the client rejects it, reports the required version and exits with code `1`

### Requirement: Versioned local API

The client SHALL expose the interface's API as JSON under `/api/v1` on the same loopback origin as the served UI. A UI build that declares a different API version SHALL be rejected before it is served.

#### Scenario: Matching API version

- **WHEN** a cached UI build declares API version `1` and the client serves API version `1`
- **THEN** the interface loads and its API requests are handled

#### Scenario: Mismatched API version

- **WHEN** a UI build declares an API version the client does not serve
- **THEN** the client rejects the build, reports both versions and exits with code `1`

### Requirement: Application catalogue API

The local API SHALL return installed applications with their versions and runnable commands, and SHALL merge registry results when the configured registry is reachable. A registry failure SHALL NOT fail the catalogue request.

#### Scenario: Registry unavailable

- **WHEN** the catalogue is requested while the registry is unreachable
- **THEN** the response still lists installed applications and marks the registry unavailable

#### Scenario: Installed commands listed

- **WHEN** an installed application exposes several commands
- **THEN** the catalogue detail lists each non-hidden command with its arguments and options

### Requirement: Run result contract

A command started through the local API SHALL execute the same way as `decli run <name> <command>` and SHALL report its standard output, standard error and exit code unchanged. Output from separate runs SHALL NOT be mixed.

#### Scenario: Exit code and output parity

- **WHEN** the user runs `status` for an installed application from the interface and through the CLI
- **THEN** both report the same standard output, standard error and exit code

#### Scenario: Concurrent runs are isolated

- **WHEN** two commands run at the same time
- **THEN** each result contains only its own output and exit code

#### Scenario: Output exceeds the buffer

- **WHEN** a command writes more output than the client retains
- **THEN** the result is marked truncated and the exit code is still reported

### Requirement: Session token lifetime

Each `decli ui` launch SHALL generate a new session token, deliver it only to pages served from the loopback origin, and require it on local API requests. The token SHALL NOT be persisted, logged or placed in a URL, and a token from an earlier launch SHALL be rejected.

#### Scenario: Restart invalidates the token

- **WHEN** a request carries the token of a previous `decli ui` launch
- **THEN** the API responds with an authorization error

#### Scenario: Token stays out of persisted state

- **WHEN** the session token has been issued and used
- **THEN** it appears in no cached file, log line or request URL

### Requirement: Atomic UI cache updates

The client SHALL download and verify a UI build in a temporary location and SHALL make it servable only after every file and its manifest are complete. An interrupted or failed update SHALL leave the previous verified build in use or no usable build, never a partial one.

#### Scenario: Interrupted download

- **WHEN** a UI build download fails partway through
- **THEN** the interface is not served from the partial files and the next launch retries the download

#### Scenario: Verified build survives a failed update

- **WHEN** a verified cached build exists and a newer download fails verification
- **THEN** the cached build remains usable

### Requirement: UI preload during install

When a UI source is configured through `--ui-source` or `DECLI_UI_SOURCE`, `decli install` SHALL preload a compatible UI build after the package is verified and installed, so the first `decli ui` launch can run offline. A preload failure SHALL NOT fail the installation, remove the installed package or change the install exit code; it SHALL be reported as a warning. Without a configured source the install SHALL NOT attempt a download.

#### Scenario: First offline launch after install

- **WHEN** `decli install` runs with a reachable UI source and no cached build
- **THEN** the verified build is cached under `DECLI_HOME/ui`
- **AND** `decli ui` starts from that cache without network access

#### Scenario: Preload failure keeps the install successful

- **WHEN** the UI source is unreachable during `decli install`
- **THEN** the package stays installed and the command exits with code `0`
- **AND** a warning names the failed preload

#### Scenario: No configured source

- **WHEN** neither `--ui-source` nor `DECLI_UI_SOURCE` is set
- **THEN** the install performs no UI download and reports no warning

#### Scenario: Verified cache is reused

- **WHEN** a compatible verified build is already cached
- **THEN** the preload verifies and reuses it without downloading files again
