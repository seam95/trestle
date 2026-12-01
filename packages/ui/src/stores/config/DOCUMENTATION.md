# Configuration store

## Ownership

This module owns the composer's directory-scoped provider catalog,
model and effort selection, settings defaults, voice preferences, startup and
connection state. `../useConfigStore.ts` composes the slices and retains the
public import path. Session-specific picks belong to `sync/selection-store.ts`;
the Pi client (`lib/pi/client`) owns transport and wire-to-domain conversion.

## Invariants

- Every slice receives the same Zustand `set` and `get`. Cross-slice actions
  read through `get()` so they see the current directory and selection.
- Runtime generations reject obsolete responses. Catalog epochs reject reads
  retired by an explicit reload.
- Directory snapshots and active fields update together. Persisted catalogs
  provide startup continuity; successful live loads establish catalog readiness.
- Manual model and effort choices retain their existing precedence over
  resolved defaults. A failed load preserves the previous catalog.
- Persistence keeps the existing `config-store` key, version, runtime check and
  selection-only snapshots. Catalog persistence stays in `../configCatalogCache.ts`.

## Decisions

### Why subscriptions are installed by the composer

The composer installs the runtime listener before creating the store, then installs hydration and
configuration listeners after creation, preserving the singleton's setup order.
Subscription handles stay at module scope, so repeated setup cannot install
duplicate listeners or repeat catalog hydration.

### Selection precedence

The model selection resolves in this order: the project default model, the
settings default model, the host default model, the last selected model, then
the first visible catalog model. A manual pick keeps its precedence over every
resolved default. `applyHostConfigDefaults` writes the host model into both the
active state and the directory snapshot.

全局默认模型和思考级别来自 Pi 宿主的 `settings.json`。当 Pi 的默认 provider 和模型字段均缺失时，可读取旧 Pialo profile 里的默认值。第一次从设置页保存时，宿主会按最新 Pi 设置补入仍适用的旧值。用户清空 Pi 的默认模型后，新会话恢复自动选择。收到宿主的默认值变更通知或重新连接时，配置 store 会重新读取默认值。Pi 设置读取失败时，设置页会显示错误，并保留上次读取成功的默认值。

### Why request state stays with its owner

Defaults, model metadata and initialization retain their own in-flight requests.
Runtime reset calls their reset operations. Catalog freshness and epochs share
a lifecycle owner; in-flight catalog requests and project errors have separate
owners. Directory keys do not depend on project defaults or worktree mapping
storage. Selection resolution receives settings readiness from its caller;
the public selector reads it from the store.
