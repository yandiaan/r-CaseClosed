import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const I18N_FILE_NAMES = ['case.json', 'ui.json'] as const;
export type I18nFileName = (typeof I18N_FILE_NAMES)[number];

const PLACEHOLDER_RE = /\{([a-zA-Z0-9_]+)\}/g;

export interface PlaceholderMismatch {
  key: string;
  enPlaceholders: string[];
  idPlaceholders: string[];
}

export interface PairCheckResult {
  fileName: string;
  ok: boolean;
  skipped: boolean;
  warnings: string[];
  errors: string[];
  missingInId: string[];
  extraInId: string[];
  placeholderMismatches: PlaceholderMismatch[];
  keyCount: number;
}

export interface I18nCheckResult {
  ok: boolean;
  pairs: PairCheckResult[];
}

export interface PairLabels {
  en?: string;
  id?: string;
}

/**
 * Extracts unique `{placeholder}` names from a template string, sorted alphabetically.
 */
export function extractPlaceholders(template: string): string[] {
  const found = new Set<string>();
  for (const match of template.matchAll(PLACEHOLDER_RE)) {
    found.add(match[1]!);
  }
  return [...found].sort();
}

function describeValueType(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}

/**
 * Validates that parsed JSON data is a flat `{ [key: string]: string }` object.
 */
export function validateFlatStringMap(
  data: unknown,
  label: string,
): { ok: true; map: Record<string, string> } | { ok: false; errors: string[] } {
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    return {
      ok: false,
      errors: [
        `${label}: expected a flat JSON object mapping keys to strings, got ${describeValueType(data)}.`,
      ],
    };
  }

  const errors: string[] = [];
  const map: Record<string, string> = {};
  for (const [key, value] of Object.entries(data as Record<string, unknown>)) {
    if (typeof value !== 'string') {
      errors.push(
        `${label}: key "${key}" must map to a string, got ${describeValueType(value)}.`,
      );
    } else {
      map[key] = value;
    }
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return { ok: true, map };
}

/**
 * Pure checker comparing an `en` vs `id` i18n JSON pair.
 *
 * - If BOTH `enData` and `idData` are `undefined`, skips the pair with a warning.
 * - If only ONE side is `undefined`, fails with a clear missing-file error.
 * - Validates both sides are flat string maps.
 * - Compares key sets (missing in `id`, extra in `id`) and placeholder sets per shared key.
 */
export function checkI18nPair(
  fileName: string,
  enData: unknown,
  idData: unknown,
  labels?: PairLabels,
): PairCheckResult {
  const enLabel = labels?.en ?? `en/${fileName}`;
  const idLabel = labels?.id ?? `id/${fileName}`;

  if (enData === undefined && idData === undefined) {
    return {
      fileName,
      ok: true,
      skipped: true,
      warnings: [
        `Skipping ${fileName}: neither ${enLabel} nor ${idLabel} exists yet.`,
      ],
      errors: [],
      missingInId: [],
      extraInId: [],
      placeholderMismatches: [],
      keyCount: 0,
    };
  }

  if (enData === undefined) {
    return {
      fileName,
      ok: false,
      skipped: false,
      warnings: [],
      errors: [`Missing file: ${enLabel} (required because ${idLabel} exists).`],
      missingInId: [],
      extraInId: [],
      placeholderMismatches: [],
      keyCount: 0,
    };
  }

  if (idData === undefined) {
    return {
      fileName,
      ok: false,
      skipped: false,
      warnings: [],
      errors: [`Missing file: ${idLabel} (required because ${enLabel} exists).`],
      missingInId: [],
      extraInId: [],
      placeholderMismatches: [],
      keyCount: 0,
    };
  }

  const enValidated = validateFlatStringMap(enData, enLabel);
  const idValidated = validateFlatStringMap(idData, idLabel);
  const structureErrors = [
    ...(enValidated.ok ? [] : enValidated.errors),
    ...(idValidated.ok ? [] : idValidated.errors),
  ];

  if (!enValidated.ok || !idValidated.ok) {
    return {
      fileName,
      ok: false,
      skipped: false,
      warnings: [],
      errors: structureErrors,
      missingInId: [],
      extraInId: [],
      placeholderMismatches: [],
      keyCount: 0,
    };
  }

  const enMap = enValidated.map;
  const idMap = idValidated.map;
  const enKeys = Object.keys(enMap).sort();
  const idKeys = Object.keys(idMap).sort();
  const enKeySet = new Set(enKeys);
  const idKeySet = new Set(idKeys);

  const missingInId = enKeys.filter((k) => !idKeySet.has(k));
  const extraInId = idKeys.filter((k) => !enKeySet.has(k));
  const placeholderMismatches: PlaceholderMismatch[] = [];
  const errors: string[] = [];

  if (missingInId.length > 0) {
    errors.push(
      `Missing ${missingInId.length} key(s) in ${idLabel}: ${missingInId.join(', ')}`,
    );
  }

  if (extraInId.length > 0) {
    errors.push(
      `Extra ${extraInId.length} key(s) in ${idLabel} (absent from ${enLabel}): ${extraInId.join(', ')}`,
    );
  }

  for (const key of enKeys) {
    if (!idKeySet.has(key)) continue;
    const enPlaceholders = extractPlaceholders(enMap[key]!);
    const idPlaceholders = extractPlaceholders(idMap[key]!);
    const same =
      enPlaceholders.length === idPlaceholders.length &&
      enPlaceholders.every((p, idx) => p === idPlaceholders[idx]);
    if (!same) {
      placeholderMismatches.push({
        key,
        enPlaceholders,
        idPlaceholders,
      });
      const formatPh = (list: string[]): string =>
        list.length > 0 ? list.map((p) => `{${p}}`).join(', ') : '(none)';
      errors.push(
        `Placeholder mismatch for "${key}" in ${fileName}: ${enLabel} has [${formatPh(enPlaceholders)}] vs ${idLabel} has [${formatPh(idPlaceholders)}]`,
      );
    }
  }

  return {
    fileName,
    ok: errors.length === 0,
    skipped: false,
    warnings: [],
    errors,
    missingInId,
    extraInId,
    placeholderMismatches,
    keyCount: enKeys.length,
  };
}

