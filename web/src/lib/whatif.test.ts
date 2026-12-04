import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { replay, WhatIfRow } from './whatif';

const fix = JSON.parse(readFileSync(new URL('../../../tests/fixtures/whatif_cases.json', import.meta.url), 'utf8'));

describe('replay matches the Python reference', () => {
  fix.cases.forEach((c: { delta: Record<string, number>; expected: unknown[] }, i: number) => {
    it(`case ${i}`, () => {
      expect(replay(fix.rows as WhatIfRow[], c.delta).slice(0, 15)).toEqual(c.expected);
    });
  });
});
