import type {
  AspectRatio,
  ContentCategory,
  MediaItem,
  PresenterLayoutMode,
  PresenterPosition,
  ReviewSettings,
  Scene,
} from './types.ts';
import {
  extractPronunciationEntries,
  formatPronunciationInstructions,
} from './pronunciation.ts';

export type VisualCategoryKind =
  | 'anime'
  | 'movies'
  | 'web_series'
  | 'k_drama'
  | 'tv_series'
  | 'custom';

export const HOST_MANUAL_ATTACHMENT_REMINDER =
  'Saved locally in Host Template — NOT automatically attached to Gemini. Manually attach your saved KidZoro Host reference images (text alone cannot guarantee exact facial likeness).';

/**
 * NON-NEGOTIABLE: Exact approved KidZoro Host identity/appearance/outfit/studio prompt core.
 * DO NOT rewrite, shorten, simplify, replace, or regenerate this wording.
 * Only screen placement/composition changes when switching between fixed LEFT 30% split-screen
 * and legacy corner PiP.
 */
export const APPROVED_KIDZORO_HOST_PROMPT_CORE =
  'Reproduce the exact same KidZoro Host shown in the attached reference images. Preserve facial identity, curly hairstyle, beard and proportions. Maintain the consistent black-and-red anime-inspired hoodie or jacket, black T-shirt and black gaming headphones around the neck. Keep the established dark gaming studio with glowing KidZoro Creations neon sign, gaming chair, professional microphone and subtle red/blue lighting.';

export function formatPipCorner(position: PresenterPosition = 'top_right'): string {
  if (position === 'top_left') return 'top-left';
  if (position === 'bottom_right') return 'bottom-right';
  if (position === 'bottom_left') return 'bottom-left';
  return 'top-right';
}

/**
 * Fixed 30:70 split-screen placement wrapper that reuses the EXACT approved KidZoro Host prompt core verbatim.
 */
export function buildSplitScreenHostInstruction(): string {
  return `${APPROVED_KIDZORO_HOST_PROMPT_CORE} Place the host in the fixed LEFT-side split-screen panel occupying exactly 30% of the 16:9 frame width at full frame height (never resizing, shifting, or moving to the right side). Keep the RIGHT 70% reserved exclusively for the main cinematic story visual. Never substitute another presenter.`;
}

/**
 * Reusable KidZoro Host instruction.
 * Defaults to fixed LEFT 30% split-screen while preserving legacy corner PiP mode verbatim.
 */
export function buildReusableHostPipInstruction(
  position: PresenterPosition = 'top_right',
  layoutMode: PresenterLayoutMode = 'split_30_70'
): string {
  if (layoutMode === 'split_30_70') {
    return buildSplitScreenHostInstruction();
  }
  const corner = formatPipCorner(position);
  return `${APPROVED_KIDZORO_HOST_PROMPT_CORE} Place the host in a separate rounded ${corner} PiP window occupying approximately 15–20% of the frame. Never substitute another presenter.`;
}

/**
 * Dynamically identifies the visual storytelling category without hardcoding specific titles,
 * characters, countries, or franchises.
 */
export function resolveVisualCategoryKind(
  category: ContentCategory,
  media?: Partial<Pick<MediaItem, 'source' | 'genres' | 'overview' | 'title'>>
): VisualCategoryKind {
  if (media?.source === 'manual') return 'custom';
  if (category === 'anime') return 'anime';
  if (category === 'k_drama') return 'k_drama';
  if (category === 'movies') return 'movies';
  if (category === 'web_series') {
    if (media?.source === 'tvmaze') return 'tv_series';
    return 'web_series';
  }
  return 'custom';
}

export function getVisualCategoryLabel(kind: VisualCategoryKind): string {
  switch (kind) {
    case 'anime':
      return 'Anime';
    case 'movies':
      return 'Movies';
    case 'web_series':
      return 'Web Series';
    case 'k_drama':
      return 'K-Drama';
    case 'tv_series':
      return 'TV Series';
    case 'custom':
      return 'Custom';
  }
}

