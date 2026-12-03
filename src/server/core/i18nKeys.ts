import type { CaseOutcome } from '../../shared/types/api';
import { getTwistById } from './twists';
import { caseVenues, fieldRoomSlots, fieldTraits, fieldVenues, isFieldVenue, venueEvidenceKinds, venueObjectIds } from '../../shared/venues';
import {
  TRAITS,
  type EvidenceKind,
  type ThemeId,
  type TwistId,
} from './types';

export type CaseI18nGroup =
  | 'theme'
  | 'stmt'
  | 'ev'
  | 'object'
  | 'decoy'
  | 'room'
  | 'twist'
  | 'refute'
  | 'reveal'
  | 'result'
  | 'share'
  | 'recap'
  | 'howto'
  | 'venue';

export interface CaseI18nKeySpec {
  key: string;
  group: CaseI18nGroup;
  /** Placeholder names that must appear in the localized string. */
  requiredParams: readonly string[];
  /**
   * Extra placeholder names supplied by the server that a template may
   * optionally interpolate without being an error.
   */
  optionalParams?: readonly string[];
}

// Exhaustive maps tied directly to the union types in `./types` and `api.ts`.
// TypeScript compilation fails if any union member is added or removed.
const THEME_ID_MAP: Record<ThemeId, true> = {
  gold_heist: true,
  spoiler_leak: true,
  deleted_ama: true,
  mass_downvote: true,
  modqueue_swap: true,
  flair_theft: true,
};

const TWIST_ID_MAP: Record<TwistId, true> = {
  mon_warmup: true,
  tue_fake_evidence: true,
  wed_accomplices: true,
  thu_normal: true,
  fri_normal: true,
  sat_time_attack: true,
  sun_cold_case: true,
};

const EVIDENCE_KIND_MAP: Record<EvidenceKind, true> = {
  cat: true,
  kopi: true,
  night: true,
  mod: true,
  keycard: true,
};

const OUTCOME_MAP: Record<CaseOutcome, true> = {
  CASE_CLOSED: true,
  PERFECT: true,
  COLD_CASE: true,
};

// Mirrors `ROOM_POOL` and `SCENE_OBJECT_POOL` in `caseGenerator.ts` (non-exported).
const ROOM_IDS = [
  'mod_office',
  'server_room',
  'break_lounge',
  'archive_desk',
  'studio_booth',
  'supply_closet',
] as const;

const SCENE_OBJECT_IDS = [
  'chair',
  'mug',
  'monitor',
  'laptop',
  'drawer',
  'plant',
  'trash',
] as const;

const THEME_IDS = Object.keys(THEME_ID_MAP) as ThemeId[];
const TWIST_IDS = Object.keys(TWIST_ID_MAP) as TwistId[];
const EVIDENCE_KINDS = Object.keys(EVIDENCE_KIND_MAP) as EvidenceKind[];
const CASE_OUTCOMES = Object.keys(OUTCOME_MAP) as CaseOutcome[];

const RELATIONS = ['self', 'other'] as const;
const BOOLEANS = ['true', 'false'] as const;

/**
 * Returns every i18n key and its placeholder parameter specification that the
 * server generator, serializer, engine, and reveal builder can emit.
 */
