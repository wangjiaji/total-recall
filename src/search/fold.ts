export interface FoldedText {
  readonly folded: string;
  readonly toOriginal: readonly number[];
}

const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

export function foldSearchText(text: string): string {
  return foldWithMap(text).folded;
}

export function foldWithMap(text: string): FoldedText {
  return isAscii(text) ? foldAsciiWithMap(text) : foldGraphemeWithMap(text);
}

export function foldAsciiWithMap(text: string): FoldedText {
  let folded = '';
  const toOriginal: number[] = [];
  let inSpace = false;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (isAsciiWhitespace(code)) {
      if (!inSpace) {
        folded += ' ';
        toOriginal.push(index);
        inSpace = true;
      }
      continue;
    }
    inSpace = false;
    folded += code >= 65 && code <= 90 ? String.fromCharCode(code + 32) : (text[index] ?? '');
    toOriginal.push(index);
  }
  toOriginal.push(text.length);
  return { folded, toOriginal };
}

export function foldGraphemeWithMap(text: string): FoldedText {
  let folded = '';
  const toOriginal: number[] = [];
  let inSpace = false;
  for (const { segment, index } of segmenter.segment(text)) {
    const part = segment.normalize('NFKC').toLowerCase();
    for (let partIndex = 0; partIndex < part.length;) {
      const codePoint = part.codePointAt(partIndex);
      if (codePoint === undefined) break;
      const width = codePoint > 0xffff ? 2 : 1;
      const unit = part.slice(partIndex, partIndex + width);
      if (isWhitespaceUnit(unit)) {
        if (!inSpace) {
          folded += ' ';
          toOriginal.push(index);
          inSpace = true;
        }
      } else {
        inSpace = false;
        for (let unitIndex = 0; unitIndex < unit.length; unitIndex += 1) {
          folded += unit[unitIndex] ?? '';
          toOriginal.push(index);
        }
      }
      partIndex += width;
    }
  }
  toOriginal.push(text.length);
  return { folded, toOriginal };
}

function isAscii(text: string): boolean {
  for (let index = 0; index < text.length; index += 1) {
    if (text.charCodeAt(index) > 0x7f) return false;
  }
  return true;
}

function isAsciiWhitespace(code: number): boolean {
  return (
    code === 0x20 ||
    code === 0x09 ||
    code === 0x0a ||
    code === 0x0d ||
    code === 0x0b ||
    code === 0x0c
  );
}

function isWhitespaceUnit(unit: string): boolean {
  return /[\s\p{White_Space}]/u.test(unit);
}
