import type { Scene, ScriptLanguage } from './types.ts';

export const DEFAULT_VIDEO_DURATION_MINUTES = 2;
export const DEFAULT_SCENE_DURATION_SECONDS = 10;
export const DEFAULT_ASPECT_RATIO = '9:16' as const;

export type LocalSceneDraft = Omit<
  Scene,
  'id' | 'projectId' | 'uploadedVideoReference' | 'status' | 'promptMarkedGenerated' | 'updatedAt'
>;

export interface SplitScriptOptions {
  script: string;
  /** Total video duration in minutes (e.g., 1, 2, 2.5, 3). Default: 2. */
  durationMinutes?: number;
  /** Explicit total video duration in seconds. Overrides durationMinutes when provided. */
  totalDurationSeconds?: number;
  /** Duration of each scene in seconds. Default: 10. */
  sceneDurationSeconds?: number;
  /** Used only for speaking-pace warnings; never alters script text. */
  language?: ScriptLanguage;
}

export interface SplitScriptResult {
  scenes: LocalSceneDraft[];
  totalDurationSeconds: number;
  sceneDurationSeconds: number;
  targetSceneCount: number;
  actualSceneCount: number;
  totalWords: number;
  insufficientContent: boolean;
  warnings: string[];
  method: 'deterministic_local';
}

interface TextUnit {
  text: string;
  words: number;
  paragraphIndex: number;
  endsParagraph: boolean;
}

const ABBREVIATIONS = new Set([
  'dr.',
  'mr.',
  'mrs.',
  'ms.',
  'prof.',
  'sr.',
  'jr.',
  'st.',
  'vs.',
  'etc.',
  'e.g.',
  'i.e.',
  'no.',
  'vol.',
  'ch.',
  'ep.',
]);

const WORDS_PER_10S_BY_LANGUAGE: Record<ScriptLanguage, number> = {
  Tamil: 19,
  Tanglish: 22,
  English: 23,
};

export function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).filter(Boolean).length;
}

export function calculateSceneCount(
  totalDurationSeconds: number,
  sceneDurationSeconds = DEFAULT_SCENE_DURATION_SECONDS
): number {
  const safeSceneDuration = Math.max(1, Math.round(sceneDurationSeconds || DEFAULT_SCENE_DURATION_SECONDS));
  const safeTotalSeconds = Math.max(safeSceneDuration, Math.round(totalDurationSeconds || safeSceneDuration));
  return Math.max(1, Math.ceil(safeTotalSeconds / safeSceneDuration));
}

function splitParagraphIntoSentences(paragraph: string): string[] {
  const trimmed = paragraph.trim();
  if (!trimmed) return [];

  // Respect explicit single newlines when a script author separates lines manually
  const lines = trimmed
    .split(/\n+/)
    .map((l) => l.trim())
    .filter(Boolean);

  const sentences: string[] = [];

  for (const line of lines) {
    // Match sentence endings across English, Tamil, Unicode ellipsis, and Devanagari/Indic danda,
    // including optional trailing quotes or closing brackets.
    const parts: string[] = [];
    let start = 0;

    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      const isEndPunct =
        ch === '.' || ch === '!' || ch === '?' || ch === '…' || ch === '।' || ch === '॥';
      if (!isEndPunct) continue;

      // Skip decimal numbers like 2.5 or 9.1
      if (ch === '.' && i > 0 && i + 1 < line.length && /\d/.test(line[i - 1]) && /\d/.test(line[i + 1])) {
        continue;
      }

      // Skip repeated punctuation runs (e.g., "..." or "?!") until the final character
      if (i + 1 < line.length && /[.!?…।॥]/.test(line[i + 1])) {
        continue;
      }

      // Consume optional closing quote/bracket immediately following punctuation
      let endIdx = i;
      while (endIdx + 1 < line.length && /["'”’)\]]/.test(line[endIdx + 1])) {
        endIdx++;
      }

      // Must be end-of-line or followed by whitespace
      if (endIdx + 1 < line.length && !/\s/.test(line[endIdx + 1])) {
        continue;
      }

      // Skip common abbreviations like "Dr." or "vs."
      if (ch === '.') {
        const before = line.slice(start, i + 1);
        const lastToken = (before.split(/\s+/).pop() || '').toLowerCase();
        if (ABBREVIATIONS.has(lastToken)) {
          continue;
        }
        // Skip single-letter initials like "A. R. Rahman"
        if (/^[a-z]\.$/i.test(lastToken)) {
          continue;
        }
      }

      const segment = line.slice(start, endIdx + 1).trim();
      if (segment) parts.push(segment);
      start = endIdx + 1;
      i = endIdx;
    }

    const remainder = line.slice(start).trim();
    if (remainder) parts.push(remainder);
    sentences.push(...parts);
  }

  return sentences;
}