/**
 * Shared category-aware cinematic visual quality guidance (Anime, Movies, Web Series, K-Drama, TV Series, Custom).
 * Guides character animation, camera direction, environment/world building, lighting/color grading, VFX, and emotion.
 */
export function getCategoryVisualGuidance(
  category: ContentCategory,
  media?: Partial<Pick<MediaItem, 'source' | 'genres' | 'overview' | 'title'>>
): string {
  const kind = resolveVisualCategoryKind(category, media);
  switch (kind) {
    case 'anime':
      return 'CATEGORY STYLE (Anime — 2D/2.5D): Use expressive high-budget anime-style cinematic visuals, stylized character designs, fluid keyframe character animation, dynamic camera angles (low/high angle, tracking, dolly), atmospheric depth, rich lighting/color grading, and subtle VFX faithful to the title and narration. Do NOT force live-action styling and do NOT assume Japan unless the narration calls for it.';
    case 'movies':
      return 'CATEGORY STYLE (Movie — Live-Action Cinematic): Use feature-film live-action cinematography matching the genre, characters, locations, realistic performance motion, practical lighting/color grading, shallow depth of field, and atmospheric VFX (use stylized animation only if the movie itself is animated). Do NOT force anime visuals or default countries.';
    case 'web_series':
      return 'CATEGORY STYLE (Web Series): Match the series native visual medium (live-action or animated), era, recurring environments, grounded character animation/reactions, streaming-grade color grading, and story-driven camera movement directly to the narration.';
    case 'k_drama':
      return 'CATEGORY STYLE (K-Drama): Use authentic Korean drama visual styling, natural live-action cinematography, warm/moody cinematic color grading, nuanced emotional character interactions, realistic wardrobe, and expressive close-up/medium framing matching the narration.';
    case 'tv_series':
      return 'CATEGORY STYLE (TV Series): Match the show\'s broadcast visual tone, iconic recurring sets, recognizable character looks, period atmosphere, and dramatic camera choreography directly to the narration segment.';
    case 'custom':
      return 'CATEGORY STYLE (Custom): Honor the user\'s custom visual style, medium, character designs, setting, era, lighting, and atmosphere directly from the custom title, overview, and narration without imposing unrelated presets.';
  }
}

export const COMPACT_NEGATIVE_INSTRUCTIONS =
  'No static slideshow, no split-screen resizing or shifting, no host on the right side, no cinematic story visuals on the left side, no changes to the approved KidZoro Host identity/outfit/studio, no unwanted subtitles, captions, random on-screen text, logos, watermarks, distorted anatomy, flicker, multi-shot cuts, or unrelated characters. Do not recreate copyrighted footage shot-for-shot or claim official footage.';

/**
 * Narration-first visual intelligence extractor (zero extra AI calls).
 * Extracts a structured storytelling checklist from the scene narration & metadata so prompts
 * SHOW THE EVENT instead of defaulting to static portraits.
 */
export interface NarrationVisualChecklist {
  eventSummary: string;
  tone: string;
  cameraCue: string;
  lightingCue: string;
  vfxCue: string;
  endingStateCue: string;
}

