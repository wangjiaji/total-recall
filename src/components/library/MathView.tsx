import { useLayoutEffect, useRef } from 'react';
import { renderMathInto } from '../../render/render-math.ts';
import styles from './library.module.css';

/**
 * A span, never a div: display math from `\[...\]` or `$$...$$` can sit inside
 * a text block's paragraph, and a div inside a paragraph is invalid.
 */
export function MathView({
  source,
  tex,
  displayMode,
  blockText = false,
}: {
  source: string;
  tex: string;
  displayMode: 'inline' | 'block';
  blockText?: boolean;
}) {
  const hostRef = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const host = hostRef.current;
    if (host === null) return;
    renderMathInto(host, { source, tex, displayMode });
  }, [source, tex, displayMode]);
  return (
    <span
      ref={hostRef}
      data-math-source={source}
      data-block-text={blockText ? '' : undefined}
      className={displayMode === 'block' ? styles.mathBlock : undefined}
    />
  );
}
