import fs from 'node:fs';
import { describe, expect, it } from 'vitest';

const COMPONENTS = [
  'ComfyUI',
  'Wan 2.2',
  'LTX weights',
  'HunyuanVideo',
  'OpenMontage',
  'IV Studio',
  'MediaPipe + face_landmarker model',
  'Real-ESRGAN code + weights',
];

function rows(): Array<Record<string, string>> {
  const file = new URL('../../docs/LICENSES.md', import.meta.url);
  const lines = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split(/\r?\n/).filter((l) => l.startsWith('|')) : [];
  const cells = (l: string) => l.slice(1, l.lastIndexOf('|')).split('|').map((c) => c.trim());
  const [head, ...body] = lines;
  if (!head) return [];
  const cols = cells(head);
  return body
    .filter((l) => !/^\|\s*:?-/.test(l))
    .map((l) => Object.fromEntries(cells(l).map((c, i) => [cols[i], c])));
}

describe('L1 license + repo verification', () => {
  it('docs/LICENSES.md has exactly one row each for every component', () => {
    expect(rows().map((r) => r.Component).sort()).toEqual([...COMPONENTS].sort());
  });

  it.each(COMPONENTS)('%s row: https source fetched (UTC stamp, not future), license id, commercial ∈ {yes, no, review}', (name) => {
    const r = rows().find((x) => x.Component === name);
    expect(r?.Source).toMatch(/^https:\/\/\S+$/);
    const fetched = r?.Fetched ?? '';
    expect(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}Z$/.test(fetched) && Date.parse(fetched) <= Date.now()).toBe(true);
    expect(r?.License).toMatch(/^(LicenseRef-[A-Za-z0-9.-]+|[A-Za-z0-9.+-]+)$/);
    expect(['yes', 'no', 'review']).toContain(r?.Commercial);
  });
});