function splitUnitAtClauseOrWords(unit: TextUnit): [TextUnit, TextUnit] | null {
  const words = unit.text.trim().split(/\s+/).filter(Boolean);
  if (words.length < 2) return null;

  const mid = Math.floor(words.length / 2);

  // 1. Prefer splitting right after a clause boundary near the middle (comma, semicolon, colon, em-dash)
  let bestSplitIdx = -1;
  let bestDist = Infinity;
  for (let i = 1; i < words.length; i++) {
    const prev = words[i - 1];
    if (/[,;:—–\-]$/.test(prev)) {
      const dist = Math.abs(i - mid);
      // Only accept clause split if reasonably balanced (at least 25% of words on each side)
      if (i >= Math.max(1, Math.floor(words.length * 0.25)) && words.length - i >= Math.max(1, Math.floor(words.length * 0.25))) {
        if (dist < bestDist) {
          bestDist = dist;
          bestSplitIdx = i;
        }
      }
    }
  }

  // 2. Fallback to midpoint word boundary (never splits inside a word or Tamil grapheme cluster)
  const splitIdx = bestSplitIdx > 0 ? bestSplitIdx : mid;
  const leftText = words.slice(0, splitIdx).join(' ');
  const rightText = words.slice(splitIdx).join(' ');
  if (!leftText || !rightText) return null;

  return [
    {
      text: leftText,
      words: splitIdx,
      paragraphIndex: unit.paragraphIndex,
      endsParagraph: false,
    },
    {
      text: rightText,
      words: words.length - splitIdx,
      paragraphIndex: unit.paragraphIndex,
      endsParagraph: unit.endsParagraph,
    },
  ];
}

function expandUnitsToTarget(units: TextUnit[], targetCount: number): TextUnit[] {
  const working = [...units];
  while (working.length < targetCount) {
    // Pick the longest splittable unit (in word count)
    let longestIdx = -1;
    let longestWords = 1;
    for (let i = 0; i < working.length; i++) {
      if (working[i].words > longestWords) {
        longestWords = working[i].words;
        longestIdx = i;
      }
    }
    if (longestIdx === -1) break;

    const split = splitUnitAtClauseOrWords(working[longestIdx]);
    if (!split) break;
    working.splice(longestIdx, 1, split[0], split[1]);
  }
  return working;
}

