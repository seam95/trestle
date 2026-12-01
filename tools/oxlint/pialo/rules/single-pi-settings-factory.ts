import { defineRule } from "@oxlint/plugins";

import type { ESTree } from "@oxlint/plugins";

import { isTestFile, toPosix } from "../shared/scope.ts";

const SETTINGS_OWNER = "/packages/web/server/lib/pi/settings-view.ts";
const SERVER_SOURCE = "/packages/web/server/";

export const singlePiSettingsFactoryRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Require every host SettingsManager to come from the one pi settings factory.",
    },
    messages: {
      factory:
        "Open Pi settings through createPiSettings in packages/web/server/lib/pi/settings-view.ts. It is the one place that applies the project trust and package views and overrides image resizing and cache warming, so a direct SettingsManager.create elsewhere loses those invariants.",
    },
  },
  createOnce(context) {
    return {
      CallExpression(node) {
        const posix = toPosix(context.filename);
        if (!posix.includes(SERVER_SOURCE) || isTestFile(posix) || posix.endsWith(SETTINGS_OWNER)) return;
        const callee = node.callee;
        if (callee.type !== "MemberExpression" || callee.computed) return;
        if (callee.object.type !== "Identifier" || callee.object.name !== "SettingsManager") return;
        if (callee.property.type !== "Identifier" || callee.property.name !== "create") return;
        context.report({ node: callee, messageId: "factory" });
      },
    };
  },
});
