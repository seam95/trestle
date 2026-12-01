# Release notes source

One file per release, plus `unreleased.md` for what has not shipped. At release time `pialo-dev create-release` turns `unreleased.md` into `<version>.md` with today's date and renders `index.json` (website and the app's update dialog) from the released files. Edit the files here; the generated `index.json` holds released versions only, so editing `unreleased.md` never makes it stale.

```markdown
---
version: 2.7.4
date: 2026-12-01
title: One-line headline, two to six words
---

Optional intro paragraph shown above the groups.

## App

### New
- Something the user could not do before.

### Improvements
- Something they could do works better now.

### Fixes
- Something was broken; name the symptom.

### SDK
- Capabilities and API changes for extension authors.

### Misc
- Bundled tool versions, packaging, platform support, retirements.
```

Groups may appear in any order in a source file; the generator emits them as New, Improvements, Fixes, SDK, Misc and drops empty ones. The JSON index includes `sdk` only when it has entries, preserving the shape of older releases. Every release needs a `title`; `unreleased.md` carries only the `title` line in its front matter and gets `version` and `date` at release time.

`bun run changelog:check` validates every source file and fails when the generated file is behind the released sources; CI runs it. It writes nothing.