function partitionUnitsOptimally(units: TextUnit[], groupCount: number): TextUnit[][] {
  const m = units.length;
  const k = Math.min(groupCount, m);
  if (k <= 0) return [];
  if (k === m) return units.map((u) => [u]);

  const prefixWords: number[] = new Array(m + 1).fill(0);
  for (let i = 0; i < m; i++) {
    prefixWords[i + 1] = prefixWords[i] + units[i].words;
  }

  const totalWords = prefixWords[m];
  const ideal = totalWords / k;

  // dp[g][i] = minimum cost to partition first i units into g contiguous groups
  const dp: number[][] = Array.from({ length: k + 1 }, () => new Array(m + 1).fill(Infinity));
  const choice: number[][] = Array.from({ length: k + 1 }, () => new Array(m + 1).fill(0));
  dp[0][0] = 0;

  for (let g = 1; g <= k; g++) {
    const minI = g;
    const maxI = m - (k - g);
    for (let i = minI; i <= maxI; i++) {
      const minJ = g - 1;
      const maxJ = i - 1;
      for (let j = minJ; j <= maxJ; j++) {
        if (!Number.isFinite(dp[g - 1][j])) continue;
        const segWords = prefixWords[i] - prefixWords[j];
        const diff = segWords - ideal;
        let segCost = diff * diff;
        // Slight preference for ending a scene at a natural paragraph boundary
        if (units[i - 1].endsParagraph && g < k) {
          segCost *= 0.85;
        }
        const totalCost = dp[g - 1][j] + segCost;
        if (totalCost < dp[g][i]) {
          dp[g][i] = totalCost;
          choice[g][i] = j;
        }
      }
    }
  }

  const groups: TextUnit[][] = new Array(k);
  let cursor = m;
  for (let g = k; g >= 1; g--) {
    const start = choice[g][cursor];
    groups[g - 1] = units.slice(start, cursor);
    cursor = start;
  }
  return groups;
}

function joinUnitsPreservingParagraphs(group: TextUnit[]): string {
  let out = '';
  for (let i = 0; i < group.length; i++) {
    const cur = group[i];
    if (i === 0) {
      out = cur.text;
      continue;
    }
    const prev = group[i - 1];
    out += prev.paragraphIndex !== cur.paragraphIndex ? `\n\n${cur.text}` : ` ${cur.text}`;
  }
  return out.trim();
}

