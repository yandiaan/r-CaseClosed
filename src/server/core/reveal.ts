import type { CaseReveal, LocText } from '../../shared/types/api';
import type { Case } from './types';

/**
 * Build the post-case CaseReveal payload for after the session has ended (`done === true`).
 * Never call or attach this while a session is still in progress.
 */
export function buildCaseReveal(c: Case): CaseReveal {
  const nameById = new Map<string, string>(
    c.suspects.map((s) => [s.id, s.name]),
  );
  const stmtById = new Map(c.statements.map((st) => [st.id, st]));
  const evById = new Map(c.evidence.map((ev) => [ev.id, ev]));

  const fakeEvidenceIds = c.evidence
    .filter((ev) => ev.fake === true)
    .map((ev) => ev.id);

  const explanations: LocText[] = [];
  const clueLinks: NonNullable<CaseReveal['clueLinks']> = [];

  for (const keyId of c.keyEvidenceIds) {
    const ev = evById.get(keyId);
    if (!ev || !ev.refutes) continue;
    const refutedStmt = stmtById.get(ev.refutes);
    if (!refutedStmt) continue;
    const culpritName = nameById.get(refutedStmt.by) ?? refutedStmt.by;
    clueLinks.push({
      suspectId: refutedStmt.by,
      evidence: { key: ev.nameKey },
      observation: { key: ev.foundKey, params: { ...ev.params } },
      testimony: { key: refutedStmt.textKey, params: { ...refutedStmt.params } },
    });
    explanations.push({
      key: 'case.reveal.refuted_lie',
      params: {
        suspect: culpritName,
        evidence: ev.kind,
        statement: refutedStmt.id,
      },
    });
  }

  for (const ev of c.evidence) {
    if (ev.fake === true) {
      explanations.push({
        key: 'case.reveal.fake_evidence',
        params: {
          evidence: ev.kind,
        },
      });
    }
  }

  explanations.push({
    key: 'case.reveal.method',
    params: {
      room: c.method.room,
      slot: c.method.slot,
    },
  });

  return {
    culpritIds: [...c.culprits],
    method: {
      room: c.method.room,
      slot: c.method.slot,
    },
    keyEvidenceIds: [...c.keyEvidenceIds],
    fakeEvidenceIds,
    explanations,
    clueLinks,
  };
}
