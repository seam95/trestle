import { defineRule } from "@oxlint/plugins";

import type { ESTree } from "@oxlint/plugins";

const SETTINGS_PRIMITIVES = "@/components/sections/shared/SettingsSection";
const SELECT_MODULE = "@/components/ui/select";
const MAX_CHIP_OPTIONS = 5;

type StaticOptions = { items: number; writtenOut: boolean };

function importedName(specifier: ESTree.ImportSpecifier): string {
  return specifier.imported.type === "Identifier" ? specifier.imported.name : String(specifier.imported.value);
}

function isJsxNamed(node: ESTree.Node, name: string): boolean {
  return node.type === "JSXIdentifier" && node.name === name;
}

/** Counts the `SelectItem`s written out inside a `<Select>`. An item rendered by a callback or a spread comes from data, so the list is not a fixed set. */
function countStaticOptions(node: ESTree.Node, itemName: string, count: StaticOptions): void {
  if (!count.writtenOut) return;
  switch (node.type) {
    case "ArrowFunctionExpression":
    case "FunctionExpression": {
      const before = count.items;
      countStaticOptions(node.body, itemName, count);
      if (count.items > before) count.writtenOut = false;
      return;
    }
    case "BlockStatement":
      for (const statement of node.body) countStaticOptions(statement, itemName, count);
      return;
    case "ReturnStatement":
      if (node.argument) countStaticOptions(node.argument, itemName, count);
      return;
    case "JSXSpreadChild":
      count.writtenOut = false;
      return;
    case "JSXElement":
      if (isJsxNamed(node.openingElement.name, itemName)) count.items += 1;
      for (const child of node.children) countStaticOptions(child, itemName, count);
      return;
    case "JSXFragment":
      for (const child of node.children) countStaticOptions(child, itemName, count);
      return;
    case "JSXExpressionContainer":
      countStaticOptions(node.expression, itemName, count);
      return;
    case "ConditionalExpression":
      countStaticOptions(node.consequent, itemName, count);
      countStaticOptions(node.alternate, itemName, count);
      return;
    case "LogicalExpression":
      countStaticOptions(node.left, itemName, count);
      countStaticOptions(node.right, itemName, count);
      return;
    case "CallExpression":
      for (const argument of node.arguments) countStaticOptions(argument, itemName, count);
      return;
    default:
  }
}

/** Flags a `Select` in a Settings surface whose options are all written out and number 2 to 5, where the Settings controls call for chips. */
export const noShortEnumSelectRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description: "Disallow a Select for a short written-out list of options on a Settings surface; use SettingsChipGroup.",
    },
    messages: {
      shortEnumSelect:
        "A choice among up to 5 short options is chips: render SettingsChipGroup in a SettingsFieldRow, or SettingsRadioGroup when the option labels are long sentences. Keep Select for 6 or more options and for lists built from data, where a dropdown earns its height. The same choice must not be a dropdown on one page and chips on the next.",
    },
  },
  createOnce(context) {
    let selectName: string | null = null;
    let itemName: string | null = null;
    let isSettingsSurface = false;

    return {
      Program() {
        selectName = null;
        itemName = null;
        isSettingsSurface = false;
      },
      ImportDeclaration(node) {
        const source = node.source.value;
        if (source === SETTINGS_PRIMITIVES) {
          isSettingsSurface = node.specifiers.some(
            (specifier) => specifier.type === "ImportSpecifier" && importedName(specifier).startsWith("Settings"),
          );
          return;
        }
        if (source !== SELECT_MODULE) return;
        for (const specifier of node.specifiers) {
          if (specifier.type !== "ImportSpecifier") continue;
          const name = importedName(specifier);
          if (name === "Select") selectName = specifier.local.name;
          else if (name === "SelectItem") itemName = specifier.local.name;
        }
      },
      JSXElement(node) {
        if (!isSettingsSurface || selectName === null || itemName === null) return;
        if (!isJsxNamed(node.openingElement.name, selectName)) return;
        const count: StaticOptions = { items: 0, writtenOut: true };
        for (const child of node.children) countStaticOptions(child, itemName, count);
        if (count.writtenOut && count.items >= 2 && count.items <= MAX_CHIP_OPTIONS) {
          context.report({ node: node.openingElement, messageId: "shortEnumSelect" });
        }
      },
    };
  },
});
