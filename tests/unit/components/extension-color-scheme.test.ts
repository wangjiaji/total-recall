import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

function source(path: string): string {
  return readFileSync(join(process.cwd(), path), 'utf8');
}

describe('extension page color scheme', () => {
  it.each(['entrypoints/library/index.html', 'entrypoints/popup/index.html'])(
    '%s opts the document into light and dark',
    (path) => {
      expect(source(path)).toContain('<meta name="color-scheme" content="light dark"');
    },
  );

  it.each(['src/components/library/library.module.css', 'src/components/popup/popup.module.css'])(
    '%s sets color-scheme on html',
    (path) => {
      expect(source(path)).toMatch(/:global\(html\)\s*\{[^}]*color-scheme:\s*light dark/);
    },
  );
});
