# Spec Delta

## ADDED Requirements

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
