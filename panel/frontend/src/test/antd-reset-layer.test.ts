import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('Ant Design reset', () => {
  it('is only ever loaded inside a cascade layer', () => {
    const src = join(__dirname, '..');
    const offenders = (readdirSync(src, { recursive: true }) as string[])
      .filter((file) => /\.(tsx?|css)$/.test(file) && !/\.test\.tsx?$/.test(file))
      .filter((file) =>
        /antd\/dist\/reset\.css'(?! layer\()/.test(readFileSync(join(src, file), 'utf8')),
      );
    expect(offenders).toEqual([]);
  });
});