export function getCaseI18nKeys(): CaseI18nKeySpec[] {
  const specs: CaseI18nKeySpec[] = [];

  // 1. Themes (caseGenerator.ts `buildThemeRef` + toPublicCase.ts `toPublicTheme`)
  for (const id of THEME_IDS) {
    specs.push(
      {
        key: `case.theme.${id}.title`,
        group: 'theme',
        requiredParams: [],
        optionalParams: ['sub'],
      },
      {
        key: `case.theme.${id}.brief`,
        group: 'theme',
        requiredParams: ['sub'],
      },
      {
        key: `case.theme.${id}.verb`,
        group: 'theme',
        requiredParams: [],
        optionalParams: ['sub'],
      },
      {
        key: `case.theme.${id}.place`,
        group: 'theme',
        requiredParams: [],
        optionalParams: ['sub'],
      },
    );
  }

  // 2. Statements (caseGenerator.ts `buildStatement`)
  for (const trait of TRAITS) {
    for (const rel of RELATIONS) {
      for (const bool of BOOLEANS) {
        specs.push({
          key: `case.stmt.${trait}.${rel}.${bool}`,
          group: 'stmt',
          requiredParams: rel === 'other' ? ['o'] : [],
        });
      }
    }
  }
  for (const rel of RELATIONS) {
    for (const bool of BOOLEANS) {
      specs.push({
        key: `case.stmt.location.${rel}.${bool}`,
        group: 'stmt',
        requiredParams:
          rel === 'other' ? ['o', 'room', 'slot'] : ['room', 'slot'],
      });
    }
  }

  // 3. Evidence (caseGenerator.ts + toPublicCase.ts `toPublicEvidence`)
  for (const kind of EVIDENCE_KINDS) {
    specs.push(
      {
        key: `case.ev.${kind}.name`,
        group: 'ev',
        requiredParams: [],
      },
      {
        key: `case.ev.${kind}.found`,
        group: 'ev',
        requiredParams: kind === 'keycard' ? ['room', 'slot'] : [],
      },
    );
  }

  // 4. Scene object labels (toPublicCase.ts `toPublicSceneObject`)
  for (const objectId of SCENE_OBJECT_IDS) {
    specs.push({
      key: `case.object.${objectId}`,
      group: 'object',
      requiredParams: [],
    });
  }

  // 5. Decoy / empty scene object texts (caseGenerator.ts)
  for (const objectId of SCENE_OBJECT_IDS) {
    specs.push({
      key: `case.decoy.${objectId}`,
      group: 'decoy',
      requiredParams: [],
    });
  }

  // 6. Rooms (toPublicCase.ts `toPublicRooms`)
  for (const roomId of ROOM_IDS) {
    specs.push({
      key: `case.room.${roomId}`,
      group: 'room',
      requiredParams: [],
    });
  }

  // 7. Twists (twists.ts `getTwistById`)
  for (const twistId of TWIST_IDS) {
    const twist = getTwistById(twistId);
    specs.push(
      {
        key: twist.nameKey,
        group: 'twist',
        requiredParams: [],
      },
      {
        key: twist.descKey,
        group: 'twist',
        requiredParams: [],
      },
    );
  }

  // 8. Refute feedback (engine.ts `refute`)
  specs.push(
    {
      key: 'case.refute.correct',
      group: 'refute',
      requiredParams: [],
    },
    {
      key: 'case.refute.wrong',
      group: 'refute',
      requiredParams: [],
    },
  );

  // 9. Reveal explanations (reveal.ts `buildCaseReveal`)
  specs.push(
    {
      key: 'case.reveal.refuted_lie',
      group: 'reveal',
      requiredParams: ['suspect', 'evidence'],
      optionalParams: ['statement'],
    },
    {
      key: 'case.reveal.fake_evidence',
      group: 'reveal',
      requiredParams: ['evidence'],
    },
    {
      key: 'case.reveal.method',
      group: 'reveal',
      requiredParams: ['room', 'slot'],
    },
  );

  // 10. Result outcomes (TASKS.md 0.5 `case.result.<outcome>`)
  for (const outcome of CASE_OUTCOMES) {
    specs.push({
      key: `case.result.${outcome}`,
      group: 'result',
      requiredParams: [],
    });
  }

  // 11. Spoiler-free share comment templates (US-5 / A-18)
  specs.push(
    {
      key: 'case.share.PERFECT',
      group: 'share',
      requiredParams: ['caseNo', 'user', 'score', 'sec', 'streak', 'grid'],
    },
    {
      key: 'case.share.CASE_CLOSED',
      group: 'share',
      requiredParams: ['caseNo', 'user', 'score', 'sec', 'streak', 'grid'],
    },
    {
      key: 'case.share.COLD_CASE',
      group: 'share',
      requiredParams: ['caseNo', 'user', 'sec', 'streak', 'grid'],
    },
  );

  // 12. Daily recap comment (PRD §2.5 US-9)
  specs.push(
    {
      key: 'case.recap.header',
      group: 'recap',
      requiredParams: ['caseNo', 'title'],
    },
    {
      key: 'case.recap.solved_rate',
      group: 'recap',
      requiredParams: ['rate', 'finished'],
    },
    {
      key: 'case.recap.wrong_accuse',
      group: 'recap',
      requiredParams: ['suspect', 'count'],
    },
    {
      key: 'case.recap.no_wrong_accuse',
      group: 'recap',
      requiredParams: [],
    },
    {
      key: 'case.recap.top_detective',
      group: 'recap',
      requiredParams: ['detective', 'score'],
    },
    {
      key: 'case.recap.top_detective_timed',
      group: 'recap',
      requiredParams: ['detective', 'score', 'seconds'],
    },
    {
      key: 'case.recap.no_top_detective',
      group: 'recap',
      requiredParams: [],
    },
  );

  // 13. Onboarding how-to card (UI-only, B-16)
  specs.push(
    {
      key: 'case.howto.title',
      group: 'howto',
      requiredParams: [],
    },
    {
      key: 'case.howto.step1',
      group: 'howto',
      requiredParams: [],
    },
    {
      key: 'case.howto.step2',
      group: 'howto',
      requiredParams: [],
    },
    {
      key: 'case.howto.step3',
      group: 'howto',
      requiredParams: [],
    },
    {
      key: 'case.howto.step4',
      group: 'howto',
      requiredParams: [],
    },
  );

  for (const venue of caseVenues) {
    specs.push({ key: `case.venue.${venue}`, group: isFieldVenue(venue) ? 'theme' : 'venue', requiredParams: [] });
    if (venue === 'radio') continue;
    for (const id of venueObjectIds) {
      specs.push({ key: `case.${venue}.object.${id}`, group: 'object', requiredParams: [] });
      specs.push({ key: `case.${venue}.decoy.${id}`, group: 'decoy', requiredParams: [] });
    }
    for (const kind of venueEvidenceKinds[venue]) {
      specs.push({ key: `case.${venue}.ev.${kind}.name`, group: 'ev', requiredParams: [] });
      specs.push({
        key: `case.${venue}.ev.${kind}.found`, group: 'ev',
        requiredParams: kind === 'keycard' ? ['room', 'slot'] : [],
      });
    }
  }
  for (const venue of fieldVenues) {
    for (const part of ['title', 'brief', 'verb']) {
      specs.push({ key: `case.${venue}.theme.${part}`, group: 'theme', requiredParams: [] });
    }
    for (const slot of fieldRoomSlots) {
      specs.push({ key: `case.room.${venue}_${slot}`, group: 'room', requiredParams: [] });
    }
  }
  for (const trait of fieldTraits) {
    for (const relation of RELATIONS) {
      for (const value of BOOLEANS) {
        specs.push({
          key: `case.field.stmt.${trait}.${relation}.${value}`, group: 'stmt',
          requiredParams: relation === 'other' ? ['o'] : [],
        });
      }
    }
  }
  return specs;
}

/** Convenience lookup map keyed by i18n key string. */
export function getCaseI18nKeyMap(): ReadonlyMap<string, CaseI18nKeySpec> {
  return new Map(getCaseI18nKeys().map((spec) => [spec.key, spec]));
}
