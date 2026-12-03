/**
 * CaseClosed API Contract v1
 *
 * Single source of truth for all `/api/*` request and response shapes (PRD §4.2).
 * Mirrored 1:1 in Unity C# (`unity/Assets/Scripts/Api/ApiTypes.cs`).
 *
 * Rules (TASKS.md §0.2, §0.5):
 * - Pure TypeScript types only (zero runtime code, zero server imports).
 * - Every response carries `v: 1` (contract version).
 * - Additive-only after lock: Unity must ignore unknown JSON fields.
 * - No TypeScript enums: use string-literal unions serialized as JSON strings.
 * - Explicit `T | null` instead of optional fields (except `LocText.params`).
 * - All player-visible text uses `LocText` (`{ key, params }`), never raw sentences.
 * - `PublicCase` NEVER contains secret server fields:
 *   no `truth`, `isLie`, `culprits`, `fake`, `refutes`, `keyEvidenceIds`, `method`,
 *   `unlockedByStmtId`, or uninspected scene-object `kind` / `evidenceId`.
 */

// ============================================================================
// Primitives & Shared Unions
// ============================================================================

/** Contract version included on every API response and error payload. */
export type ApiVersion = 1;

/** Supported UI and case languages (EN default, ID optional). */
export type LanguageCode = 'en' | 'id';

/** Fixed case timeline slots (PRD §3.1). */
export type TimeSlot = '01:00' | '02:00' | '03:00' | '04:00';

/** Suspect trait identifiers used in evidence and statements. */
export type TraitId = 'cat' | 'kopi' | 'night' | 'mod';

/** Evidence categories discoverable in the crime scene. */
export type EvidenceKind = TraitId | 'keycard';

/** Daily twist identifiers mapped by UTC day of week (PRD §2.3). */
export type TwistId =
  | 'mon_warmup'
  | 'tue_fake_evidence'
  | 'wed_accomplices'
  | 'thu_normal'
  | 'fri_normal'
  | 'sat_time_attack'
  | 'sun_cold_case';

/** Case theme identifiers. */
export type ThemeId =
  | 'gold_heist'
  | 'spoiler_leak'
  | 'deleted_ama'
  | 'mass_downvote'
  | 'modqueue_swap'
  | 'flair_theft';

/**
 * Detective rank progression (PRD §2.5 US-6):
 * rookie (0) -> detective (5) -> inspector (15) -> chief_detective (40).
 * Unity resolves display labels via `ui.rank.<rank>`.
 */
export type PlayerRank = 'rookie' | 'detective' | 'inspector' | 'chief_detective';

/** Final case outcome stamp (PRD §2.2, §2.4). */
export type CaseOutcome = 'CASE_CLOSED' | 'PERFECT' | 'COLD_CASE';

/** Leaderboard time window. */
export type LeaderboardScope = 'day' | 'week';

/** High-level category of a suspect's statement. */
export type StatementClaim = 'trait' | 'location';

/**
 * Localized text reference resolved by Unity `StringTable.cs` from
 * `src/shared/i18n/{en,id}/{case,ui}.json` (TASKS.md §0.5).
 *
 * `params` may be omitted or empty `{}` when the template has no placeholders.
 */
export interface LocText {
  key: string;
  params?: Record<string, string | number>;
}

/** Room + time slot pair used for location evidence and accusation method. */
export interface CaseMethod {
  /** Room identifier matching `PublicRoom.id`. */
  room: string;
  slot: TimeSlot;
}

// ============================================================================
// Error Envelope
// ============================================================================

/**
 * Machine-readable API error codes.
 * Unity maps these to localized UI strings via `ui.error.<code>`.
 */
export type ApiErrorCode =
  | 'UNAUTHORIZED'
  | 'BAD_REQUEST'
  | 'NOT_FOUND'
  | 'RATE_LIMITED'
  | 'CASE_ALREADY_FINISHED'
  | 'CASE_EXPIRED'
  | 'INVALID_ACTION_ORDER'
  | 'NO_CREDIBILITY'
  | 'ALREADY_REFUTED'
  | 'NO_TRIES_LEFT'
  | 'DUPLICATE_ACCUSATION'
  | 'INVALID_CULPRIT_COUNT'
  | 'CASE_NOT_FINISHED'
  | 'ALREADY_SHARED'
  | 'INTERNAL_ERROR';

