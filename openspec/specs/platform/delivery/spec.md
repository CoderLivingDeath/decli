# platform/delivery Specification

## Purpose

Defines how the DeclI platform is delivered over time, so that large platform areas are built in verified increments instead of one unreviewable release.

## Requirements

### Requirement: Ordered stages
Platform work SHALL follow the stage order recorded in the roadmap: core runtime, registry and client, web interfaces, streaming runtime, workflow engine, adaptive generation, extended distribution. A stage SHALL NOT depend on capabilities planned for a later stage.

#### Scenario: Stage dependencies point backwards
- **WHEN** a change proposed for stage 04 needs a behaviour that only stage 06 introduces
- **THEN** the change is rejected or re-scoped until the dependency is satisfied by an earlier stage

#### Scenario: Out-of-order work is explicit
- **WHEN** a stage must be split or reordered
- **THEN** the roadmap and the affected change record the reordering and its consequences

### Requirement: Each stage ships as its own change
Every stage SHALL be implemented through one or more OpenSpec changes that carry their own delta specs, design and tasks. A stage SHALL NOT be delivered as a single change spanning multiple stages.

#### Scenario: Stage produces a reviewable plan
- **WHEN** implementation of a stage begins
- **THEN** an OpenSpec change exists that names the capabilities added or modified by that stage

#### Scenario: Stage change does not reopen earlier stages
- **WHEN** a stage change introduces a new capability
- **THEN** it extends earlier capabilities through deltas instead of rewriting their committed history

### Requirement: Every stage declares an MVP cut
A stage SHALL name the minimal subset that ships first and the items deliberately deferred. Deferred items SHALL remain tracked in the roadmap with when they will be revisited rather than disappearing.

#### Scenario: Deferred item stays visible
- **WHEN** a stage ships without one of its planned features
- **THEN** the roadmap lists that feature as deferred with the timing or the stage that will pick it up

#### Scenario: MVP is independently useful
- **WHEN** the MVP of a stage ships
- **THEN** a user can complete the stage's primary scenario end to end without a feature deferred to a later stage

### Requirement: Stage completion has explicit exit criteria
A stage SHALL be considered complete only when its recorded exit criteria are met, its tests pass, and previously shipped public interfaces still behave as specified.

#### Scenario: Criteria gate completion
- **WHEN** all planned code for a stage is written but an exit criterion is unmet
- **THEN** the stage remains open in the roadmap

#### Scenario: Compatibility is part of completion
- **WHEN** a stage passes its own tests but breaks an earlier public interface
- **THEN** the stage is not complete until the regression is fixed or the break is approved as a documented change

### Requirement: Roadmap changes are themselves planned
Removing, merging or reordering a stage, or changing a stage's exit criteria, SHALL be recorded through an OpenSpec change before affected implementation changes are planned.

#### Scenario: Stage removal is recorded
- **WHEN** a stage is dropped from the roadmap
- **THEN** a change records the removal, its rationale and the migration of affected planned work

#### Scenario: Criteria change is recorded
- **WHEN** a stage's exit criteria are relaxed or tightened
- **THEN** the roadmap and the change that modified them state the old and new criteria
