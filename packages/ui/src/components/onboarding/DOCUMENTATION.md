# Onboarding

## Ownership

This module owns the first-launch host choice, the local server readiness watch,
desktop connection recovery, and the remote connection form shared by onboarding
and recovery. Host persistence, probing, pairing import and server update belong
to `lib/desktopHosts`; the desktop shell owns the boot outcome and the restart
call.

## Invariants

- The local setup screen polls `/health` every 1.2 seconds and continues by
  itself when the server answers. Check now runs the same read once.
- Recording the first choice sets `initialHostChoiceCompleted`. Selecting local
  also sets `defaultHostId: 'local'`; choosing remote leaves the stored default
  alone, or null, until a connection succeeds.
- Recovery offers a server update only for `remote-incompatible` when the boot
  named a saved host that is still in the hosts file and resolves to a direct
  address. A server reached through an environment override has no hosts entry,
  so it gets no update action.
- A server update ends in a state the screen can show: `auth`, `refused` with the
  server error, `timeout`, or a restart. A restart that fails returns the state to
  idle, where Retry stays available and restarts the app as well.
- The remote form opens only on an explicit user action from recovery.
  `remote-wrong-service` does not prefill the URL or label it already knows to be
  wrong.
- `resolveRecoveryNextStep` decides what "use local" does: `local-unavailable`
  enters local setup without reloading or persisting a choice, every other
  variant switches the stored default to local and then restarts or reloads.
- A successful probe renders its own success panel with latency. The probe
  message table covers only advisory and failure statuses, so `ok` returns null
  there.

## Decisions

### Why the waiting dot is its own component

`WatchingDot` re-renders once a second through `useWaitingBlink`. Keeping it
separate leaves the chooser and its inputs out of that render.

### Why local setup waits on `/health` instead of a CLI path

The server is either reachable at the app's own origin or it is not. A path
field could describe an installation the app cannot start, and applying one
needed a restart to learn the same answer. The health read is the readiness the
next screen needs, and it also covers a server started outside the app.

### Why a derived mode and not a local-setup branch inside recovery

Recovery mode returns early. Entering local setup from recovery sets a flag that
the derived `effectiveMode` reads, so the screen falls through to the same
local-setup branch as the rest of the app. Duplicating that branch behind the
recovery return would leave the two paths to drift apart.

### Why the recovery subflow resets on prop changes

The local-setup and remote-form views belong to one recovery target.
`OnboardingScreen` clears both when mode, variant, host URL or host label
changes, so a subflow left open for one target cannot stay on screen for
another.