export interface ApiErrorDetail {
  code: ApiErrorCode;
  /** Developer-facing diagnostic message (not player-visible; localize via `code`). */
  message: string;
}

/** Standard error envelope returned on non-2xx responses. */
export interface ApiErrorResponse {
  v: ApiVersion;
  error: ApiErrorDetail;
}

// ============================================================================
// Public Case & Domain Models (Safe for Client — Zero Secret Fields)
// ============================================================================

/** Modular avatar parts rendered by Unity `SuspectAvatar`. */
export interface SuspectLook {
  /** Hex color or palette key for skin tone. */
  skin: string;
  /** Hex color or palette key for hair color. */
  hair: string;
  /** Hair style index. */
  style: number;
  /** Hex color or palette key for shirt color. */
  shirt: string;
  /** Accessory index. */
  acc: number;
}

/** Public suspect profile shown in lineup and interrogation. */
export interface PublicSuspect {
  id: string;
  /** Fictional character name (never prefixed with `u/`). */
  name: string;
  look: SuspectLook;
}

/** Public room entry for method selection and location display. */
export interface PublicRoom {
  id: string;
  name: LocText;
}

/** Public daily twist metadata shown on intro and HUD. */
export interface PublicTwist {
  id: TwistId;
  name: LocText;
  description: LocText;
  /** Total suspects in this case (3–6). */
  suspectCount: number;
  /** Number of culprits required in `AccuseRequest.culpritIds` (1 normally, 2 on Wednesday). */
  culpritCount: number;
  /** True on Saturday time-attack twist. */
  timeAttack: boolean;
  /** Countdown limit in seconds when `timeAttack` is true, otherwise null. */
  timeLimitSec: number | null;
  /** Score multiplier (`1.5` on Saturday, `1` otherwise). */
  scoreMultiplier: number;
}

/** Public case theme copy for the intro dossier. */
export interface PublicTheme {
  id: ThemeId;
  title: LocText;
  brief: LocText;
  verb: LocText;
  placeLabel: LocText;
}

/**
 * One of the 7 interactive hotspots in the crime scene (TKP).
 * Never exposes whether an uninspected hotspot is evidence or decoy.
 */
export interface PublicSceneObject {
  /** Unique hotspot ID passed to `POST /api/inspect` as `objectId`. */
  id: string;
  /** Visual asset/sprite identifier for Unity placement. */
  objectId: string;
  /** Accessible / tooltip label for the hotspot. */
  label: LocText;
  /** True once the current player has inspected this hotspot. */
  inspected: boolean;
  /**
   * Evidence ID discovered here if `inspected` is true and this hotspot held evidence;
   * null if not yet inspected or if the hotspot was a decoy.
   */
  foundEvidenceId: string | null;
}

/**
 * Public evidence item returned on inspection or session resume.
 * Omits server-only `refutes` and `fake`.
 */
export interface PublicEvidence {
  id: string;
  kind: EvidenceKind;
  /** Scene object ID (`PublicSceneObject.id`) where this evidence was found. */
  objectId: string;
  name: LocText;
  foundText: LocText;
  /** Populated for location/time evidence (`kind === 'keycard'`), otherwise null. */
  location: CaseMethod | null;
}

/**
 * Public suspect statement returned by `/api/ask`, `/api/refute`, or session resume.
 * Omits server-only `isLie` and `unlockedByStmtId`.
 */
export interface PublicStatement {
  id: string;
  /** Speaker suspect ID (`PublicSuspect.id`). */
  suspectId: string;
  /** Suspect ID the statement is about (equals `suspectId` for self-claims). */
  subjectId: string;
  claim: StatementClaim;
  text: LocText;
  /** False for the 2 initial statements; true for a bonus statement unlocked via Bantah!. */
  isBonus: boolean;
  /** True once the player has successfully refuted this statement. */
  refuted: boolean;
}

