import { ChildStoreManager } from "./child-store"

export const dormantLocations = new Set<string>()

export function wakeDormantLocations(childStores: ChildStoreManager, currentDirectory: string | null | undefined): void {
  for (const directory of dormantLocations) {
    if (directory !== currentDirectory) continue
    if (childStores.getChild(directory)) {
      childStores.requestBootstrap({ directory, priority: "selected", reason: "location-shutdown", force: true })
    }
  }
  dormantLocations.clear()
}
