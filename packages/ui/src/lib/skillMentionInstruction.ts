export const buildSkillMentionInstruction = (skillNames: readonly string[]): string | null => {
  if (skillNames.length === 0) return null
  const formatted = skillNames.map((name) => `$${name}`).join(", ")
  return `The user explicitly mentioned these skills in their message: ${formatted}. Read the matching SKILL.md from Pi's available skills directory and use the skill when it is relevant to accomplishing the user's request.`
}
