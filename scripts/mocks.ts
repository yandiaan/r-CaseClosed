import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { generateCase } from '../src/server/core/caseGenerator';
import { buildCaseReveal } from '../src/server/core/reveal';
import {
  getPublicStatementsForSuspect,
  toPublicCase,
  toPublicEvidence,
  toPublicStatement,
} from '../src/server/core/toPublicCase';
import type { Case } from '../src/server/core/types';
import type {
  AccuseResponse,
  ApiErrorResponse,
  AskResponse,
  CaseOutcome,
  CaseResult,
  CommunityStats,
  InitResponse,
  InspectResponse,
  LeaderboardEntry,
  LeaderboardResponse,
  PlayerHubResponse,
  RefuteResponse,
  ScoreBreakdown,
  SessionState,
  SettingsResponse,
  ShareResponse,
  SuspectAccuseStat,
  UserProfile,
} from '../src/shared/types/api';

const MOCK_SECRET = 'mock-secret';
const MOCK_SUBREDDIT_ID = 't5_mock';
const MOCK_SUBREDDIT_NAME = 'CaseClosedTest';
const TUESDAY_DATE = '2026-12-01'; // Tuesday -> tue_fake_evidence (1 fake evidence)
const WEDNESDAY_DATE = '2026-12-02'; // Wednesday -> wed_accomplices (2 culprits)

const TUESDAY_STARTED_AT = Date.UTC(2026, 11, 1, 8, 0, 0);
const WEDNESDAY_STARTED_AT = Date.UTC(2026, 11, 2, 8, 0, 0);

export interface MockFileMap {
  'init.json': InitResponse;
  'init.wed.json': InitResponse;
  'inspect.evidence.json': InspectResponse;
  'inspect.decoy.json': InspectResponse;
  'ask.json': AskResponse;
  'refute.correct.json': RefuteResponse;
  'refute.wrong.json': RefuteResponse;
  'accuse.wrong.json': AccuseResponse;
  'accuse.correct.json': AccuseResponse;
  'accuse.perfect.json': AccuseResponse;
  'accuse.failed.json': AccuseResponse;
  'error.json': ApiErrorResponse;
  'leaderboard.json': LeaderboardResponse;
  'player.json': PlayerHubResponse;
  'settings.json': SettingsResponse;
  'share.json': ShareResponse;
}

export type MockFileName = keyof MockFileMap;

export const MOCK_FILE_NAMES: readonly MockFileName[] = [
  'init.json',
  'init.wed.json',
  'inspect.evidence.json',
  'inspect.decoy.json',
  'ask.json',
  'refute.correct.json',
  'refute.wrong.json',
  'accuse.wrong.json',
  'accuse.correct.json',
  'accuse.perfect.json',
  'accuse.failed.json',
  'error.json',
  'leaderboard.json',
  'player.json',
  'settings.json',
  'share.json',
] as const;

function sortKeysDeep(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortKeysDeep);
  }
  if (value !== null && typeof value === 'object') {
    const sorted: Record<string, unknown> = {};
    const keys = Object.keys(value as Record<string, unknown>).sort();
    for (const key of keys) {
      sorted[key] = sortKeysDeep((value as Record<string, unknown>)[key]);
    }
    return sorted;
  }
  return value;
}

/** Deterministic 2-space JSON with recursively sorted keys and trailing newline. */
export function serializeMockJson(value: unknown): string {
  return `${JSON.stringify(sortKeysDeep(value), null, 2)}\n`;
}

function buildMockUser(): UserProfile {
  return {
    name: 'detective_mock',
    snoovatarUrl: null,
    streak: 3,
    bestStreak: 7,
    solvedCount: 12,
    perfectCount: 4,
    rank: 'detective',
    lang: 'en',
    flairOptIn: true,
    hasPlayedBefore: true,
  };
}

function buildFreshSession(startedAt: number): SessionState {
  return {
    startedAt,
    elapsedSec: 0,
    credibility: 3,
    maxCredibility: 3,
    triesLeft: 3,
    maxTries: 3,
    inspectedObjectIds: [],
    evidence: [],
    askedSuspectIds: [],
    statements: [],
    refutedStatementIds: [],
    wrongAccusations: [],
    done: false,
    shared: false,
    result: null,
  };
}

