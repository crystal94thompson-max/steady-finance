import { beforeEach, describe, expect, it } from 'vitest';
import { db } from './database';
import { getSettings, normalizeAccent } from './settings';
import { resetDb } from '../test/resetDb';

describe('accent colour', () => {
  beforeEach(async () => { await resetDb(); });

  it('keeps current choices and maps older saved colours to the nearest new one', () => {
    expect(normalizeAccent('mauve')).toBe('mauve');
    expect(normalizeAccent('charcoal')).toBe('burgundy');
    expect(normalizeAccent('blue')).toBe('burgundy');
    expect(normalizeAccent('green')).toBe('sage');
    expect(normalizeAccent('purple')).toBe('mauve');
    expect(normalizeAccent(undefined)).toBe('burgundy');
    expect(normalizeAccent('neon')).toBe('burgundy');
  });

  it('reads an older saved accent as a current one', async () => {
    await db.settings.put({ key: 'app', value: { accent: 'green' } });
    expect((await getSettings()).accent).toBe('sage');
  });
});
