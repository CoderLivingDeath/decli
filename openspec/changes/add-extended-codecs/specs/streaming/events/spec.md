# Spec Delta

## ADDED Requirements

### Requirement: SSE response framing

The HTTP binding SHALL support an SSE response for the same one-way session. Each result event SHALL be written as one `event: decli` record with one JSON `data:` line and a terminating blank line. A record SHALL NOT carry `id:` or `retry:`.

#### Scenario: Same result stream over SSE

- **WHEN** the same fixture is sent as NDJSON accepted as `text/event-stream`
- **THEN** the SSE records carry the same result events in the same order as the NDJSON response

#### Scenario: Record framing

- **WHEN** a result event is written
- **THEN** it appears as one `event: decli` record with a single JSON `data:` line and no `id:` or `retry:`

### Requirement: SSE session lifecycle

A `POST /v1/streams` request with `accept: text/event-stream` SHALL receive the result stream as `text/event-stream`. `stream.ready` SHALL be the first record and `stream.summary` the last, then the response SHALL close. An unacceptable `accept` SHALL be rejected with `406` and an unsupported request body codec with `415`, before the body is applied.

#### Scenario: Summary closes the response

- **WHEN** `stream.summary` is written
- **THEN** the server closes the response and sends no later record

#### Scenario: Rejection preserved

- **WHEN** the producer stream is rejected
- **THEN** the SSE response carries `stream.error` followed by `stream.summary`

#### Scenario: Unsupported accept

- **WHEN** `accept` allows neither `text/event-stream` nor the NDJSON response
- **THEN** the request fails with `406` and no event is applied

### Requirement: WebSocket session binding

The HTTP server SHALL expose the one-way session at `GET /v1/streams/ws` under the subprotocol `decli.stream.v1`. One connection SHALL carry exactly one session. The client SHALL send one text frame per producer event and the server SHALL send one text frame per result event, closing with code `1000` after `stream.summary`. No reconnect or resume SHALL be provided.

#### Scenario: Same stream over WebSocket

- **WHEN** the fixture is sent as text frames over one WebSocket connection
- **THEN** the result frames carry the same events, committed commands and revisions as the stdio and HTTP sessions

#### Scenario: Wrong subprotocol

- **WHEN** the client requests no subprotocol or another subprotocol
- **THEN** the request fails with HTTP `400` and no session starts

#### Scenario: Session ends after summary

- **WHEN** the server writes `stream.summary`
- **THEN** it closes the connection with code `1000` and accepts no further frame

#### Scenario: No second session on one connection

- **WHEN** a client sends an event after the summary
- **THEN** the server applies nothing

### Requirement: WebSocket frame rejection

A binary frame SHALL produce `stream.error` with `codec_unsupported_construct` and `stream.summary`, then close with `1003`. A malformed or oversized frame SHALL produce the matching codec error and `stream.summary`, then close with `1002`. No event after the failure SHALL be applied.

#### Scenario: Binary frame

- **WHEN** the client sends a binary frame
- **THEN** the server reports `codec_unsupported_construct`, sends `stream.summary` and closes with `1003`

#### Scenario: Malformed frame

- **WHEN** a text frame fails to decode
- **THEN** the server sends the codec error and `stream.summary` and closes with `1002`