/**
 * PRD 2.4 score computation:
 *   score = round(max(0, 1000 - 250*wrongAccusations + 100*correctRefutes
 *           - 50*wrongRefutes + perfectBonus + max(0, 300 - 2*elapsedSec)) * multiplier)
 * Failed cases (COLD_CASE) always have score = 0, base = 0, timeBonus = 0, perfectBonus = 0.
 */
function computeScore(params: {
  outcome: CaseOutcome;
  wrongAccusations: number;
  correctRefutes: number;
  wrongRefutes: number;
  elapsedSec: number;
  multiplier: number;
}): { score: number; scoreBreakdown: ScoreBreakdown } {
  const failed = params.outcome === 'COLD_CASE';
  const base = failed ? 0 : 1000;
  const wrongAccusationPenalty =
    params.wrongAccusations === 0 ? 0 : -250 * params.wrongAccusations;
  const correctRefuteBonus = 100 * params.correctRefutes;
  const wrongRefutePenalty =
    params.wrongRefutes === 0 ? 0 : -50 * params.wrongRefutes;
  const perfectBonus = params.outcome === 'PERFECT' ? 300 : 0;
  const timeBonus = failed ? 0 : Math.max(0, 300 - 2 * params.elapsedSec);

  const scoreBreakdown: ScoreBreakdown = {
    base,
    wrongAccusations: params.wrongAccusations,
    wrongAccusationPenalty,
    correctRefutes: params.correctRefutes,
    correctRefuteBonus,
    wrongRefutes: params.wrongRefutes,
    wrongRefutePenalty,
    perfectBonus,
    timeBonus,
    multiplier: params.multiplier,
  };

  if (failed) {
    return { score: 0, scoreBreakdown };
  }

  const raw = Math.max(
    0,
    base +
      wrongAccusationPenalty +
      correctRefuteBonus +
      wrongRefutePenalty +
      perfectBonus +
      timeBonus,
  );
  const score = Math.round(raw * params.multiplier);
  return { score, scoreBreakdown };
}

function buildCommunityStats(c: Case): CommunityStats {
  const culpritSet = new Set(c.culprits);
  const counts = c.suspects.map((s, idx) =>
    culpritSet.has(s.id) ? 62 : 12 + idx * 4,
  );
  const totalAccusations = counts.reduce((sum, n) => sum + n, 0);
  const accuseDistribution: SuspectAccuseStat[] = c.suspects.map((s, idx) => {
    const count = counts[idx]!;
    return {
      suspectId: s.id,
      count,
      percentage: Math.round((count / totalAccusations) * 100),
    };
  });

  return {
    played: 120,
    finished: 96,
    solvedRate: 78,
    perfectCount: 24,
    accuseDistribution,
  };
}

function buildCaseResult(
  c: Case,
  params: {
    outcome: CaseOutcome;
    wrongAccusations: number;
    correctRefutes: number;
    wrongRefutes: number;
    elapsedSec: number;
    rankInSub: number | null;
    streak: number;
  },
): CaseResult {
  const { score, scoreBreakdown } = computeScore({
    outcome: params.outcome,
    wrongAccusations: params.wrongAccusations,
    correctRefutes: params.correctRefutes,
    wrongRefutes: params.wrongRefutes,
    elapsedSec: params.elapsedSec,
    multiplier: c.twist.scoreMultiplier,
  });

  return {
    outcome: params.outcome,
    score,
    scoreBreakdown,
    elapsedSec: params.elapsedSec,
    flaggedFast: params.elapsedSec < 15,
    rankInSub: params.rankInSub,
    reveal: buildCaseReveal(c),
    communityStats: buildCommunityStats(c),
    streak: params.streak,
    rank: 'detective',
    phantomClue: null,
  };
}