/**
 * Sanitized daily case payload emitted by `toPublicCase()`.
 * Contains NO secret fields (`truth`, `isLie`, `culprits`, `fake`, `refutes`,
 * `keyEvidenceIds`, `method`).
 */
export interface PublicCase {
  /** Case date in `YYYY-MM-DD` (UTC). */
  date: string;
  caseNo: number;
  /** Visual location for the public case, independent of hidden evidence. */
  venue?: import('../venues').CaseVenue;
  /** Host subreddit display name (e.g. `r/CaseClosed`). */
  subredditName: string;
  twist: PublicTwist;
  theme: PublicTheme;
  /** 3–6 fictional suspects. */
  suspects: PublicSuspect[];
  /** 4 rooms available for location clues and accusation method. */
  rooms: PublicRoom[];
  /** 4 time slots (`01:00`–`04:00`). */
  slots: TimeSlot[];
  /** Exactly 7 crime-scene hotspots with per-player inspected/found state. */
  sceneObjects: PublicSceneObject[];
}

// ============================================================================
// User, Session & Result Models
// ============================================================================

/** Current Reddit player profile and persisted preferences. */
export interface UserProfile {
  /** Reddit username (without `u/` prefix). */
  name: string;
  /** Optional Reddit Snoovatar URL; Unity falls back to modular avatar if null or load fails. */
  snoovatarUrl: string | null;
  streak: number;
  bestStreak: number;
  solvedCount: number;
  perfectCount: number;
  rank: PlayerRank;
  lang: LanguageCode;
  flairOptIn: boolean;
  /** False on a player's very first session (triggers 3-step onboarding in Unity). */
  hasPlayedBefore: boolean;
}

/** Record of a previous failed accusation attempt in the current session. */
export interface AccusationAttempt {
  culpritIds: string[];
  method: CaseMethod | null;
  keyEvidenceId: string | null;
}

/**
 * Server-computed score breakdown matching PRD §2.4:
 *   score = round(max(0, 1000 - 250*wrongAccusations + 100*correctRefutes
 *           - 50*wrongRefutes + perfectBonus + max(0, 300 - 2*elapsedSec)) * multiplier)
 * Failed cases (`COLD_CASE`) always have `score = 0`.
 */
export interface ScoreBreakdown {
  /** 1000 when solved, 0 on `COLD_CASE`. */
  base: number;
  /** Number of incorrect accusations made (0–3). */
  wrongAccusations: number;
  /** Signed penalty (`-250 * wrongAccusations`, 0 or negative). */
  wrongAccusationPenalty: number;
  /** Number of correct Bantah! refutations. */
  correctRefutes: number;
  /** Signed bonus (`+100 * correctRefutes`). */
  correctRefuteBonus: number;
  /** Number of wrong Bantah! refutations. */
  wrongRefutes: number;
  /** Signed penalty (`-50 * wrongRefutes`, 0 or negative). */
  wrongRefutePenalty: number;
  /** `+300` when `outcome === 'PERFECT'`, otherwise `0`. */
  perfectBonus: number;
  /** `max(0, 300 - 2 * elapsedSec)` when solved, `0` on `COLD_CASE`. */
  timeBonus: number;
  /** `1.5` on Saturday time attack, `1` otherwise. */
  multiplier: number;
}

/**
 * Post-case truth reveal.
 * ONLY populated inside `CaseResult` after the session has ended (`done === true`).
 */
export interface CaseReveal {
  culpritIds: string[];
  method: CaseMethod;
  keyEvidenceIds: string[];
  /** Planted/fake evidence IDs (empty array on non-fake-evidence days). */
  fakeEvidenceIds: string[];
  /** Localized explanation entries detailing the culprit's lies and key evidence. */
  explanations: LocText[];
  /** Linked evidence and testimony from the finished case. */
  clueLinks?: { suspectId: string; evidence: LocText; observation: LocText; testimony: LocText }[];
}

