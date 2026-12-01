import { describe, expect, test } from 'bun:test';

import { buildSkillMentionInstruction } from './skillMentionInstruction';

describe('buildSkillMentionInstruction', () => {
  test('names the mentioned skills and points at the skills directory and SKILL.md', () => {
    const instruction = buildSkillMentionInstruction(['review', 'audit']);
    expect(instruction).toContain('$review, $audit');
    expect(instruction).toContain('Pi');
    expect(instruction).toContain('skills directory');
    expect(instruction).toContain('SKILL.md');
  });

  test('no names means no instruction', () => {
    expect(buildSkillMentionInstruction([])).toBeNull();
  });
});
