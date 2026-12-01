import type { WireImage, WireUserMessage } from "@pialo/contracts"
import type { FilePart, Part, TextPart, UserMessage } from "./model"
import { stripBtwInstructionText } from "@/lib/btwInstruction"
import { formatContextText, readContextPart } from "@/lib/messages/contextParts"
import type { SyntheticContextInput } from "./client-types"
import type { ProjectedRecord } from "./projection"

export const wireImageUrl = (image: WireImage): string => "ref" in image ? image.ref : `data:${image.mimeType};base64,${image.data}`

const skillHeader = /^<skill name="([^"\s]+)" location="[^"\r\n]+">\nReferences are relative to [^\r\n]+\.\n\n/

function expandedSkillCommand(text: string): { name: string; args: string } | undefined {
  const header = skillHeader.exec(text)
  if (!header) return undefined
  let fence = ""
  const lines = text.slice(header[0].length).split("\n")
  for (const [index, line] of lines.entries()) {
    const marker = /^ {0,3}(\x60{3,}|~{3,})(.*)$/.exec(line)
    if (marker) {
      if (!fence) fence = marker[1]
      else if (marker[1].startsWith(fence) && !marker[2].trim()) fence = ""
    }
    if (!fence && line === "</skill>" && (index === lines.length - 1 || lines[index + 1] === "")) {
      return { name: header[1], args: lines.slice(index + 2).join("\n") }
    }
  }
  return undefined
}

export function promptContextParts(
  sessionID: string,
  messageID: string,
  context: readonly SyntheticContextInput[],
): TextPart[] {
  return context.flatMap((item, index) => {
    const payload = readContextPart(item)
    if (!payload) return []
    const text = payload.kind === "session" || payload.kind === "session-message" ? "" : item.text ?? formatContextText(payload)
    return [{ id: `${messageID}:context:${index}`, sessionID, messageID, type: "text", text, metadata: item.metadata }]
  })
}

export const userRecord = (
  message: WireUserMessage,
  sessionId: string,
  id: string,
  entryId?: string,
): ProjectedRecord => {
  const parts: Part[] = []
  const files: FilePart[] = []
  const display = message.inputDisplay
  if (typeof message.content === "string") {
    parts.push({ id: `${id}:text:0`, sessionID: sessionId, messageID: id, type: "text", text: stripBtwInstructionText(message.content) })
  } else {
    let textOrdinal = 0
    for (const [index, block] of message.content.entries()) {
      if (block.type === "text") {
        parts.push({
          id: `${id}:text:${textOrdinal}`,
          sessionID: sessionId,
          messageID: id,
          type: "text",
          text: stripBtwInstructionText(block.text),
        })
        textOrdinal += 1
        continue
      }
      const filename = display?.imageNames?.[files.length]
      const file: FilePart = {
        id: `${id}:file:${index}`,
        sessionID: sessionId,
        messageID: id,
        type: "file",
        mime: block.mimeType,
        url: wireImageUrl(block),
      }
      if (filename) file.filename = filename
      files.push(file)
    }
  }
  const firstText = parts[0]?.type === "text" ? parts[0].text : ""
  const expanded = expandedSkillCommand(firstText)
  const displayText = display?.text ?? (expanded ? [`/skill:${expanded.name}`, expanded.args].filter(Boolean).join(" ") : undefined)
  if (displayText !== undefined || display?.fileMentions?.length) {
    const part: TextPart = {
      id: `${id}:text:0`, sessionID: sessionId, messageID: id, type: "text", text: displayText ?? firstText,
    }
    if (display?.fileMentions?.length) part.fileMentions = display.fileMentions
    const replaceCount = display?.text !== undefined ? parts.length : parts[0] ? 1 : 0
    parts.splice(0, replaceCount, part)
  }
  if (display?.contextParts?.length) parts.unshift(...promptContextParts(sessionId, id, display.contextParts))
  parts.push(...files)
  for (const [index, filename] of (display?.textAttachmentNames ?? []).entries()) {
    parts.push({
      id: `${id}:attachment:${index}`,
      sessionID: sessionId,
      messageID: id,
      type: "file",
      mime: "text/plain",
      url: "",
      filename,
    })
  }
  const info: UserMessage = {
    id,
    sessionID: sessionId,
    role: "user",
    time: { created: message.timestamp },
  }
  if (expanded) info.skills = [{ id: expanded.name, name: expanded.name }]
  if (entryId !== undefined) info.entryID = entryId
  return { info, parts }
}