/** Per-suspect community accusation count for the result bar chart. */
export interface SuspectAccuseStat {
  suspectId: string;
  count: number;
  /** Share of total accusations as a 0–100 integer percentage. */
  percentage: number;
}

/** Subreddit-wide daily statistics shown on the Result screen (PRD §2.5 US-5). */
export interface CommunityStats {
  played: number;
  finished: number;
  /** Completion/solve rate as a 0–100 integer percentage. */
  solvedRate: number;
  perfectCount: number;
  accuseDistribution: SuspectAccuseStat[];
}

/**
 * Final result payload returned ONLY after the case ends
 * (via `AccuseResponse.result` or `InitResponse.session.result`).
 */
export interface CaseResult {
  outcome: CaseOutcome;
  score: number;
  scoreBreakdown: ScoreBreakdown;
  elapsedSec: number;
  /** True if accused < 15s after start; excluded from leaderboard (PRD §4.6). */
  flaggedFast: boolean;
  /** 1-based daily rank in this subreddit, or null if unranked / failed / flagged. */
  rankInSub: number | null;
  reveal: CaseReveal;
  communityStats: CommunityStats;
  /** Updated streak after finishing this case. */
  streak: number;
  /** Updated rank after finishing this case. */
  rank: PlayerRank;
  /** Weekly Phantom Mod clue piece (stretch US-8); null in MVP. */
  phantomClue: LocText | null;
}

/**
 * Per-user daily session state returned by `/api/init` for seamless resume on refresh.
 * Covers credibility (0–3), triesLeft (0–3), discovered evidence, heard & unlocked
 * statements, wrong accusations, and final result once finished.
 */
export interface SessionState {
  /** Unix timestamp in milliseconds when the session started. */
  startedAt: number;
  /** Server-calculated elapsed seconds at response time. */
  elapsedSec: number;
  /** Remaining Bantah! credibility (0–3). At 0, Bantah! is locked. */
  credibility: number;
  /** Maximum credibility (3). */
  maxCredibility: number;
  /** Remaining accusation attempts (0–3). At 0, case ends as `COLD_CASE`. */
  triesLeft: number;
  /** Maximum accusation attempts (3). */
  maxTries: number;
  /** IDs of scene objects (`PublicSceneObject.id`) already inspected. */
  inspectedObjectIds: string[];
  /** All evidence items discovered so far. */
  evidence: PublicEvidence[];
  /** IDs of suspects (`PublicSuspect.id`) already interrogated via `/api/ask`. */
  askedSuspectIds: string[];
  /** All statements heard so far, including initial and unlocked bonus statements. */
  statements: PublicStatement[];
  /** IDs of statements (`PublicStatement.id`) already successfully refuted. */
  refutedStatementIds: string[];
  /** Previous wrong accusations so Unity can mark eliminated suspects. */
  wrongAccusations: AccusationAttempt[];
  /** True once the case has ended (solved or out of tries). */
  done: boolean;
  /** True once the player has shared this case result (enforces 1 share per case). */
  shared: boolean;
  /** Non-null ONLY when `done === true`. */
  result: CaseResult | null;
}

// ============================================================================
// Endpoint Request & Response Contracts (PRD §4.2)
// ============================================================================

/** `GET /api/init` — no request body or query params. */
export interface InitResponse {
  v: ApiVersion;
  user: UserProfile;
  case: PublicCase;
  session: SessionState;
}

/** `POST /api/settings` request body. Pass `null` to leave a field unchanged. */
export interface SettingsRequest {
  lang: LanguageCode | null;
  flairOptIn: boolean | null;
}

/** `POST /api/settings` response body. */
export interface SettingsResponse {
  v: ApiVersion;
  ok: boolean;
  /** Effective language after update. */
  lang: LanguageCode;
  /** Effective flair opt-in flag after update. */
  flairOptIn: boolean;
}

/** `POST /api/inspect` request body. */
export interface InspectRequest {
  /** Hotspot ID (`PublicSceneObject.id`). */
  objectId: string;
}

