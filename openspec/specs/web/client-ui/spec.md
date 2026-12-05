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
