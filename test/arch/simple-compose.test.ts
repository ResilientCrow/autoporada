import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

describe('the simple install (ADR 0079)', () => {
  const compose = read('deploy/simple/compose.yaml');

  it('carries the same first-start database script as the hardened install', () => {
    const inline = compose
      .slice(compose.indexOf('    content: |\n') + '    content: |\n'.length)
      .split('\n')
      .map((line) => line.replace(/^ {6}/, ''))
      .join('\n')
      .replaceAll('$$', '$');
    expect(inline.trimEnd()).toBe(read('deploy/postgres/initdb/10-roles.sh').trimEnd());
  });

  it('asks only for what .env.example lists', () => {
    const asked = new Set([...compose.matchAll(/\$\{([A-Z0-9_]+)/g)].map((match) => match[1]));
    const listed = new Set(
      [...read('deploy/simple/.env.example').matchAll(/^#?([A-Z0-9_]+)=/gm)].map((m) => m[1]),
    );
    expect([...asked].sort()).toEqual([...listed, 'DIRECTORY'].sort());
  });
});
