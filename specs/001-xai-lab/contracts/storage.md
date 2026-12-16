# Contract: Local Storage (IndexedDB via Dexie)

**Feature**: `001-xai-lab` | **Date**: 2026-08-17

This store holds everything the constitution forbids from leaving the device: samples, embeddings,
trained weights, and generated explanations. Its contract is therefore as much a privacy boundary as
a persistence layer.

Field definitions live in [data-model.md](../data-model.md). This document specifies the callable
surface, the migration rules, and the quota behaviour.

---

## Schema versions

```ts
// src/lib/db.ts
db.version(1).stores({
  projects:     'id, ownerId, updatedAt',
  classes:      'id, projectId, [projectId+order]',
  samples:      'id, projectId, classId, [projectId+classId], capturedAt',
  models:       'runId, projectId, status',
  explanations: 'id, runId, [runId+frameHash+classId+method], computedAt',
})

// Version 2 (T089) adds `models.metrics: RunMetrics | null`. Indexes are
// unchanged — nothing queries by it — so the version bump exists solely to carry
// the defaulting upgrade the rules below require.
db.version(2).stores({ /* identical to version 1 */ })
  .upgrade(tx => tx.table('models').toCollection().modify(r => { r.metrics ??= null }))

// Version 3 removes the old owner index and ownerId from existing projects.
db.version(3).stores({
  projects:     'id, updatedAt',
  classes:      'id, projectId, [projectId+order]',
  samples:      'id, projectId, classId, [projectId+classId], capturedAt',
  models:       'runId, projectId, status',
  explanations: 'id, runId, [runId+frameHash+classId+method], computedAt',
}).upgrade(tx => tx.table('projects').toCollection().modify(project => { delete project.ownerId }))
```

`models.metrics` holds the per-class counts and accuracies, the confusion matrix, the overall
accuracy, the imbalance ratio, the backbone width and the epoch count for one finished run.

Run metrics are stored locally for comparison; there is no remote training-run copy.

A run recorded before version 2 keeps `metrics: null`. It is not backfilled and cannot be: the
embeddings it was evaluated against are not retained, so the figures no longer exist. `null` says so,
and the interface offers a retrain rather than inventing zeros that would read as a model that got
everything wrong.

**Migration rules**:

- A schema change **must** ship a Dexie upgrade function. A learner's captured samples are
  unrecoverable if lost — nothing is backed up, by design — so a destructive migration is a defect.
- Adding a field is a version bump with a defaulting upgrade. Removing or retyping a field requires a
  migration that preserves the underlying image blobs even if the derived data is discarded.
- Embeddings are derived data and **may** be discarded and recomputed. Image blobs may not.
- Version 3 removes `ownerId` from existing projects without deleting projects or image blobs.
  Projects formerly associated with any account become visible in the same browser profile.

---

## Callable surface

```ts
// Projects
createProject(name: string): Promise<Project>
listProjects(): Promise<Project[]>
deleteProject(id: string): Promise<void>              // cascades; see D1

// Classes
addClass(projectId: string, name: string): Promise<ClassRecord>
renameClass(id: string, name: string): Promise<void>  // see D2
reorderClasses(projectId: string, orderedIds: string[]): Promise<void>
deleteClass(id: string): Promise<void>                // cascades to its samples

// Samples
addSample(input: NewSample): Promise<SampleRecord>    // see D3, D4
listSamples(projectId: string, classId?: string): Promise<SampleRecord[]>
deleteSample(id: string): Promise<void>
countSamplesByClass(projectId: string): Promise<Record<string, number>>

// Models
saveModel(record: NewModel): Promise<void>
markModelReady(runId: string, metrics?: RunMetrics): Promise<void>
loadModelRecord(runId: string): Promise<ModelRecord | undefined>
markModelFailed(runId: string): Promise<void>
listStaleTrainingModels(): Promise<ModelRecord[]>     // see D5
listFinishedRuns(projectId: string): Promise<ModelRecord[]>  // see D11

// Explanations
cacheExplanation(record: NewExplanation): Promise<void>
findExplanation(key: ExplanationKey): Promise<ExplanationRecord | undefined>
listExplanationsForRun(runId: string): Promise<ExplanationRecord[]>  // see D12
pruneExplanations(runId: string, keep: number): Promise<void>

// Storage budget
estimateStorage(): Promise<StorageEstimate>           // see D6
requestPersistence(): Promise<boolean>
```

---

## Behavioural obligations

| # | Obligation |
|---|---|
| **D1** | `deleteProject` deletes its classes, samples, models, saved TensorFlow.js artifacts under `indexeddb://`, and cached explanations, in a single transaction. A partially deleted project must not be observable. |
| **D2** | `renameClass` changes only `classes.name`. It must not touch `training_runs`, which reference `classId`. A class renamed after training keeps its figures correctly attributed. |
| **D3** | `addSample` rejects a class that does not belong to the given project, and rejects a duplicate class name within a project case-insensitively. |
| **D4** | `addSample` computes and stores the pooled embedding at capture time, tagged with `embeddingAlpha`. If the project's `backboneAlpha` later changes, existing embeddings are marked stale and recomputed lazily with progress shown — never blocking, never silently mixing embeddings from different backbones. |
| **D5** | `listStaleTrainingModels` returns records left in `status: 'training'` by an interrupted session. The application must report these as unfinished and offer a restart, and must never load one for inference (FR-050). |
| **D6** | `estimateStorage` wraps `navigator.storage.estimate()`. Callers must warn at 80% of quota and refuse new captures at 95%, offering project deletion to reclaim room (FR-049). Where the API is unavailable, it reports `unknown` and the interface degrades to a generic warning rather than pretending to know. |
| **D7** | A quota error during a capture burst must be caught, must stop the burst, must keep every sample already written, and must tell the learner exactly how many were saved. Losing captured samples silently is the worst failure mode this product has. |
| **D8** | `findExplanation` keys on `(runId, frameHash, classId, method)` plus the method's parameters. A cached map computed with a different grid size or target layer is a miss, not a hit. |
| **D9** | Projects are accessible to anyone using the same browser profile; there is no owner or account-based isolation. |
| **D10** | No function in this module may send data anywhere. |
| **D11** | `listFinishedRuns` returns only records that are `ready` **and** carry `metrics`, newest first. A run that did not finish has no figures worth comparing, and offering one would be the same defect FR-050 forbids in the predictor, one screen over. |
| **D12** | `listExplanationsForRun` returns the cached explanations for a run, so the lesson prerequisites (FR-037) can ask whether a learner has in fact explained a frame, and whether she ran **both** methods on the *same* frame. Records rather than a count, because the caller must group them by `frameHash` — both methods on one frame is the comparison the module asks for; one method on two frames is not. |

D9 is important on shared devices: a browser profile is not a private account.

---

## Required test scenarios

1. **D1** — after `deleteProject`, no class, sample, model artifact, or cached explanation for that
   project remains.
2. **D2** — rename a class after training; the run's per-class figures still resolve to the right
   class.
3. **D4** — switch `backboneAlpha`; embeddings are marked stale, recomputed, and never mixed across
   alphas within one training run.
4. **D5** — simulate an interrupted training; the record is reported unfinished and refused for
   inference.
5. **D7** — inject a quota error mid-burst; samples already written survive and the reported count
   matches what was stored.
6. **D8** — request an explanation with a changed grid size; the cache misses.
7. **D9** — migrate projects from different former owners in one browser profile; all remain visible.
8. **D10** — confirm storage operations do not make network calls.
9. **Migration** — upgrade a version-1 or version-2 database to version 3; projects and image blobs survive and `ownerId` is removed.