export function extractNarrationVisualHints(
  narration: string,
  sceneTitle = '',
  visualDescription = ''
): NarrationVisualChecklist {
  const combined = `${sceneTitle} ${narration} ${visualDescription}`.trim();
  const lower = combined.toLowerCase();

  let tone = 'engaging cinematic storytelling';
  if (/fight|battle|attack|sword|clash|chase|explod|war|city|destruction/.test(lower)) {
    tone = 'high-stakes kinetic action';
  } else if (/cry|tears|loss|sad|emotion|memory|hug|heart|goodbye|love|pain|bond/.test(lower)) {
    tone = 'intimate emotional resonance';
  } else if (/ghost|horror|dark|shadow|curse|monster|supernatural|creepy|mystery|secret|notebook|sky|fall/.test(lower)) {
    tone = 'suspenseful supernatural mystery';
  } else if (/dream|mind|surreal|fold|gravity|reality|illusion|twist|time/.test(lower)) {
    tone = 'mind-bending surreal wonder';
  }

  let cameraCue = 'smooth slow push-in medium shot with shallow depth of field';
  if (/high-stakes kinetic action/.test(tone)) {
    cameraCue = 'dynamic low-angle tracking shot following the primary movement';
  } else if (/intimate emotional resonance/.test(tone)) {
    cameraCue = 'eye-level intimate close-up gently drifting toward the character reaction';
  } else if (/mind-bending surreal wonder/.test(tone)) {
    cameraCue = 'sweeping wide-angle tilt revealing the warping environment';
  } else if (/suspenseful supernatural mystery/.test(tone)) {
    cameraCue = 'atmospheric slow dolly reveal from shadow toward the focal object or figure';
  }

  let lightingCue = 'balanced cinematic key light with crisp rim separation and natural color grading';
  if (/high-stakes kinetic action/.test(tone)) {
    lightingCue = 'high-contrast dramatic highlights with vivid ember/cool rim accents';
  } else if (/intimate emotional resonance/.test(tone)) {
    lightingCue = 'soft warm-cool interplay with delicate skin/eye catchlights';
  } else if (/suspenseful supernatural mystery/.test(tone)) {
    lightingCue = 'deep moody shadows, volumetric haze, and cold accent highlights';
  } else if (/mind-bending surreal wonder/.test(tone)) {
    lightingCue = 'sculpted geometric light shafts and high-clarity twilight reflections';
  }

  let vfxCue = 'subtle drifting dust motes and natural atmospheric depth';
  if (/fire|flame|blade|water|lightning|slash|energy|spark/.test(lower)) {
    vfxCue = 'layered motion trails, sparks, and atmospheric particle bursts';
  } else if (/rain|storm|wind|cloud|sky|fall|ash/.test(lower)) {
    vfxCue = 'falling rain/ash particles, wind-driven cloth/hair physics, and volumetric clouds';
  } else if (/supernatural|portal|shadow|smoke|glow|red|neon/.test(lower)) {
    vfxCue = 'subtle eerie mist, glowing atmospheric accents, and light distortion';
  } else if (/dream|fold|gravity|city/.test(lower)) {
    vfxCue = 'environmental parallax haze and physically grounded debris/reflection shifts';
  }

  const snippet = (narration || sceneTitle).replace(/\s+/g, ' ').trim().slice(0, 95);
  return {
    eventSummary: snippet ? `Show the live event: "${snippet}${narration.length > 95 ? '...' : ''}"` : 'Show the primary narration event in continuous motion.',
    tone,
    cameraCue,
    lightingCue,
    vfxCue,
    endingStateCue: 'End on a clear, settled visual beat that hands off naturally into the next scene.',
  };
}

/**
 * Builds a compact 1-line continuity summary from the immediately preceding scene
 * so consecutive scenes preserve recognizable characters/style while updating locations when needed.
 */
export function buildPreviousSceneContinuitySummary(
  prevScene?: Partial<
    Pick<
      Scene,
      | 'sceneNumber'
      | 'title'
      | 'characterAppearance'
      | 'environment'
      | 'actionAndAnimation'
      | 'lighting'
    >
  > | null
): string {
  if (!prevScene) return '';
  const parts: string[] = [];
  if (typeof prevScene.sceneNumber === 'number') {
    parts.push(`Prev Scene ${String(prevScene.sceneNumber).padStart(2, '0')}`);
  }
  if (prevScene.title?.trim()) parts.push(`"${prevScene.title.trim().slice(0, 60)}"`);
  if (prevScene.characterAppearance?.trim()) {
    parts.push(`Characters: ${prevScene.characterAppearance.trim().slice(0, 90)}`);
  }
  if (prevScene.environment?.trim()) {
    parts.push(`Location: ${prevScene.environment.trim().slice(0, 70)}`);
  }
  if (prevScene.actionAndAnimation?.trim()) {
    parts.push(`Action: ${prevScene.actionAndAnimation.trim().slice(0, 70)}`);
  }
  if (prevScene.lighting?.trim()) {
    parts.push(`Mood: ${prevScene.lighting.trim().slice(0, 50)}`);
  }
  return parts.join(' | ').slice(0, 420);
}

