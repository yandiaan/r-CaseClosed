import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { generateCase } from '../../src/server/core/caseGenerator';
import {
  ask,
  createSession,
  inspect,
  refute,
} from '../../src/server/core/engine';
import {
  getCaseI18nKeyMap,
  getCaseI18nKeys,
  type CaseI18nGroup,
} from '../../src/server/core/i18nKeys';
import { buildCaseReveal } from '../../src/server/core/reveal';
import { toPublicCase } from '../../src/server/core/toPublicCase';
import type { LocText } from '../../src/shared/types/api';

const EN_CASE_PATH = resolve(
  process.cwd(),
  'src/shared/i18n/en/case.json',
);

const ID_CASE_PATH = resolve(
  process.cwd(),
  'src/shared/i18n/id/case.json',
);

const enCase = JSON.parse(
  readFileSync(EN_CASE_PATH, 'utf8'),
) as Record<string, string>;

const idCase = JSON.parse(
  readFileSync(ID_CASE_PATH, 'utf8'),
) as Record<string, unknown>;

const PLACEHOLDER_RE = /\{([a-zA-Z0-9_]+)\}/g;

function extractPlaceholders(template: string): string[] {
  const found = new Set<string>();
  for (const match of template.matchAll(PLACEHOLDER_RE)) {
    found.add(match[1]!);
  }
  return [...found].sort();
}

function addDaysUtc(baseDate: string, days: number): string {
  const [y, m, d] = baseDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d! + days));
  return dt.toISOString().slice(0, 10);
}

