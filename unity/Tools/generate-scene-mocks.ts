import { strict as assert } from 'node:assert';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { generateCase } from '../../src/server/core/caseGenerator';
import { ask, createSession, inspect, refute } from '../../src/server/core/engine';
import { toPublicCase } from '../../src/server/core/toPublicCase';
import type { InitResponse } from '../../src/shared/types/api';

const output = new URL('../MockData/', import.meta.url);
mkdirSync(output, { recursive: true });

for (const name of ['init', 'init.wed']) {
  const fixture = new URL(`../../src/shared/mocks/${name}.json`, import.meta.url);
  const init = JSON.parse(readFileSync(fixture, 'utf8')) as InitResponse;
  const dailyCase = generateCase({
    secret: 'mock-secret',
    subredditId: 't5_mock',
    subredditName: init.case.subredditName,
    date: init.case.date,
  });

  assert.deepEqual(toPublicCase(dailyCase, {}), init.case);
  const session = createSession(dailyCase, init.session.startedAt);
  const results = init.case.sceneObjects.map(({ id }) => {
    const result = inspect(dailyCase, session, id, init.session.startedAt);
    if (!result.ok) throw new Error(`Fixture inspection failed for ${id}`);
    return result.response;
  });
  if (name === 'init') {
    for (const scenario of ['inspect.evidence', 'inspect.decoy']) {
      const known = JSON.parse(readFileSync(new URL(`../../src/shared/mocks/${scenario}.json`, import.meta.url), 'utf8'));
      assert.deepEqual(results.find(result => result.objectId === known.objectId), known);
    }
  }

  writeFileSync(new URL(`${init.case.date}.json`, output), JSON.stringify(results, null, 2) + '\n');
  const interviews = init.case.suspects.map(({ id }) => {
    const result = ask(dailyCase, session, id, init.session.startedAt);
    if (!result.ok) throw new Error(`Fixture interview failed for ${id}`);
    return result.response;
  });
  writeFileSync(new URL(`interviews-${init.case.date}.json`, output), JSON.stringify(interviews, null, 2) + '\n');

  const full = { ...session, askedSuspectIds: init.case.suspects.map(s => s.id),
    inspectedObjectIds: init.case.sceneObjects.map(o => o.id) };
  const matches = dailyCase.evidence.flatMap(evidence => {
    if (!evidence.refutes || evidence.fake) return [];
    const target = dailyCase.statements.find(statement => statement.id === evidence.refutes);
    if (!target) return [];
    const heard = { ...full, refutedStatementIds: target.unlockedByStmtId ? [target.unlockedByStmtId] : [] };
    const result = refute(dailyCase, heard, target.id, evidence.id, init.session.startedAt);
    if (!result.ok || !result.response.correct) throw new Error(`Invalid fixture match for ${target.id}`);
    return [{ StatementId: target.id, EvidenceId: evidence.id, Bonus: result.response.newStatement }];
  });
  writeFileSync(new URL(`matches-${init.case.date}.json`, output), JSON.stringify(matches, null, 2) + '\n');
}
