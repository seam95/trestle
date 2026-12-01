import { attachmentWireName } from "@/lib/attachmentIdentity"
import type { FileInputLite } from "@/lib/pi/client-send"
import { partIds, type Part, type TextPart } from "@/lib/pi/model"
import type { AttachedFile } from "@/stores/types/sessionTypes"

export type PromptFileInput = FileInputLite & { filename: string }
export const promptFileInput = (file: AttachedFile): PromptFileInput => ({
  type: "file", mime: file.mimeType, url: file.dataUrl, filename: attachmentWireName(file), fileMentions: file.fileMentions,
})

export function optimisticPromptParts(sessionID: string, messageID: string, content: string, files?: readonly PromptFileInput[]): Part[] {
  const fileMentions = files?.flatMap((file) => file.fileMentions ?? [])
  const text: TextPart = { id: partIds.userText(messageID), sessionID, messageID, type: "text", text: content }
  if (fileMentions?.length) text.fileMentions = fileMentions
  const optimisticParts: Part[] = [text]
  if (files) {
    files.forEach((file, index) => {
      if (file.fileMentions?.length && file.url.startsWith("file:")) return
      optimisticParts.push({
        id: partIds.userFile(messageID, index),
        sessionID,
        messageID,
        type: "file",
        mime: file.mime,
        url: file.url,
        filename: file.filename,
      })
    })
  }

  return optimisticParts
}
