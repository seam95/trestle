import { piClient } from "@/lib/pi/client"
import { type SessionPageLister } from "@/stores/globalSessions"

export const listSessionPage: SessionPageLister = (options) => piClient.listSessionsPage(options)
