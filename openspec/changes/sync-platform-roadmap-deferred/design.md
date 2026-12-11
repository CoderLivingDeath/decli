# Design

## Context

The roadmap is the plan of record for stage order, MVP cuts and deferred work, while `openspec/specs/` is the source of truth for behaviour. Two drifts accumulated after stage 02 was archived:

- `add-platform-test-harness` remained in section 6 as a prerequisite "before stage 02", although no OpenSpec change with that name was ever created.
- `distribution/cache` requires garbage collection, but it is not listed among stage 02 deferred items; administrator token issuance was listed there too, but it is now implemented under `registry/auth`.

## Decisions

### D1. Delete the harness task instead of implementing or renaming it

The harness was a prerequisite for exercising stage 02, not a user-facing capability. Stage 02 tests now create temporary directories, generate Ed25519 keys, serve a local registry and run PostgreSQL integration tests when `DATABASE_URL` is set. Extracting a shared harness module would be a refactor with no behavioural value.

Alternatives: implement `add-platform-test-harness` as a change (rejected — the described coverage already exists); rename it to a "shared harness extraction" remainder (rejected — creates a new task without a present need).

### D2. Track GC as a stage 02 deferred item

Garbage collection belongs to stage 02 capability `distribution/cache`, whose MVP is archived. It returns after that MVP, so the deferred list is the correct place; no new stage or change name is invented. Token issuance is no longer deferred because it is implemented.

## Risks

- The roadmap could drift again if later changes add requirements without updating section 6. The existing `platform/delivery` rule (deferred items stay visible) remains the guard; no new mechanism is added.