export function countPromptWords(text: string): number {
  return (text || '').trim().split(/\s+/).filter(Boolean).length;
}

export interface ConciseScenePromptInput {
  projectTitle: string;
  category: ContentCategory;
  media?: Partial<Pick<MediaItem, 'source' | 'genres' | 'overview' | 'title'>>;
  sceneNumber: number;
  sceneTitle?: string;
  durationSeconds: number;
  aspectRatio: AspectRatio;
  language: ReviewSettings['language'];
  narration: string;
  /** Scene-specific visual prompt / description (highest descriptive priority). */
  mainVisual: string;
  /** Optional scene-specific host expression/gesture cue (kept concise). */
  hostActionCue?: string;
  /** Optional continuity hint from previous scene. */
  prevContinuity?: string;
  /** Optional concise voice/music/SFX direction. */
  audioCue?: string;
  /** Whether KidZoro Host is enabled for this scene (true by default). */
  hostPipEnabled: boolean;
  /** Whether project-level Host Template is enabled (true by default). */
  hostTemplateEnabled: boolean;
  /** Layout mode: fixed 30:70 split-screen (default) or legacy corner PiP. */
  layoutMode?: PresenterLayoutMode;
  /** Corner position (used only for legacy pip_corner mode). */
  pipPosition?: PresenterPosition;
  /** Saved local reference photo count (for honest manual attachment reminder). */
  referencePhotoCount?: number;
}

/**
 * Strips contradictory B-roll/no-presenter statements when KidZoro Host is enabled.
 */