interface JsonLoadResult {
  exists: boolean;
  data?: unknown;
  parseError?: string;
}

function loadJsonFile(filePath: string, label: string): JsonLoadResult {
  if (!existsSync(filePath)) {
    return { exists: false };
  }
  try {
    const raw = readFileSync(filePath, 'utf8');
    return { exists: true, data: JSON.parse(raw) as unknown };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      exists: true,
      parseError: `${label}: failed to parse JSON (${message}).`,
    };
  }
}

/**
 * Checks all configured i18n file pairs under `<i18nRootDir>/{en,id}/<fileName>`.
 */
export function checkI18nDirectory(
  i18nRootDir: string,
  fileNames: readonly string[] = I18N_FILE_NAMES,
): I18nCheckResult {
  const pairs: PairCheckResult[] = [];

  for (const fileName of fileNames) {
    const enLabel = `src/shared/i18n/en/${fileName}`;
    const idLabel = `src/shared/i18n/id/${fileName}`;
    const enLoaded = loadJsonFile(resolve(i18nRootDir, 'en', fileName), enLabel);
    const idLoaded = loadJsonFile(resolve(i18nRootDir, 'id', fileName), idLabel);

    const parseErrors: string[] = [];
    if (enLoaded.parseError) parseErrors.push(enLoaded.parseError);
    if (idLoaded.parseError) parseErrors.push(idLoaded.parseError);

    if (parseErrors.length > 0) {
      if (!enLoaded.exists) {
        parseErrors.push(
          `Missing file: ${enLabel} (required because ${idLabel} exists).`,
        );
      }
      if (!idLoaded.exists) {
        parseErrors.push(
          `Missing file: ${idLabel} (required because ${enLabel} exists).`,
        );
      }
      pairs.push({
        fileName,
        ok: false,
        skipped: false,
        warnings: [],
        errors: parseErrors,
        missingInId: [],
        extraInId: [],
        placeholderMismatches: [],
        keyCount: 0,
      });
      continue;
    }

    pairs.push(
      checkI18nPair(
        fileName,
        enLoaded.exists ? enLoaded.data : undefined,
        idLoaded.exists ? idLoaded.data : undefined,
        { en: enLabel, id: idLabel },
      ),
    );
  }

  return {
    ok: pairs.every((pair) => pair.ok),
    pairs,
  };
}

/**
 * Formats a human-readable CLI report for an `I18nCheckResult`.
 */
export function formatI18nCheckReport(result: I18nCheckResult): string {
  const lines: string[] = [];

  for (const pair of result.pairs) {
    if (pair.skipped) {
      lines.push(`[WARN] ${pair.fileName} (skipped)`);
      for (const warning of pair.warnings) {
        lines.push(`  - ${warning}`);
      }
    } else if (pair.ok) {
      lines.push(`[OK] ${pair.fileName} (${pair.keyCount} keys matched)`);
    } else {
      lines.push(`[FAIL] ${pair.fileName}`);
      for (const error of pair.errors) {
        lines.push(`  - ${error}`);
      }
    }
  }

  lines.push(result.ok ? 'i18n check passed.' : 'i18n check failed.');
  return lines.join('\n');
}

const isMainModule =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isMainModule) {
  const scriptDir = dirname(fileURLToPath(import.meta.url));
  const i18nDir = resolve(scriptDir, '../src/shared/i18n');
  const result = checkI18nDirectory(i18nDir);
  const report = formatI18nCheckReport(result);

  if (result.ok) {
    console.log(report);
  } else {
    console.error(report);
    process.exitCode = 1;
  }
}