describe('i18nKeys & id/case.json coverage', () => {
  const specs = getCaseI18nKeys();
  const specMap = getCaseI18nKeyMap();

  it('id/case.json is a flat object of non-empty strings', () => {
    expect(typeof idCase).toBe('object');
    expect(idCase).not.toBeNull();
    expect(Array.isArray(idCase)).toBe(false);

    for (const [key, val] of Object.entries(idCase)) {
      expect(typeof val, `value for "${key}" must be string`).toBe('string');
      expect(
        (val as string).trim().length,
        `value for "${key}" must be non-empty`,
      ).toBeGreaterThan(0);
    }
  });

  it('has the exact same key set as en/case.json and getCaseI18nKeys()', () => {
    const enKeys = new Set(Object.keys(enCase));
    const idKeys = new Set(Object.keys(idCase));
    const specKeys = new Set(specs.map((s) => s.key));

    const missingFromEn = [...enKeys].filter((k) => !idKeys.has(k));
    const extraVsEn = [...idKeys].filter((k) => !enKeys.has(k));
    const missingFromSpec = [...specKeys].filter((k) => !idKeys.has(k));
    const orphanVsSpec = [...idKeys].filter((k) => !specKeys.has(k));

    expect(
      missingFromEn,
      `Missing keys in id/case.json vs en/case.json: ${missingFromEn.join(', ')}`,
    ).toEqual([]);
    expect(
      extraVsEn,
      `Extra keys in id/case.json vs en/case.json: ${extraVsEn.join(', ')}`,
    ).toEqual([]);
    expect(
      missingFromSpec,
      `Missing keys in id/case.json vs getCaseI18nKeys(): ${missingFromSpec.join(', ')}`,
    ).toEqual([]);
    expect(
      orphanVsSpec,
      `Orphan keys in id/case.json vs getCaseI18nKeys(): ${orphanVsSpec.join(', ')}`,
    ).toEqual([]);
  });

  it('has identical placeholder sets per key as en/case.json and no stray braces', () => {
    for (const spec of specs) {
      const enVal = enCase[spec.key]!;
      const idVal = idCase[spec.key] as string;

      const enPlaceholders = extractPlaceholders(enVal);
      const idPlaceholders = extractPlaceholders(idVal);

      expect(
        idPlaceholders,
        `Key "${spec.key}" placeholder mismatch (EN: ${enPlaceholders.join(', ')}; ID: ${idPlaceholders.join(', ')})`,
      ).toEqual(enPlaceholders);

      const allowed = new Set([
        ...spec.requiredParams,
        ...(spec.optionalParams ?? []),
      ]);
      for (const req of spec.requiredParams) {
        expect(
          idPlaceholders,
          `Key "${spec.key}" is missing required placeholder "{${req}}"`,
        ).toContain(req);
      }
      for (const ph of idPlaceholders) {
        expect(
          allowed.has(ph),
          `Key "${spec.key}" has unexpected placeholder "{${ph}}"`,
        ).toBe(true);
      }

      const stripped = idVal.replace(PLACEHOLDER_RE, '');
      expect(stripped, `Key "${spec.key}" has stray brace`).not.toMatch(/[{}]/);
    }
  });

  it('meets copy length, host-sub, and tone constraints for 360x640', () => {
    for (const spec of specs) {
      const enText = enCase[spec.key]!;
      const idText = idCase[spec.key] as string;

      // No em dashes (antislop R-02).
      expect(idText, `Key "${spec.key}" contains an em dash`).not.toContain('—');

      // No hardcoded subreddit names other than host r/{sub}.
      const subMatches = [...idText.matchAll(/\br\/([^\s.,!?;:'")]+)/g)].map(
        (m) => m[1],
      );
      for (const sub of subMatches) {
        expect(
          sub,
          `Key "${spec.key}" names a non-host subreddit "r/${sub}"`,
        ).toBe('{sub}');
      }

      // Preserve r/{sub} prefix whenever EN uses it.
      if (enText.includes('r/{sub}')) {
        expect(
          idText,
          `Key "${spec.key}" must preserve the r/{sub} prefix`,
        ).toContain('r/{sub}');
      }

      // No u/ prefix on fictional suspect names (PRD 2.3).
      expect(idText, `Key "${spec.key}" uses u/ prefix`).not.toMatch(/\bu\//);

      if (spec.group === 'stmt') {
        expect(
          idText.length,
          `Statement "${spec.key}" exceeds 100 chars (${idText.length})`,
        ).toBeLessThanOrEqual(100);
      }

      if (spec.key.endsWith('.brief')) {
        expect(
          idText.length,
          `Brief "${spec.key}" exceeds 250 chars (${idText.length})`,
        ).toBeLessThanOrEqual(250);
      }

      // Keep ID text within 115% of EN length (allowing +2 chars slack for very short labels < 15 chars).
      const maxLen =
        enText.length >= 15
          ? Math.ceil(enText.length * 1.15)
          : Math.max(Math.ceil(enText.length * 1.15), enText.length + 2);
      expect(
        idText.length,
        `Key "${spec.key}" is too long for 360x640 (ID ${idText.length} vs EN ${enText.length}, max ${maxLen})`,
      ).toBeLessThanOrEqual(maxLen);
    }
  });

  it('covers every LocText emitted across 300 generated cases (all 7 weekdays)', () => {
    const emittedKeys = new Set<string>();

    const checkLocText = (loc: LocText, context: string) => {
      emittedKeys.add(loc.key);
      expect(
        specMap.has(loc.key),
        `Emitted key "${loc.key}" (${context}) missing from getCaseI18nKeys()`,
      ).toBe(true);
      expect(
        Object.prototype.hasOwnProperty.call(idCase, loc.key),
        `Emitted key "${loc.key}" (${context}) missing from id/case.json`,
      ).toBe(true);

      const template = idCase[loc.key] as string;
      const placeholders = extractPlaceholders(template);
      const params = loc.params ?? {};

      for (const ph of placeholders) {
        expect(
          Object.prototype.hasOwnProperty.call(params, ph),
          `Emitted LocText "${loc.key}" (${context}) did not provide param "${ph}"`,
        ).toBe(true);
        expect(
          String(params[ph]).length,
          `Emitted LocText "${loc.key}" (${context}) provided empty param "${ph}"`,
        ).toBeGreaterThan(0);
      }
    };

    for (let i = 0; i < 300; i++) {
      const date = addDaysUtc('2026-12-01', i);
      const c = generateCase({
        secret: `i18n-test-secret-${i % 7}`,
        subredditId: `t5_sub${i % 5}`,
        subredditName: 'CaseClosedTest',
        date,
      });

      const pub = toPublicCase(c);
      checkLocText(pub.twist.name, `${date}:twist.name`);
      checkLocText(pub.twist.description, `${date}:twist.description`);
      checkLocText(pub.theme.title, `${date}:theme.title`);
      checkLocText(pub.theme.brief, `${date}:theme.brief`);
      checkLocText(pub.theme.verb, `${date}:theme.verb`);
      checkLocText(pub.theme.placeLabel, `${date}:theme.placeLabel`);
      for (const room of pub.rooms) {
        checkLocText(room.name, `${date}:room.${room.id}`);
      }
      for (const obj of pub.sceneObjects) {
        checkLocText(obj.label, `${date}:object.${obj.id}`);
      }

      // Exercise engine inspect, ask, refute (correct + wrong), and reveal.
      let session = createSession(c, 1_000_000);

      for (const obj of c.sceneObjects) {
        const res = inspect(c, session, obj.id, 1_001_000);
        expect(res.ok).toBe(true);
        if (!res.ok) continue;
        session = res.session;
        checkLocText(res.response.text, `${date}:inspect.${obj.id}`);
        if (res.response.evidence) {
          checkLocText(
            res.response.evidence.name,
            `${date}:ev.${res.response.evidence.kind}.name`,
          );
          checkLocText(
            res.response.evidence.foundText,
            `${date}:ev.${res.response.evidence.kind}.foundText`,
          );
        }
      }

      for (const suspect of c.suspects) {
        const res = ask(c, session, suspect.id, 1_002_000);
        expect(res.ok).toBe(true);
        if (!res.ok) continue;
        session = res.session;
        for (const stmt of res.response.statements) {
          checkLocText(stmt.text, `${date}:ask.${stmt.id}`);
        }
      }

      // Valid refutation (unlocks bonus statement)
      const refutableEv = c.evidence.find(
        (ev) => ev.fake !== true && ev.refutes !== undefined,
      );
      if (refutableEv && refutableEv.refutes) {
        const res = refute(
          c,
          session,
          refutableEv.refutes,
          refutableEv.id,
          1_003_000,
        );
        expect(res.ok).toBe(true);
        if (res.ok) {
          session = res.session;
          checkLocText(res.response.feedback, `${date}:refute.correct`);
          if (res.response.newStatement) {
            checkLocText(
              res.response.newStatement.text,
              `${date}:refute.bonus.${res.response.newStatement.id}`,
            );
          }
        }
      }

      // Wrong refutation
      const otherStmt = c.statements.find(
        (st) => !st.isBonus && !session.refutedStatementIds.includes(st.id),
      );
      const anyEv = c.evidence.find(
        (ev) => ev.refutes !== otherStmt?.id || ev.fake === true,
      );
      if (otherStmt && anyEv) {
        const res = refute(c, session, otherStmt.id, anyEv.id, 1_004_000);
        expect(res.ok).toBe(true);
        if (res.ok) {
          checkLocText(res.response.feedback, `${date}:refute.wrong`);
        }
      }

      const reveal = buildCaseReveal(c);
      for (const exp of reveal.explanations) {
        checkLocText(exp, `${date}:reveal`);
      }
    }

    // Over 300 cases across all 7 weekdays, every generator-emitted key
    // (excluding UI result labels and server-written comment-only groups)
    // should be seen.
    const nonGeneratorGroups = new Set<CaseI18nGroup>([
      'result',
      'share',
      'recap',
      'howto',
      'venue',
    ]);
    const expectedGeneratorKeyCount = specs.filter(
      (s) => !nonGeneratorGroups.has(s.group),
    ).length;
    expect(emittedKeys.size).toBe(expectedGeneratorKeyCount);
  });
});
