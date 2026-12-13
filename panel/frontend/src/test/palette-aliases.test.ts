import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// body.dark overrides the palette, so an alias on :root keeps the light value and
// every Ant Design card turns white in the dark theme.
describe('palette aliases', () => {
  it('are not declared on :root', () => {
    const css = readFileSync(resolve(__dirname, '../styles/infinix.css'), 'utf8');
    const rootBlocks = [...css.matchAll(/:root\s*\{([^}]*)\}/g)].map((match) => match[1]);
    expect(rootBlocks.length).toBeGreaterThan(0);
    expect(rootBlocks.join('').match(/--[\w-]+:\s*var\([^)]*\)/g)).toBeNull();
  });
});
