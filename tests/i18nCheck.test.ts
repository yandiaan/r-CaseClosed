import { describe, expect, it } from 'vitest';
import {
  checkI18nPair,
  extractPlaceholders,
  formatI18nCheckReport,
} from '../scripts/i18nCheck';

describe('scripts/i18nCheck', () => {
  it('passes when en and id have matching keys and placeholder sets', () => {
    const en = {
      'case.room.mod_office': 'Mod Office',
      'case.stmt.location.other.true': 'I saw {o} in {room} at {slot}.',
      'case.ev.keycard.found': 'Entry to {room} at {slot}.',
    };
    const id = {
      'case.room.mod_office': 'Ruang Mod',
      'case.stmt.location.other.true': 'Aku melihat {o} di {room} jam {slot}.',
      'case.ev.keycard.found': 'Akses jam {slot} ke {room}.',
    };

    const result = checkI18nPair('case.json', en, id);
    expect(result.ok).toBe(true);
    expect(result.skipped).toBe(false);
    expect(result.errors).toEqual([]);
    expect(result.missingInId).toEqual([]);
    expect(result.extraInId).toEqual([]);
    expect(result.placeholderMismatches).toEqual([]);
    expect(result.keyCount).toBe(3);
  });

  it('fails and reports missing keys in id', () => {
    const en = {
      'case.refute.correct': 'Caught!',
      'case.refute.wrong': 'Wrong clue.',
    };
    const id = {
      'case.refute.correct': 'Tertangkap!',
    };

    const result = checkI18nPair('case.json', en, id);
    expect(result.ok).toBe(false);
    expect(result.missingInId).toEqual(['case.refute.wrong']);
    expect(result.extraInId).toEqual([]);
    expect(result.errors.some((e) => e.includes('case.refute.wrong'))).toBe(true);
  });

  it('fails and reports extra keys in id', () => {
    const en = {
      'ui.btn.accuse': 'Accuse',
    };
    const id = {
      'ui.btn.accuse': 'Tuduh',
      'ui.btn.orphan': 'Tidak terpakai',
    };

    const result = checkI18nPair('ui.json', en, id);
    expect(result.ok).toBe(false);
    expect(result.missingInId).toEqual([]);
    expect(result.extraInId).toEqual(['ui.btn.orphan']);
    expect(result.errors.some((e) => e.includes('ui.btn.orphan'))).toBe(true);
  });

  it('fails and reports placeholder mismatches per key', () => {
    const en = {
      'case.stmt.location.self.true': 'I was in {room} at {slot}.',
      'case.reveal.refuted_lie': '{suspect} lied, exposed by {evidence}.',
    };
    const id = {
      'case.stmt.location.self.true': 'Aku di {room}.',
      'case.reveal.refuted_lie': '{suspect} berbohong, dibongkar {ev}.',
    };

    const result = checkI18nPair('case.json', en, id);
    expect(result.ok).toBe(false);
    expect(result.placeholderMismatches).toEqual([
      {
        key: 'case.reveal.refuted_lie',
        enPlaceholders: ['evidence', 'suspect'],
        idPlaceholders: ['ev', 'suspect'],
      },
      {
        key: 'case.stmt.location.self.true',
        enPlaceholders: ['room', 'slot'],
        idPlaceholders: ['room'],
      },
    ]);
    expect(result.errors).toHaveLength(2);
  });

  it('skips with a warning when both en and id files are absent', () => {
    const result = checkI18nPair('ui.json', undefined, undefined);
    expect(result.ok).toBe(true);
    expect(result.skipped).toBe(true);
    expect(result.errors).toEqual([]);
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).toContain('ui.json');
  });

  it('fails clearly when only one side of a pair is absent', () => {
    const missingId = checkI18nPair(
      'case.json',
      { 'case.refute.correct': 'Caught!' },
      undefined,
    );
    expect(missingId.ok).toBe(false);
    expect(missingId.skipped).toBe(false);
    expect(missingId.errors[0]).toContain('id/case.json');

    const missingEn = checkI18nPair(
      'ui.json',
      undefined,
      { 'ui.btn.accuse': 'Tuduh' },
    );
    expect(missingEn.ok).toBe(false);
    expect(missingEn.skipped).toBe(false);
    expect(missingEn.errors[0]).toContain('en/ui.json');
  });

  it('rejects non-flat or non-string JSON structures', () => {
    const nested = checkI18nPair(
      'ui.json',
      { nested: { a: 'b' } },
      { nested: 'ok' },
    );
    expect(nested.ok).toBe(false);
    expect(nested.errors[0]).toContain('must map to a string');

    const arrayRoot = checkI18nPair('case.json', ['a'], { a: 'b' });
    expect(arrayRoot.ok).toBe(false);
    expect(arrayRoot.errors[0]).toContain('flat JSON object');
  });

  it('extracts sorted unique placeholders and formats reports clearly', () => {
    expect(extractPlaceholders('{slot} {room} {slot}')).toEqual([
      'room',
      'slot',
    ]);

    const report = formatI18nCheckReport({
      ok: false,
      pairs: [
        checkI18nPair('case.json', { a: 'hello' }, undefined),
        checkI18nPair('ui.json', undefined, undefined),
      ],
    });
    expect(report).toContain('[FAIL] case.json');
    expect(report).toContain('[WARN] ui.json (skipped)');
    expect(report).toContain('i18n check failed.');
  });
});