/** `POST /api/inspect` response body. */
export interface InspectResponse {
  v: ApiVersion;
  objectId: string;
  /** True if this hotspot was already inspected earlier in the session. */
  alreadyInspected: boolean;
  /** Discovered evidence item, or null if the hotspot is a decoy. */
  evidence: PublicEvidence | null;
  /** Localized discovery text (evidence found text or decoy 1-sentence text). */
  text: LocText;
}

/** `POST /api/ask` request body. */
export interface AskRequest {
  /** Suspect ID (`PublicSuspect.id`). */
  suspectId: string;
}

/** `POST /api/ask` response body. */
export interface AskResponse {
  v: ApiVersion;
  suspectId: string;
  /** Suspect's 2 initial statements plus any already-unlocked bonus statements. */
  statements: PublicStatement[];
}

/** `POST /api/refute` request body (Bantah!). */
export interface RefuteRequest {
  statementId: string;
  evidenceId: string;
}

/** `POST /api/refute` response body. */
export interface RefuteResponse {
  v: ApiVersion;
  correct: boolean;
  /** Unlocked bonus statement when `correct` is true, otherwise null. */
  newStatement: PublicStatement | null;
  /** Remaining credibility after this refutation (0–3). */
  credibility: number;
  /** Short localized reaction feedback for HUD/toast. */
  feedback: LocText;
}

/** `POST /api/accuse` request body. */
export interface AccuseRequest {
  /** Required: 1 suspect ID normally, or 2 suspect IDs on Wednesday accomplices twist. */
  culpritIds: string[];
  /** Optional method (room + slot) for PERFECT bonus; send null if omitted. */
  method: CaseMethod | null;
  /** Optional key evidence ID for PERFECT bonus; send null if omitted. */
  keyEvidenceId: string | null;
}

/** `POST /api/accuse` response body. */
export interface AccuseResponse {
  v: ApiVersion;
  correct: boolean;
  /** True only when `correct` is true and both method and key evidence match. */
  perfect: boolean;
  /** Remaining accusation attempts (0–3). */
  triesLeft: number;
  /** Populated ONLY when the case ends (`correct === true` or `triesLeft === 0`), else null. */
  result: CaseResult | null;
}

/** `POST /api/share` request body (empty object `{}`). */
export type ShareRequest = Record<string, never>;

/** `POST /api/share` response body. */
export interface ShareResponse {
  v: ApiVersion;
  commentId: string;
  commentUrl: string;
}

/** `GET /api/leaderboard?scope=day|week` query parameters. */
export interface LeaderboardQuery {
  scope: LeaderboardScope;
}

/** Single row in a daily or weekly leaderboard. */
export interface LeaderboardEntry {
  avatarId?: import('./detective').DetectiveId;
  /** 1-based rank. */
  rank: number;
  /** Reddit username (without `u/` prefix). */
  username: string;
  score: number;
  /** Completion time in seconds for daily scope, or null for weekly aggregates. */
  elapsedSec: number | null;
  playerRank: PlayerRank;
  streak: number;
  /** True if this row belongs to the requesting player. */
  isCurrentUser: boolean;
}

/** `GET /api/leaderboard` response body. */
export interface LeaderboardResponse {
  v: ApiVersion;
  scope: LeaderboardScope;
  /** `YYYY-MM-DD` for `day` scope, `YYYY-Www` ISO week for `week` scope. */
  periodKey: string;
  top: LeaderboardEntry[];
  /** Current player's entry, or null if not yet ranked in this period. */
  me: LeaderboardEntry | null;
}

/** Private read-only data for the player menu. Opening it does not start a case. */
export interface PlayerHubResponse {
  avatarId: import('./detective').DetectiveId;
  v: ApiVersion;
  name: string | null;
  lang: LanguageCode;
  rank: PlayerRank;
  nextRank?: { rank: PlayerRank; minSolved: number } | null;
  streak: number;
  bestStreak: number;
  solved: number;
  perfect: number;
  level: number;
  levelCount: number;
  today: string;
  venue?: import('../venues').CaseVenue;
  nextCaseAt: number;
  todayScore: number | null;
  calendar: { date: string; status: CaseOutcome | 'IN_PROGRESS' | 'UNPLAYED' }[];
}
