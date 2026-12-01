import { defineRule } from "@oxlint/plugins";

import type { ESTree } from "@oxlint/plugins";

import { isUiSource, isUnder } from "../shared/scope.ts";

const PI_LIB = "/packages/ui/src/lib/pi/";
const TRANSPORT_OWNERS = ["/packages/ui/src/lib/pi/", "/packages/ui/src/sync/"];
const APP_LAYERS = ["components", "stores", "sync", "hooks", "apps", "contexts"];
const APP_ALIAS = /^@\/(components|stores|sync|hooks|apps|contexts)(\/|$)/;
const TRANSPORT_MODULES = /^@\/lib\/pi\/(ws-client|ws-schemas|event-batcher)(\/|$)/;

function isPiLibrary(filename: string): boolean {
  return isUnder(filename, [PI_LIB]);
}

function isTransportOwner(filename: string): boolean {
  return isUnder(filename, TRANSPORT_OWNERS);
}

function isInAppLayer(filename: string): boolean {
  const posix = filename.replaceAll("\\", "/");
  return APP_LAYERS.some((layer) => posix.includes(`/packages/ui/src/${layer}/`));
}

function sourceValue(node: ESTree.Node | null | undefined): string | null {
  if (!node || node.type !== "Literal" || typeof node.value !== "string") return null;
  return node.value;
}

function relativeAppImport(source: string, filename: string): boolean {
  if (!source.startsWith(".")) return false;
  const posix = filename.replaceAll("\\", "/");
  const base = posix.slice(0, posix.lastIndexOf("/"));
  const segments = base.split("/");
  for (const part of source.split("/")) {
    if (part === ".") continue;
    if (part === "..") segments.pop();
    else segments.push(part);
  }
  const resolved = segments.join("/");
  return APP_LAYERS.some((layer) => resolved.includes(`/packages/ui/src/${layer}/`));
}

export const piClientBoundariesRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Keep the Pi client one-way: lib/pi never reaches into app layers, and only the transport modules open /api/pi/ws.",
    },
    messages: {
      reverse:
        "packages/ui/src/lib/pi must stay a leaf library: it cannot import components, stores, sync, hooks, apps or contexts. Move the shared value into lib/pi, or pass it in from the caller.",
      transport:
        "A component must reach Pi through @/lib/pi/client, model and projection, never by importing the WebSocket client or schemas directly. Move the call into lib/pi or sync.",
      socket:
        "Only packages/ui/src/lib/pi/ws-client opens the Pi socket. Use the shared client so reconnect, replay, auth and frame limits stay in one place.",
    },
  },
  createOnce(context) {
    const checkImport = (source: ESTree.Node | null | undefined) => {
      const value = sourceValue(source);
      if (value === null || !isUiSource(context.filename)) return;
      if (isPiLibrary(context.filename)) {
        if (APP_ALIAS.test(value) || relativeAppImport(value, context.filename)) {
          context.report({ node: source, messageId: "reverse" });
        }
        return;
      }
      if (isTransportOwner(context.filename)) return;
      if (TRANSPORT_MODULES.test(value)) {
        context.report({ node: source, messageId: "transport" });
      }
    };
    return {
      ImportDeclaration: (node) => checkImport(node.source),
      ExportNamedDeclaration: (node) => checkImport(node.source),
      ExportAllDeclaration: (node) => checkImport(node.source),
      ImportExpression: (node) => checkImport(node.source),
      TSImportType: (node) => checkImport(node.source),
      NewExpression: (node) => {
        if (!isUiSource(context.filename) || isTransportOwner(context.filename)) return;
        if (!isInAppLayer(context.filename)) return;
        if (node.callee.type !== "Identifier" || node.callee.name !== "WebSocket") return;
        context.report({ node: node.callee, messageId: "socket" });
      },
    };
  },
});