export function stripContradictoryHostPhrases(text: string): string {
  return (text || '')
    .replace(/\[SHOT TYPE:\s*CINEMATIC B-ROLL[^\]]*\]/gi, '')
    .replace(/No presenter or host in (?:the )?frame\.?/gi, '')
    .replace(/No presenter PiP required\.?/gi, '')
    .replace(/Pure cinematic B-roll\.?/gi, '')
    .replace(/No presenter required on screen;?/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * Builds the global Sections A–E prompt for KidZoro Creations.
 * Default composition: 16:9 Fixed 30:70 Split-Screen (LEFT 30% exact approved KidZoro Host · RIGHT 70% Cinematic Story Visual).
 */
export function buildConciseScenePrompt(input: ConciseScenePromptInput): string {
  const categoryKind = resolveVisualCategoryKind(input.category, input.media);
  const categoryLabel = getVisualCategoryLabel(categoryKind);
  const layoutMode: PresenterLayoutMode = input.layoutMode || 'split_30_70';
  const corner = formatPipCorner(input.pipPosition || 'top_right');
  const sceneNum = String(input.sceneNumber).padStart(2, '0');
  const showHost = input.hostTemplateEnabled && input.hostPipEnabled;
  const cleanedMain = showHost
    ? stripContradictoryHostPhrases(input.mainVisual)
    : (input.mainVisual || '').trim();
  const safeNarration = (input.narration || '').trim();
  const hints = extractNarrationVisualHints(safeNarration, input.sceneTitle, cleanedMain);
  const pronunciationEntries = extractPronunciationEntries(safeNarration, input.projectTitle);
  const pronunciationLine = formatPronunciationInstructions(pronunciationEntries);

  const layoutLabel = showHost
    ? layoutMode === 'split_30_70'
      ? 'Fixed Split-Screen 30:70 (Host LEFT 30% | Visual RIGHT 70%)'
      : `Legacy Corner PiP (${corner}, 15–20%)`
    : 'Cinematic B-Roll Only';

  const sectionA = [
    `Project: ${input.projectTitle} | Category: ${categoryLabel} | Scene ${sceneNum}${input.sceneTitle ? ` — ${input.sceneTitle}` : ''} | ${input.durationSeconds}s (${input.aspectRatio})`,
    `Composition: ${layoutLabel}`,
    safeNarration ? `Narration (${input.language}): "${safeNarration}"` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const sectionBHeading =
    layoutMode === 'split_30_70' && showHost
      ? 'SECTION B — RIGHT-SIDE MAIN CINEMATIC VISUAL (70%)'
      : 'SECTION B — MAIN CINEMATIC VISUAL';

  const sectionBParts: string[] = [];
  if (cleanedMain) {
    sectionBParts.push(cleanedMain);
  } else {
    sectionBParts.push(
      `Original ${categoryLabel.toLowerCase()} cinematic visual directly depicting the narration event above. ${hints.eventSummary} Camera: ${hints.cameraCue}. Lighting: ${hints.lightingCue}. VFX/Atmosphere: ${hints.vfxCue}.`
    );
  }
  if (!/continu/i.test(cleanedMain) && input.prevContinuity?.trim()) {
    sectionBParts.push(`Continuity: ${input.prevContinuity.trim()}.`);
  }
  if (!/ending|next scene/i.test(cleanedMain)) {
    sectionBParts.push(hints.endingStateCue);
  }
  sectionBParts.push(
    showHost
      ? layoutMode === 'split_30_70'
        ? 'Confine all cinematic story visuals strictly to the RIGHT 70% split-screen panel at full frame height with smooth motion (never a static portrait or slideshow). Keep no host inside this right-side visual.'
        : 'Keep the main visual clean and cinematic (80–85% of the frame); host appears in the separate Section C PiP window.'
      : 'Cinematic B-roll only — no presenter in frame.'
  );

  const sectionCHeading =
    layoutMode === 'split_30_70'
      ? 'SECTION C — LEFT-SIDE KIDZORO HOST (30%)'
      : 'SECTION C — KIDZORO HOST PiP';

  const sectionC = !input.hostTemplateEnabled
    ? 'Global Host Template is disabled for this project — generate Section B cinematic visual only.'
    : !input.hostPipEnabled
      ? 'Explicitly set to Cinematic B-Roll Only — no host panel for this scene.'
      : [
          buildReusableHostPipInstruction(input.pipPosition || 'top_right', layoutMode),
          input.hostActionCue?.trim() ? `Host delivery: ${input.hostActionCue.trim()}.` : '',
          `Manual reference note (${input.referencePhotoCount ?? 0} saved locally): ${HOST_MANUAL_ATTACHMENT_REMINDER}`,
          layoutMode === 'split_30_70'
            ? 'Keep the LEFT 30% host panel locked at exact width and full height for the entire scene (zero resizing or drifting).'
            : `Keep ${corner} PiP visible throughout the scene unless a transition requires otherwise.`,
        ]
          .filter(Boolean)
          .join(' ');

  const sectionD = [
    input.audioCue?.trim() ||
      `Clear ${input.language} voice-over narration kept prominent above low-volume mood-matched background music and subtle scene-fitting ambience/SFX.`,
    pronunciationLine,
  ]
    .filter(Boolean)
    .join(' ');

  return [
    'SECTION A — SCENE INFORMATION',
    sectionA,
    '',
    sectionBHeading,
    sectionBParts.join(' '),
    '',
    sectionCHeading,
    sectionC,
    '',
    'SECTION D — AUDIO & PRONUNCIATION',
    sectionD,
    '',
    'SECTION E — NEGATIVE INSTRUCTIONS',
    COMPACT_NEGATIVE_INSTRUCTIONS,
  ].join('\n');
}