export function buildAllMocks(): MockFileMap {
  const tueCase = generateCase({
    secret: MOCK_SECRET,
    subredditId: MOCK_SUBREDDIT_ID,
    subredditName: MOCK_SUBREDDIT_NAME,
    date: TUESDAY_DATE,
  });

  const wedCase = generateCase({
    secret: MOCK_SECRET,
    subredditId: MOCK_SUBREDDIT_ID,
    subredditName: MOCK_SUBREDDIT_NAME,
    date: WEDNESDAY_DATE,
  });

  const user = buildMockUser();

  const initTue: InitResponse = {
    v: 1,
    user,
    case: toPublicCase(tueCase, {}),
    session: buildFreshSession(TUESDAY_STARTED_AT),
  };

  const initWed: InitResponse = {
    v: 1,
    user,
    case: toPublicCase(wedCase, {}),
    session: buildFreshSession(WEDNESDAY_STARTED_AT),
  };

  // Inspect: first evidence hotspot and first decoy hotspot from Tuesday case
  const evSceneObj = tueCase.sceneObjects.find(
    (o) => o.kind === 'evidence' && o.evidenceId !== undefined,
  );
  if (!evSceneObj || !evSceneObj.evidenceId) {
    throw new Error('Expected at least one evidence scene object in Tuesday case');
  }
  const foundEv = tueCase.evidence.find((e) => e.id === evSceneObj.evidenceId);
  if (!foundEv) {
    throw new Error(`Missing evidence ${evSceneObj.evidenceId} in Tuesday case`);
  }
  const publicFoundEv = toPublicEvidence(foundEv, evSceneObj.id);

  const inspectEvidence: InspectResponse = {
    v: 1,
    objectId: evSceneObj.id,
    alreadyInspected: false,
    evidence: publicFoundEv,
    text: publicFoundEv.foundText,
  };

  const decoySceneObj = tueCase.sceneObjects.find((o) => o.kind === 'decoy');
  if (!decoySceneObj) {
    throw new Error('Expected at least one decoy scene object in Tuesday case');
  }

  const inspectDecoy: InspectResponse = {
    v: 1,
    objectId: decoySceneObj.id,
    alreadyInspected: false,
    evidence: null,
    text: { key: decoySceneObj.textKey, params: { ...decoySceneObj.params } },
  };

  // Ask: interrogate the culprit before any refutation
  const culpritId = tueCase.culprits[0];
  if (!culpritId) {
    throw new Error('Expected at least one culprit in Tuesday case');
  }
  const ask: AskResponse = {
    v: 1,
    suspectId: culpritId,
    statements: getPublicStatementsForSuspect(tueCase, culpritId, []),
  };

  // Refute: correct (unlocks bonus statement) & wrong (costs 1 credibility)
  const keyEvId = tueCase.keyEvidenceIds[0];
  const keyEv = tueCase.evidence.find((e) => e.id === keyEvId);
  const refutedStmtId = keyEv?.refutes;
  const unlockedBonus = tueCase.statements.find(
    (st) => st.isBonus && st.unlockedByStmtId === refutedStmtId,
  );
  if (!refutedStmtId || !unlockedBonus) {
    throw new Error('Expected key evidence with refuted statement and bonus statement');
  }

  const refuteCorrect: RefuteResponse = {
    v: 1,
    correct: true,
    newStatement: toPublicStatement(unlockedBonus, new Set([refutedStmtId])),
    credibility: 3,
    feedback: { key: 'case.refute.correct', params: {} },
  };

  const refuteWrong: RefuteResponse = {
    v: 1,
    correct: false,
    newStatement: null,
    credibility: 2,
    feedback: { key: 'case.refute.wrong', params: {} },
  };

  // Accuse: wrong, correct (CASE_CLOSED), perfect (PERFECT), failed (3rd wrong -> COLD_CASE)
  const accuseWrong: AccuseResponse = {
    v: 1,
    correct: false,
    perfect: false,
    triesLeft: 2,
    result: null,
  };

  const accuseCorrect: AccuseResponse = {
    v: 1,
    correct: true,
    perfect: false,
    triesLeft: 2,
    result: buildCaseResult(tueCase, {
      outcome: 'CASE_CLOSED',
      wrongAccusations: 1,
      correctRefutes: 1,
      wrongRefutes: 0,
      elapsedSec: 95,
      rankInSub: 14,
      streak: user.streak + 1,
    }),
  };

  const accusePerfect: AccuseResponse = {
    v: 1,
    correct: true,
    perfect: true,
    triesLeft: 3,
    result: buildCaseResult(tueCase, {
      outcome: 'PERFECT',
      wrongAccusations: 0,
      correctRefutes: 1,
      wrongRefutes: 0,
      elapsedSec: 70,
      rankInSub: 3,
      streak: user.streak + 1,
    }),
  };

  const accuseFailed: AccuseResponse = {
    v: 1,
    correct: false,
    perfect: false,
    triesLeft: 0,
    result: buildCaseResult(tueCase, {
      outcome: 'COLD_CASE',
      wrongAccusations: 3,
      correctRefutes: 0,
      wrongRefutes: 2,
      elapsedSec: 180,
      rankInSub: null,
      streak: user.streak + 1,
    }),
  };

  // Error envelope
  const errorResp: ApiErrorResponse = {
    v: 1,
    error: {
      code: 'NO_CREDIBILITY',
      message: 'No credibility remaining for refutation.',
    },
  };

  // Leaderboard (daily scope for Tuesday)
  const meEntry: LeaderboardEntry = {
    rank: 3,
    username: user.name,
    score: accusePerfect.result!.score,
    elapsedSec: accusePerfect.result!.elapsedSec,
    playerRank: 'detective',
    streak: user.streak + 1,
    isCurrentUser: true,
  };

  const leaderboard: LeaderboardResponse = {
    v: 1,
    scope: 'day',
    periodKey: TUESDAY_DATE,
    top: [
      {
        rank: 1,
        username: 'sherlock_snoo',
        score: 1640,
        elapsedSec: 30,
        playerRank: 'chief_detective',
        streak: 14,
        isCurrentUser: false,
      },
      {
        rank: 2,
        username: 'noir_mod',
        score: 1590,
        elapsedSec: 55,
        playerRank: 'inspector',
        streak: 9,
        isCurrentUser: false,
      },
      meEntry,
    ],
    me: meEntry,
  };

  // Player hub (read-only menu before opening Tuesday's case)
  const player: PlayerHubResponse = {
    v: 1,
    name: user.name,
    lang: user.lang,
    avatarId: 'arga',
    rank: user.rank,
    streak: user.streak,
    bestStreak: user.bestStreak,
    solved: user.solvedCount,
    perfect: user.perfectCount,
    level: Math.min(user.solvedCount + 1, 20),
    levelCount: 20,
    today: TUESDAY_DATE,
    nextCaseAt: Date.UTC(2026, 11, 2, 0, 0, 0),
    todayScore: null,
    calendar: [
      { date: '2026-11-25', status: 'UNPLAYED' },
      { date: '2026-11-26', status: 'UNPLAYED' },
      { date: '2026-11-27', status: 'UNPLAYED' },
      { date: '2026-11-28', status: 'CASE_CLOSED' },
      { date: '2026-11-29', status: 'PERFECT' },
      { date: '2026-11-30', status: 'CASE_CLOSED' },
      { date: '2026-12-01', status: 'UNPLAYED' },
    ],
  };

  // Settings
  const settings: SettingsResponse = {
    v: 1,
    ok: true,
    lang: 'id',
    flairOptIn: true,
  };

  // Share
  const share: ShareResponse = {
    v: 1,
    commentId: 't1_mockcomment1',
    commentUrl: `https://www.reddit.com/r/${MOCK_SUBREDDIT_NAME}/comments/mockpost1/case_${tueCase.caseNo}/mockcomment1/`,
  };

  return {
    'init.json': initTue,
    'init.wed.json': initWed,
    'inspect.evidence.json': inspectEvidence,
    'inspect.decoy.json': inspectDecoy,
    'ask.json': ask,
    'refute.correct.json': refuteCorrect,
    'refute.wrong.json': refuteWrong,
    'accuse.wrong.json': accuseWrong,
    'accuse.correct.json': accuseCorrect,
    'accuse.perfect.json': accusePerfect,
    'accuse.failed.json': accuseFailed,
    'error.json': errorResp,
    'leaderboard.json': leaderboard,
    'player.json': player,
    'settings.json': settings,
    'share.json': share,
  };
}

export function writeAllMocks(outDir: string): void {
  mkdirSync(outDir, { recursive: true });
  const mocks = buildAllMocks();
  for (const fileName of MOCK_FILE_NAMES) {
    const outPath = resolve(outDir, fileName);
    writeFileSync(outPath, serializeMockJson(mocks[fileName]), 'utf8');
  }
}

const isMainModule =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isMainModule) {
  const scriptDir = dirname(fileURLToPath(import.meta.url));
  const mocksDir = resolve(scriptDir, '../src/shared/mocks');
  writeAllMocks(mocksDir);
  console.log(`Generated ${MOCK_FILE_NAMES.length} mock files in ${mocksDir}`);
}
