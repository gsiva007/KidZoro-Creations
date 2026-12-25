import type {
  AspectRatio,
  ContentCategory,
  MediaItem,
  PresenterPosition,
  ReviewSettings,
  Scene,
} from './types.ts';

export type VisualCategoryKind =
  | 'anime'
  | 'movies'
  | 'web_series'
  | 'k_drama'
  | 'tv_series'
  | 'custom';

export const HOST_MANUAL_ATTACHMENT_REMINDER =
  'Saved locally in Host Template — NOT automatically attached to Gemini. Manually attach your saved KidZoro Host reference images (text alone cannot guarantee exact facial likeness).';

export function formatPipCorner(position: PresenterPosition = 'top_right'): string {
  if (position === 'top_left') return 'top-left';
  if (position === 'bottom_right') return 'bottom-right';
  if (position === 'bottom_left') return 'bottom-left';
  return 'top-right';
}

/**
 * Short, reusable permanent KidZoro Host PiP instruction.
 * Avoids repeating lengthy facial descriptions inside every scene prompt.
 */
export function buildReusableHostPipInstruction(position: PresenterPosition = 'top_right'): string {
  const corner = formatPipCorner(position);
  return `Reproduce the exact same KidZoro Host shown in the attached reference images. Preserve facial identity, curly hairstyle, beard and proportions. Maintain the consistent black-and-red anime-inspired hoodie or jacket, black T-shirt and black gaming headphones around the neck. Keep the established dark gaming studio with glowing KidZoro Creations neon sign, gaming chair, professional microphone and subtle red/blue lighting. Place the host in a separate rounded ${corner} PiP window occupying approximately 15–20% of the frame. Never substitute another presenter.`;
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
 * Shared category-aware visual intelligence instructions.
 * Guides the model to match the actual narration, characters, actions, and locations
 * without forcing default countries or mixing anime/live-action styles incorrectly.
 */
export function getCategoryVisualGuidance(
  category: ContentCategory,
  media?: Partial<Pick<MediaItem, 'source' | 'genres' | 'overview' | 'title'>>
): string {
  const kind = resolveVisualCategoryKind(category, media);
  switch (kind) {
    case 'anime':
      return 'CATEGORY STYLE (Anime): Use expressive anime-style cinematic visuals, recognizable character designs, dynamic framing, and settings faithful to the specific title and narration. Do NOT use live-action styling and do NOT assume Japan unless the story/narration calls for it.';
    case 'movies':
      return 'CATEGORY STYLE (Movie): Use cinematic live-action-style visuals matching the film genre, characters, locations, lighting, and narration (use stylized animation only if the movie itself is animated). Do NOT force anime visuals and do NOT assume America unless the story calls for it.';
    case 'web_series':
      return 'CATEGORY STYLE (Web Series): Match the series native visual tone (live-action or animated as fitting the title), era, locations, and character appearances directly to the scene narration and storyline.';
    case 'k_drama':
      return 'CATEGORY STYLE (K-Drama): Use authentic Korean drama visual styling, natural live-action cinematography, appropriate Korean or story-specific environments, realistic wardrobe, and emotionally expressive framing matching the narration.';
    case 'tv_series':
      return 'CATEGORY STYLE (TV Series): Match the show\'s broadcast visual style, recurring sets, character looks, and period atmosphere directly to the selected series and narration segment.';
    case 'custom':
      return 'CATEGORY STYLE (Custom): Infer the appropriate visual medium, character designs, setting, era, and atmosphere directly from the user\'s custom title, overview, and scene narration without imposing unrelated presets.';
  }
}

export const COMPACT_NEGATIVE_INSTRUCTIONS =
  'No unwanted subtitles, captions, random on-screen text, logos, watermarks, distorted anatomy, flicker, multi-shot cuts, or unrelated characters. Do not recreate copyrighted footage shot-for-shot or claim official footage.';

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
  /** Optional concise voice/music direction. */
  audioCue?: string;
  /** Whether Host PiP is enabled for this scene (true by default). */
  hostPipEnabled: boolean;
  /** Whether project-level Host Template is enabled (true by default). */
  hostTemplateEnabled: boolean;
  /** PiP corner position (default top_right). */
  pipPosition?: PresenterPosition;
  /** Saved local reference photo count (for honest manual attachment reminder). */
  referencePhotoCount?: number;
}

/**
 * Strips contradictory B-roll/no-presenter statements when Host PiP is enabled.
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
 * Builds the streamlined, non-repetitive Sections A–E scene prompt.
 * Targets ~120–200 words per scene while retaining essential visual & Host PiP instructions.
 */
export function buildConciseScenePrompt(input: ConciseScenePromptInput): string {
  const categoryKind = resolveVisualCategoryKind(input.category, input.media);
  const categoryLabel = getVisualCategoryLabel(categoryKind);
  const corner = formatPipCorner(input.pipPosition || 'top_right');
  const sceneNum = String(input.sceneNumber).padStart(2, '0');
  const showHostPip = input.hostTemplateEnabled && input.hostPipEnabled;
  const cleanedMain = showHostPip
    ? stripContradictoryHostPhrases(input.mainVisual)
    : (input.mainVisual || '').trim();
  const safeNarration = (input.narration || '').trim();

  const sectionA = [
    `Project: ${input.projectTitle} | Category: ${categoryLabel} | Scene ${sceneNum} | ${input.durationSeconds}s (${input.aspectRatio})`,
    safeNarration ? `Narration (${input.language}): "${safeNarration}"` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const sectionBParts: string[] = [];
  if (cleanedMain) {
    sectionBParts.push(cleanedMain);
  } else {
    sectionBParts.push(
      `Original ${categoryLabel.toLowerCase()} cinematic visual directly depicting the narration above. One continuous shot with one clear primary action.`
    );
  }
  if (input.prevContinuity?.trim()) {
    sectionBParts.push(`Continuity: ${input.prevContinuity.trim()}.`);
  }
  sectionBParts.push(
    showHostPip
      ? 'Keep the main visual clean and cinematic (80–85% of the frame); host appears in the separate Section C PiP window.'
      : 'Cinematic B-roll only — no presenter in frame.'
  );

  const sectionC = !input.hostTemplateEnabled
    ? 'Global Host Template is disabled for this project — generate Section B cinematic visual only.'
    : !input.hostPipEnabled
      ? 'Explicitly set to Cinematic B-Roll Only — no presenter PiP window for this scene.'
      : [
          buildReusableHostPipInstruction(input.pipPosition || 'top_right'),
          input.hostActionCue?.trim() ? `Host delivery: ${input.hostActionCue.trim()}.` : '',
          `Manual reference note (${input.referencePhotoCount ?? 0} saved locally): ${HOST_MANUAL_ATTACHMENT_REMINDER}`,
          `Keep ${corner} PiP visible throughout the scene unless a transition requires otherwise.`,
        ]
          .filter(Boolean)
          .join(' ');

  const sectionD = [
    input.audioCue?.trim() || `Clear ${input.language} voice-over narration with subtle mood-matched background music kept low under speech.`,
  ].join(' ');

  return [
    'SECTION A — SCENE INFORMATION',
    sectionA,
    '',
    'SECTION B — MAIN CINEMATIC VISUAL',
    sectionBParts.join(' '),
    '',
    'SECTION C — KIDZORO HOST PiP',
    sectionC,
    '',
    'SECTION D — AUDIO',
    sectionD,
    '',
    'SECTION E — NEGATIVE INSTRUCTIONS',
    COMPACT_NEGATIVE_INSTRUCTIONS,
  ].join('\n');
}
