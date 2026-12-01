# Markdown image grants

## Ownership

This module prepares local images and videos referenced by an assistant message for Web, desktop and mobile Web. The filesystem module owns raw asset serving and path-bound grants.

## Invariants

- `POST /api/pialo/sessions/:sessionId/markdown-image-grants` runs behind UI authentication and reads the assistant message once through Pi's `readMessageByEntryId`, without attaching a cold session. The request body carries the directory.
- Only destinations from inline or reference-style Markdown images are eligible. Fenced and inline code do not contribute destinations. A malformed part does not invalidate the remaining parts.
- Relative and workspace-contained absolute paths must remain inside the workspace after `realpath`. Explicit outside-workspace paths require the same message reference, file-signature and size checks and receive a path-bound raw-file grant.
- PNG, JPEG, GIF and WebP are limited to 10 MiB. MP4, M4V, MOV and WebM are limited to 1 GiB and stream through `/api/fs/raw` with range support.
- A request that carries `callId` serves one `pialo_render` page: the page's `html` must be recorded in that assistant message under that call id, and only the local image sources it names are eligible. A missing call or a source the page does not name is refused, never granted from another message or from the Markdown text.
- The chat's message id is not always the persisted entry id. When the entry lookup misses and `callId` is present, the route finds the assistant message that holds that tool call in the session transcript before it refuses the request.
- One page shows images in page order while their files add up to 25 MiB. Images past that budget answer `too-heavy`; the page still draws the ones that fit.
- The server returns per-source results. An unavailable file leaves its text label visible without blocking other images in the same request.

## Decisions

### Why preparation is separate from serving asset bytes

Preparation verifies the stored message and inspects file metadata and signatures. It reuses authenticated raw-file serving, so it needs no second asset copy or separate lifetime. The chat requests at most 12 sources per text part after it settles and nears the viewport.

### Why one page has its own image budget

A rendered page can name many local images, and each is inlined into the sandbox document the chat sends to the iframe. Keeping the sum at 25 MiB bounds that document and the memory of both sides. The budget counts in page order and stops at the first image that does not fit, so the same page always shows the same first images instead of a different subset on every draw.
