# Server diagnostics

Server side of the diagnostic timeline that the UI exports from Ctrl/Cmd+Shift+L. The UI half, and the format of the exported file, is in `packages/ui/src/lib/diagnostics/DOCUMENTATION.md`.

Every module here follows one rule: free-form text never enters the timeline. A writer maps what it saw onto a fixed vocabulary, and a reader admits only values from that vocabulary. A line that does not match is counted under the export's `Sources`, never copied.

## Invariants

- The implementation is TypeScript; callers keep `.js` import specifiers.
  Shared event, coverage, journal, SSH buffer and process-summary types are
  exported once from `contracts.ts`. External JSON remains validated at the
  read boundary, and failed reads remain unknown.

- Known free-form log messages match as whole messages; neighboring text can
  contain private data. A timestamp without a timezone is local wall time,
  including bracketed Electron log timestamps, so UTC interpretation cannot
  shift the exported timeline.

## Modules

Module names below are the stable `.js` import specifiers; their implementations
and the shared contracts are `.ts` files.

- `vocabulary.js`: the fixed values. `diagnosticApiRoute()` maps a request path to a route template such as `/api/session/:sessionID/message`, so session, message and provider IDs never leave the process; unknown paths become `/api/other` or `/other`. `diagnosticErrorMessage()` keeps a transport error message only when it is one of a few known forms, with addresses and host names replaced. `packages/ui/src/lib/diagnostics/export.ts` re-validates the same vocabulary on its side of the transport; a route or message added here must be added there too.
- `server-journal.js`: a process-local ring of at most 4,000 events or 24 hours. `startup-performance.ts` records the web pipeline phases as fixed actions. `registerHttpResponseDiagnostics()` in `../server-frame/core-routes.js` runs before every route and records completed 4xx/5xx responses as method, route template and status, grouping adjacent identical responses for up to ten minutes. A 404 is an observed response; it does not establish an upstream cause. The journal never holds stderr, paths, URLs or error text, and a restart of the server empties it.
- `local-files.js`: reads the fixed application log locations (the desktop `main.log` family, `pialo-<port>.log` for the current web port, the macOS startup logs and `update-install.log`), the last 512 KB and 4,000 lines of each. It never accepts a path from the caller, refuses symlinks and other non-regular files. `classifyLogLine()` maps known messages to fixed categories: updater errors, relay key generation, IPC rejections, and failed HTTP access lines with method, route template and status, grouped in ten-minute bursts. The desktop SSH manager's in-memory history is classified by `classifySshLogLine()` inside the Electron main process, so host names, remote stderr and commands never reach the renderer.

- `startup-performance.js`: opt-in startup phase diagnostics with fixed labels and numeric metadata allowlists.

Startup label lookups accept `undefined` because callers can omit `outcome`
and `routeClass`. The sets contain only approved strings, so an omitted label
fails the same membership check as an unrecognized label.

## Proxy error lines

## Access

Web reads come through `GET /api/diagnostics/local-files`, registered in `../server-frame/core-routes.js`. The route answers only a loopback socket whose tunnel scope is local, after UI auth. Tunnel clients and requests the private relay forwards (both reach the server through loopback) are refused. Desktop reads come through the local-page-gated `desktop_collect_local_diagnostics` IPC, which is not in `COMMANDS_SAFE_FOR_REMOTE`.
