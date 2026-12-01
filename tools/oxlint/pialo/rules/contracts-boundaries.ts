import path from "node:path";

import { defineRule } from "@oxlint/plugins";

import type { ESTree } from "@oxlint/plugins";

import { isTestFile, toPosix } from "../shared/scope.ts";

const CONTRACTS_SOURCE = "/packages/contracts/src/";
const NODE_BUILTIN = /^node:/;
const PI_CODING_AGENT = /^@earendil-works\/pi-coding-agent(\/|$)/;
const PI_TYPES_ONLY = /^@earendil-works\/pi-/;
const WORKSPACE_PACKAGE = /^@pialo\//;

type ImportNode = ESTree.ImportDeclaration | ESTree.ExportNamedDeclaration | ESTree.ExportAllDeclaration;

function isContractsSource(filename: string): boolean {
  const posix = toPosix(filename);
  return posix.includes(CONTRACTS_SOURCE) && !isTestFile(posix);
}

function specifierValue(source: ESTree.Node | null | undefined): string | null {
  if (!source || source.type !== "Literal" || typeof source.value !== "string") return null;
  return source.value;
}

function escapesContracts(filename: string, specifier: string): boolean {
  if (!specifier.startsWith(".")) return false;
  const resolved = toPosix(path.resolve(path.dirname(filename), specifier));
  return !resolved.includes(CONTRACTS_SOURCE);
}

function typeOnlyImport(node: ImportNode): boolean {
  if (node.type === "ExportAllDeclaration") return node.exportKind === "type";
  if (node.type === "ExportNamedDeclaration") return node.exportKind === "type";
  if (node.importKind === "type") return true;
  const specifiers = node.specifiers ?? [];
  return specifiers.length > 0 && specifiers.every((specifier) => specifier.importKind === "type");
}

export const contractsBoundariesRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Keep the contracts package free of Node built-ins, the Pi coding agent, Pi runtime imports and reverse workspace dependencies.",
    },
    messages: {
      nodeBuiltin:
        "The contracts package runs unchanged in the browser and the host, so it cannot import a Node built-in. Keep file, process and network access in the host, and leave only the wire shape here.",
      codingAgent:
        "Contracts describe the wire; they never load the Pi coding agent, not even as a type. Mirror the fields the wire carries instead.",
      piValue:
        "Contracts may name Pi types with `import type` or `export type` only. A value import makes Pi a runtime dependency of a package the browser loads.",
      workspace:
        "Contracts are the bottom of the workspace: no @pialo package may be imported here, types included. Move the shared shape into contracts and import it from the other side.",
      relativeEscape:
        "Contracts import nothing outside packages/contracts/src. A relative path that leaves the package couples the wire to a specific host build.",
    },
  },
  createOnce(context) {
    const check = (node: ImportNode) => {
      if (!isContractsSource(context.filename)) return;
      const specifier = specifierValue(node.source);
      if (specifier === null) return;
      if (NODE_BUILTIN.test(specifier)) {
        context.report({ node: node.source, messageId: "nodeBuiltin" });
        return;
      }
      if (PI_CODING_AGENT.test(specifier)) {
        context.report({ node: node.source, messageId: "codingAgent" });
        return;
      }
      if (PI_TYPES_ONLY.test(specifier) && !typeOnlyImport(node)) {
        context.report({ node: node.source, messageId: "piValue" });
        return;
      }
      if (WORKSPACE_PACKAGE.test(specifier)) {
        context.report({ node: node.source, messageId: "workspace" });
        return;
      }
      if (escapesContracts(context.filename, specifier)) {
        context.report({ node: node.source, messageId: "relativeEscape" });
      }
    };
    return {
      ImportDeclaration: check,
      ExportNamedDeclaration: check,
      ExportAllDeclaration: check,
      TSImportType: (node) => {
        if (!isContractsSource(context.filename)) return;
        const specifier = specifierValue(node.argument);
        if (specifier === null) return;
        if (
          NODE_BUILTIN.test(specifier) ||
          PI_CODING_AGENT.test(specifier) ||
          WORKSPACE_PACKAGE.test(specifier)
        ) {
          context.report({ node: node.argument, messageId: "workspace" });
        }
      },
    };
  },
});
