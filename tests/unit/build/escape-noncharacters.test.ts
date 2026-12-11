import { describe, expect, it } from 'vitest';
import { escapeNonCharacters, hasNonCharacter } from '../../../src/build/escape-noncharacters.ts';

describe('escapeNonCharacters', () => {
  it('turns a raw noncharacter into an ASCII escape', () => {
    const source = 'const pattern = `[\u202a-\ud7ff\uffff]`;';
    expect(hasNonCharacter(source)).toBe(true);
    const escaped = escapeNonCharacters(source);
    expect(hasNonCharacter(escaped)).toBe(false);
    expect(escaped).toContain('\\uffff');
    expect(escaped).not.toContain('\uffff');
  });
});