export function splitScriptLocally(options: SplitScriptOptions): SplitScriptResult {
  const sceneDurationSeconds = Math.max(
    1,
    Math.round(options.sceneDurationSeconds ?? DEFAULT_SCENE_DURATION_SECONDS)
  );
  const rawTotalSeconds =
    options.totalDurationSeconds !== undefined
      ? options.totalDurationSeconds
      : (options.durationMinutes ?? DEFAULT_VIDEO_DURATION_MINUTES) * 60;
  const totalDurationSeconds = Math.max(sceneDurationSeconds, Math.round(rawTotalSeconds));
  const targetSceneCount = calculateSceneCount(totalDurationSeconds, sceneDurationSeconds);
  const language: ScriptLanguage = options.language || 'Tamil';

  const normalized = (options.script || '').replace(/\r\n/g, '\n').trim();
  const warnings: string[] = [];

  if (!normalized) {
    return {
      scenes: [],
      totalDurationSeconds,
      sceneDurationSeconds,
      targetSceneCount,
      actualSceneCount: 0,
      totalWords: 0,
      insufficientContent: true,
      warnings: ['Approved script is empty. Write or generate a script before creating scenes.'],
      method: 'deterministic_local',
    };
  }

  // Extract paragraphs and ordered sentence units without modifying wording
  const paragraphs = normalized
    .split(/\n\s*\n+/)
    .map((p) => p.trim())
    .filter(Boolean);

  let rawUnits: TextUnit[] = [];
  paragraphs.forEach((paragraph, paragraphIndex) => {
    const sentences = splitParagraphIntoSentences(paragraph);
    sentences.forEach((sentence, sIdx) => {
      const words = countWords(sentence);
      if (words > 0) {
        rawUnits.push({
          text: sentence,
          words,
          paragraphIndex,
          endsParagraph: sIdx === sentences.length - 1,
        });
      }
    });
  });

  const totalWords = rawUnits.reduce((sum, u) => sum + u.words, 0);
  if (rawUnits.length === 0 || totalWords === 0) {
    return {
      scenes: [],
      totalDurationSeconds,
      sceneDurationSeconds,
      targetSceneCount,
      actualSceneCount: 0,
      totalWords: 0,
      insufficientContent: true,
      warnings: ['Approved script has no readable words to split into scenes.'],
      method: 'deterministic_local',
    };
  }

  // If fewer sentence units than target scenes, split longest units at clause/word boundaries
  // only as far as total words allows (never inventing text or creating empty scenes).
  const usableTargetCount = Math.min(targetSceneCount, totalWords);
  if (rawUnits.length < usableTargetCount) {
    rawUnits = expandUnitsToTarget(rawUnits, usableTargetCount);
  }

  const groups = partitionUnitsOptimally(rawUnits, usableTargetCount);

  const scenes: LocalSceneDraft[] = groups
    .map((group) => joinUnitsPreservingParagraphs(group))
    .filter((text) => text.length > 0)
    .map((narration, index) => {
      const sceneNumber = index + 1;
      const startTime = index * sceneDurationSeconds;
      const endTime = startTime + sceneDurationSeconds;
      return {
        sceneNumber,
        startTime,
        endTime,
        duration: sceneDurationSeconds,
        title: `Scene ${String(sceneNumber).padStart(2, '0')}`,
        narration,
        visualDescription: '',
        characterAppearance: '',
        environment: '',
        cameraAngle: '',
        cameraMovement: '',
        lighting: '',
        atmosphere: '',
        actionAndAnimation: '',
        videoPrompt: '',
        transition: '',
        compositionMode: 'presenter_split',
        presenterRequired: true,
        presenterPosition: 'top_right',
      };
    });

  const insufficientContent = scenes.length < targetSceneCount;
  const expectedWordsPer10s = WORDS_PER_10S_BY_LANGUAGE[language] || 20;
  const expectedTotalWords = Math.round(expectedWordsPer10s * (totalDurationSeconds / 10));
  const avgWordsPerScene = scenes.length > 0 ? totalWords / scenes.length : 0;

  if (insufficientContent) {
    warnings.push(
      `Script has insufficient content (${totalWords} words) to fill ${targetSceneCount} × ${sceneDurationSeconds}s scenes. Created ${scenes.length} non-empty scene${scenes.length === 1 ? '' : 's'} without inventing text.`
    );
  } else if (totalWords < Math.round(expectedTotalWords * 0.5)) {
    warnings.push(
      `Script is short for ${totalDurationSeconds}s (${totalWords} words; typical ${language} narration is ~${expectedTotalWords} words). All text was distributed evenly across ${scenes.length} scenes without adding new content.`
    );
  } else if (avgWordsPerScene > expectedWordsPer10s * 1.9) {
    warnings.push(
      `Script is dense for ${totalDurationSeconds}s (${totalWords} words across ${scenes.length} scenes, ~${Math.round(avgWordsPerScene)} words/scene). All wording was preserved and distributed evenly.`
    );
  }

  return {
    scenes,
    totalDurationSeconds,
    sceneDurationSeconds,
    targetSceneCount,
    actualSceneCount: scenes.length,
    totalWords,
    insufficientContent,
    warnings,
    method: 'deterministic_local',
  };
}

/** Checks whether existing scenes contain generated prompts, user uploads, or completed prompt status. */
export function hasExistingSceneWork(scenes: Scene[]): {
  hasScenes: boolean;
  promptCount: number;
  uploadedCount: number;
} {
  let promptCount = 0;
  let uploadedCount = 0;
  for (const s of scenes) {
    if (
      s.videoPrompt?.trim() ||
      s.cinematicPrompt?.trim() ||
      s.presenterPrompt?.trim() ||
      s.promptMarkedGenerated
    ) {
      promptCount += 1;
    }
    if (s.uploadedVideoReference) {
      uploadedCount += 1;
    }
  }
  return {
    hasScenes: scenes.length > 0,
    promptCount,
    uploadedCount,
  };
}
