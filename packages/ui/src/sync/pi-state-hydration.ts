import { WS_METHODS } from "@pialo/contracts"

import type { PiClient } from "@/lib/pi/client"

export async function hydratePiSessionStates(
  client: PiClient,
  directory?: string,
) {
  const params = directory === undefined ? {} : { directory }
  return client.connect().request(WS_METHODS.sessionStateList, params)
}
