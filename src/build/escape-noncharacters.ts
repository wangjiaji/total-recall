/**
 * Chrome rejects a content script whose source contains Unicode noncharacters
 * such as U+FFFF, and reports that the file is not UTF-8. Temml's regexp
 * emits that character as a raw code unit. An ASCII `\uFFFF` escape is the
 * same string at runtime and passes Chrome's check.
 */
const NON_CHARACTERS = /[\uFDD0-\uFDEF\uFFFE\uFFFF]/gu;

export function escapeNonCharacters(code: string): string {
  return code.replace(NON_CHARACTERS, (char) => {
    const point = char.codePointAt(0);
    if (point === undefined) return char;
    return '\\u' + point.toString(16).padStart(4, '0');
  });
}

export function hasNonCharacter(code: string): boolean {
  NON_CHARACTERS.lastIndex = 0;
  return NON_CHARACTERS.test(code);
}
