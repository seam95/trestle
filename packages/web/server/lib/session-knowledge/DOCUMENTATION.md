# Session Knowledge (`server/lib/session-knowledge`)

Session knowledge owns the project-context pins a user attaches to a session,
the response-style instruction, and the text injected into Pi's system prompt.

## Ownership

- `runtime.ts` owns pin persistence, project note/plan collection, memory title
  summaries, entry rendering, and `buildPromptInjection()`.
- `session-pins-store.ts` owns the cross-process `session-pins.json` store:
  locking, one-time migration, symlink refusal, atomic `0600` writes, bounds,
  and per-session removal.
- `contracts.ts` defines dependency and entry shapes; `guards.ts` validates
  route inputs; `ui-blocks-guidance.ts` holds UI block instructions.
- `routes.ts` exposes sync, summary, and pin endpoints.
- Project notes and plans come from `../project-context/runtime.js`.
- Fixed subagent and delegation instructions belong to the toggleable delegation
  extension (`../pi/extensions/delegation.ts`), not to session knowledge, so
  disabling the built-in subagents plugin removes them without touching pinned
  project notes, plans, or response styles.

## Invariants

1. Pins and the response style live in `<PIALO_DATA_DIR>/session-pins.json`,
   keyed by session id. `session-metadata.json` is read once for migration and
   is never modified.
2. Every read and read-modify-write runs under `file-lock.ts`. The data
   directory and target file are `lstat`-checked before use; a symlink is
   refused. Writes use a same-directory temporary file, `fsync`, `rename`, and
   `chmod 0600`.
3. Per session the store keeps at most 200 notes, 200 plans, and 4000
   characters of response style. Corrupt JSON is renamed to
   `.corrupt-<timestamp>` and the store continues empty.
4. Deleting a session, cold or live, awaits `sessionPinsStore.remove()` through
   the host's `onSessionDeleted` hook.
5. `sync()` validates that the directory resolves to a registered project or
   the chats scope. `summary` returns `500` when the store cannot be read.
6. Injection reads the stored pins, resolves the project from the current
   session directory, and returns pinned notes, pinned plan bodies, and the
   response style. A failed read throws so the extension can warn and leave the
   prompt unchanged.
7. Injected text is returned through `before_agent_start`; it is never appended
   to the transcript.

## Decisions

### Why pins moved out of session metadata

The old pins were one field in a large metadata document rewritten by unrelated
features. Concurrent pin writes could lose each other, and deleting a session
did not reliably remove them. A dedicated file with a cross-process lock and a
one-time import gives one owner and one atomic write per change.

### Why migration is read-only for the old file

The metadata store still serves titles and other session data. Rewriting it
during migration would put a second writer in that file. The importer copies
`pialo.project_context_pins` and leaves the source untouched, so a rollback
still has the old values.

### Why injection is a system prompt append

Pi replaces the system prompt for the turn through `before_agent_start`. Using
that hook keeps pins out of the JSONL transcript and out of the model's user
message, and a failure can return `undefined` so the conversation continues
without project context.
