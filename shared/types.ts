export type ContentCategory = 'anime' | 'movies' | 'web_series' | 'k_drama';

export type VideoDuration = 1 | 2 | 2.5 | 3;

export type ScriptLanguage = 'English' | 'Tamil' | 'Tanglish';

export type ScriptStyle =
  | 'Entertaining explanation'
  | 'Honest and balanced review'
  | 'Cinematic narration'
  | 'Emotional storytelling'
  | 'Humorous review'
  | 'Detailed analysis'
  | 'Engaging storytelling'
  | 'Professional review'
  | 'Entertaining and humorous';

export type NarrationStyle =
  | 'Energetic'
  | 'Natural conversational'
  | 'Dramatic'
  | 'Professional'
  | 'Storytelling';

export type AspectRatio = '9:16' | '16:9' | '1:1';

export type GeminiWorkflowId = 'veo_3_1' | 'veo_2' | 'custom_10s';

export interface GeminiWorkflowSpec {
  id: GeminiWorkflowId;
  label: string;
  shortLabel: string;
  supportedDurations: number[];
  defaultDuration: number;
  referenceImageDurationHint?: number;
  supportedAspectRatios: AspectRatio[];
  maxReferenceImages: number;
  fps: number;
  supportsNativeAudioNote: string;
  limitationsNote: string;
}

export const GEMINI_WORKFLOWS: Record<GeminiWorkflowId, GeminiWorkflowSpec> = {
  veo_3_1: {
    id: 'veo_3_1',
    label: 'Gemini / Veo 3.1 (Recommended)',
    shortLabel: 'Veo 3.1',
    supportedDurations: [4, 6, 8],
    defaultDuration: 8,
    referenceImageDurationHint: 8,
    supportedAspectRatios: ['9:16', '16:9'],
    maxReferenceImages: 3,
    fps: 24,
    supportsNativeAudioNote:
      'Audio generation is experimental and cannot guarantee exact Tamil dialogue or accurate lip-sync. Use narration text as a timing/emotion reference only.',
    limitationsNote:
      'Single clip max is 8s (4s, 6s, or 8s). Reference-image workflows require/default to 8s and allow up to 3 reference images (20 MB max each). Native aspect ratios: 9:16 and 16:9.',
  },
  veo_2: {
    id: 'veo_2',
    label: 'Gemini / Veo 2 (Classic)',
    shortLabel: 'Veo 2',
    supportedDurations: [5, 6, 8],
    defaultDuration: 8,
    supportedAspectRatios: ['9:16', '16:9'],
    maxReferenceImages: 3,
    fps: 24,
    supportsNativeAudioNote:
      'Does not generate guaranteed spoken Tamil dialogue or exact lip-sync. Treat Layer B as natural talking-head footage for later composition.',
    limitationsNote:
      'Supports 5s, 6s, or 8s clips at 24 FPS. Native aspect ratios: 9:16 and 16:9. Attach up to 3 reference images.',
  },
  custom_10s: {
    id: 'custom_10s',
    label: 'Other External Video Tool (10s Custom)',
    shortLabel: 'Custom 10s',
    supportedDurations: [10],
    defaultDuration: 10,
    supportedAspectRatios: ['9:16', '16:9', '1:1'],
    maxReferenceImages: 4,
    fps: 24,
    supportsNativeAudioNote:
      'External workflow — verify whether your chosen tool supports spoken Tamil audio or lip-sync.',
    limitationsNote:
      'Note: Official Gemini / Veo 3.1 caps single-pass clips at 8s. Choose 10s only if using a different video generator that explicitly supports 10-second clips.',
  },
};

export function resolveWorkflowSpec(workflowId?: GeminiWorkflowId): GeminiWorkflowSpec {
  return GEMINI_WORKFLOWS[workflowId || 'veo_3_1'] || GEMINI_WORKFLOWS.veo_3_1;
}

export function resolveClipDuration(
  workflowId?: GeminiWorkflowId,
  clipDurationSeconds?: number
): number {
  const spec = resolveWorkflowSpec(workflowId);
  if (
    typeof clipDurationSeconds === 'number' &&
    spec.supportedDurations.includes(clipDurationSeconds)
  ) {
    return clipDurationSeconds;
  }
  return spec.defaultDuration;
}

export type ExportQuality = 'standard' | 'high';

export type SceneStatus = 'Waiting for upload' | 'Uploaded' | 'Ready';

export type CompositionMode =
  | 'presenter_on_camera'
  | 'presenter_split'
  | 'cinematic_cutaway'
  | 'presenter_reaction';

export type PresenterLayoutMode = 'split_30_70' | 'pip_corner';

export type PresenterPosition = 'top_right' | 'top_left' | 'bottom_right' | 'bottom_left';

export interface SplitScreenLayoutConfig {
  aspectRatio: AspectRatio;
  hostPosition: 'left';
  hostWidthPercent: number;
  visualWidthPercent: number;
  compositionLocked: boolean;
  hostEnabled: boolean;
}

export const DEFAULT_SPLIT_SCREEN_CONFIG: SplitScreenLayoutConfig = {
  aspectRatio: '16:9',
  hostPosition: 'left',
  hostWidthPercent: 30,
  visualWidthPercent: 70,
  compositionLocked: true,
  hostEnabled: true,
};

export interface PresenterPipConfig {
  enabled: boolean;
  layoutMode?: PresenterLayoutMode;
  position: PresenterPosition;
  sizePercent: number; // 30% fixed for split_30_70, 15 to 35 for legacy pip_corner
  roundedCorners: boolean;
  borderEnabled: boolean;
  marginPx: number;
}

export const DEFAULT_PRESENTER_PIP_CONFIG: PresenterPipConfig = {
  enabled: true,
  layoutMode: 'split_30_70',
  position: 'top_left',
  sizePercent: 30,
  roundedCorners: false,
  borderEnabled: true,
  marginPx: 0,
};

export const PRESENTER_POSITION_LABELS: Record<PresenterPosition, string> = {
  top_right: 'Top-Right Corner',
  top_left: 'Top-Left Corner',
  bottom_right: 'Bottom-Right Corner',
  bottom_left: 'Bottom-Left Corner',
};

export function getCompositionDimensions(
  aspectRatio: AspectRatio,
  quality: ExportQuality
): { width: number; height: number; leftHostWidth: number; rightVisualWidth: number } {
  let width = 1920;
  let height = 1080;
  if (aspectRatio === '9:16') {
    width = quality === 'high' ? 1080 : 720;
    height = quality === 'high' ? 1920 : 1280;
  } else if (aspectRatio === '1:1') {
    width = quality === 'high' ? 1080 : 720;
    height = quality === 'high' ? 1080 : 720;
  } else {
    width = quality === 'high' ? 1920 : 1280;
    height = quality === 'high' ? 1080 : 720;
  }
  const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);
  const leftHostWidth = even(width * 0.3);
  const rightVisualWidth = width - leftHostWidth;
  return { width, height, leftHostWidth, rightVisualWidth };
}

export type ProjectStatus =
  | 'Draft'
  | 'Script Generated'
  | 'Script Approved'
  | 'Scene Prompts Ready'
  | 'Video Production'
  | 'Editing'
  | 'Completed';

export type AIProviderId = 'gemini' | 'openai' | 'claude';

export type AITaskType =
  | 'script_generation'
  | 'script_modification'
  | 'script_improvement'
  | 'scene_breakdown'
  | 'video_prompt_generation';

export type MediaSourceId =
  | 'jikan'
  | 'anilist'
  | 'itunes'
  | 'tvmaze'
  | 'imdb_suggest'
  | 'gemini_search'
  | 'manual';

export interface ProviderModelOption {
  id: string;
  label: string;
}

export interface ProviderConfig {
  id: AIProviderId;
  name: string;
  enabled: boolean;
  model: string;
  priority: number;
  envVarName: string;
}

export interface ProviderHealthStatus {
  id: AIProviderId;
  name: string;
  configured: boolean;
  enabled: boolean;
  model: string;
  priority: number;
  envVarName: string;
  health: 'healthy' | 'cooldown' | 'degraded' | 'unconfigured' | 'disabled';
  cooldownUntil: string | null;
  consecutiveFailures: number;
  lastError: string | null;
  lastErrorClass: string | null;
  lastSuccessAt: string | null;
  requests: number;
  successes: number;
  failures: number;
  fallbacksUsed: number;
  availableModels: ProviderModelOption[];
}

export interface AIProvidersSettings {
  primaryProvider: AIProviderId;
  priority: AIProviderId[];
  autoFallback: boolean;
  providers: Record<AIProviderId, { enabled: boolean; model: string }>;
  taskProviders: Record<AITaskType, AIProviderId | 'auto'>;
}

export interface AIUsageSummary {
  totalRequests: number;
  totalSuccesses: number;
  totalFailures: number;
  totalFallbacks: number;
  lastProviderUsed: AIProviderId | null;
  lastModelUsed: string | null;
  lastSuccessfulAt: string | null;
}

export interface AIResultMeta {
  provider: AIProviderId;
  model: string;
  fallbackUsed: boolean;
  attempts: Array<{ provider: AIProviderId; model: string; status: 'ok' | 'failed'; error?: string }>;
}

export interface SourceCitation {
  url: string;
  title?: string;
}

export interface MediaItem {
  id: string;
  externalId: string;
  canonicalKey?: string;
  malId?: number;
  category: ContentCategory;
  source: MediaSourceId;
  title: string;
  originalTitle?: string;
  releaseYear: string;
  rating: number | null;
  overview: string;
  popularity: number | null;
  popularityLabel?: string;
  posterUrl: string | null;
  backdropUrl: string | null;
  genres: string[];
  episodesOrRuntime?: string;
  status?: string;
  sourceUrl?: string;
  verified?: boolean;
}

export interface DiscoveryAttempt {
  source: string;
  ok: boolean;
  error?: string;
}

export interface TrendingResponse {
  category: ContentCategory;
  source: Exclude<MediaSourceId, 'manual'>;
  query: string;
  lastUpdated: string;
  cached: boolean;
  staleCacheUsed?: boolean;
  fallbackUsed?: boolean;
  notice?: string;
  rankingNote?: string;
  excludedCount?: number;
  totalEligible?: number;
  items: MediaItem[];
  citations?: SourceCitation[];
  attempts?: DiscoveryAttempt[];
  providerMeta?: AIResultMeta;
}

export interface CompletedTitle {
  id: string;
  ownerId: string;
  externalId: string;
  canonicalKey: string;
  source: MediaSourceId;
  category: ContentCategory;
  title: string;
  normalizedTitle: string;
  posterUrl: string | null;
  releaseYear: string;
  projectId: string;
  status: 'completed';
  completedAt: string;
}

export interface PresenterIdentityProfile {
  name: string;
  locked: boolean;
  appearance: string;
  signatureOutfit: string;
  studioEnvironment: string;
  voiceProfile: string;
  consistencyInstructions: string;
  referencePhotoCount: number;
  primaryPhotoKey?: string | null;
}

export const KIDZORO_PRESENTER_IDENTITY: Omit<PresenterIdentityProfile, 'referencePhotoCount' | 'primaryPhotoKey'> = {
  name: 'KidZoro Host',
  locked: true,
  appearance:
    'Young South Indian male, approximately 25–28 years old, thick voluminous naturally curly black hair, thick eyebrows, deep brown eyes, warm medium-brown Indian skin tone, defined nose and jawline, short neatly maintained black beard and moustache, naturally proportioned face.',
  signatureOutfit:
    'Black oversized hoodie or black casual jacket with subtle red anime-inspired graphics over a black or white T-shirt, black over-ear gaming headphones resting around his neck, optional black wristwatch.',
  studioEnvironment:
    'Premium dark gaming and entertainment creator studio with black and navy interior, glowing KidZoro Creations neon sign behind him, subtle red and blue accent lighting, ergonomic gaming chair, professional studio microphone on a boom arm, monitor and laptop softly glowing, anime collectibles and movie memorabilia on shelves.',
  voiceProfile:
    'Mature, charming, medium-deep native Tamil male voice; warm, respectful conversational Tamil YouTube reviewer delivery (not stiff literary Tamil and avoiding excessive slang); natural pauses and emotional emphasis; zero robotic tone. Keep recognizable English titles, character names, and technical terms crisp and natural. Background music stays soft underneath so every Tamil word is clear.',
  consistencyInstructions:
    'Maintain the exact same young South Indian male host identity (approx. 25–28 years old), facial structure, thick voluminous curly black hair, thick eyebrows, deep brown eyes, warm medium-brown Indian skin tone, defined jawline, short neatly maintained black beard and moustache, black oversized anime hoodie with red graphics, black over-ear gaming headphones around neck, optional black smartwatch, and dark navy KidZoro Creations neon studio across every scene. Never swap person, age, hairstyle, beard, or lighting direction. Always attach the approved reference photos and Character Turnaround / Brand Board when generating presenter clips in Gemini.',
};

export interface PresenterProfileConfig {
  name: string;
  characterDescription?: string;
  appearance: string;
  signatureOutfit: string;
  personalityStyle?: string;
  studioEnvironment: string;
  cameraFraming?: string;
  voiceProfile: string;
  consistencyInstructions: string;
  additionalInstructions?: string;
}

export const DEFAULT_PRESENTER_PROFILE: PresenterProfileConfig = {
  name: KIDZORO_PRESENTER_IDENTITY.name,
  characterDescription:
    'Reusable KidZoro Creations entertainment reviewer host who presents anime, movie, web series, and K-Drama breakdowns with warmth, clarity, and expressive storytelling.',
  appearance: KIDZORO_PRESENTER_IDENTITY.appearance,
  signatureOutfit: KIDZORO_PRESENTER_IDENTITY.signatureOutfit,
  personalityStyle:
    'Warm, energetic, respectful, and observant creator personality; balanced reactions combining genuine fan enthusiasm with thoughtful critique.',
  studioEnvironment: KIDZORO_PRESENTER_IDENTITY.studioEnvironment,
  cameraFraming:
    'Chest-up medium close-up at eye level, centered slightly away from frame edges for clean vertical 9:16 framing or picture-in-picture overlay.',
  voiceProfile: KIDZORO_PRESENTER_IDENTITY.voiceProfile,
  consistencyInstructions: KIDZORO_PRESENTER_IDENTITY.consistencyInstructions,
  additionalInstructions: '',
};

export const MAX_PRESENTER_PHOTOS = 4;

export interface DefaultPresenterPhotoAsset {
  key: string;
  url: string;
  fileName: string;
  label: string;
}

export const CHARACTER_TURNAROUND_BOARD: DefaultPresenterPhotoAsset = {
  key: 'kidzoro_turnaround_board',
  url: '/assets/aistudio/KidZoro_Host_Character_Template_Sheet_c6970eeb.png',
  fileName: 'KidZoro_Host_Character_Turnaround_Board.png',
  label: 'Character Turnaround & Brand Board',
};

export const DEFAULT_PRESENTER_PHOTOS: DefaultPresenterPhotoAsset[] = [
  {
    key: 'default_presenter_v2_1',
    url: '/assets/aistudio/KidZoro_Creator_3_f510d3ea.png',
    fileName: 'KidZoro_Host_Studio_Neon_Ref1.png',
    label: 'Ref #1 · Host in Neon Studio',
  },
  {
    key: 'default_presenter_v2_2',
    url: '/assets/aistudio/ChatGPT_Image_Dec_21__2026__04_20_56_PM_9f56622a.png',
    fileName: 'KidZoro_Host_Portrait_Ref2.png',
    label: 'Ref #2 · Close-Up Portrait & Hoodie',
  },
  {
    key: 'default_presenter_v2_3',
    url: '/assets/aistudio/KidZoro_Host_Character_Template_Sheet_c6970eeb.png',
    fileName: 'KidZoro_Host_Character_Turnaround_Board.png',
    label: 'Ref #3 · Turnaround & Brand Board',
  },
  {
    key: 'default_presenter_v2_4',
    url: '/assets/aistudio/ChatGPT_Image_Dec_19__2026__08_19_32_PM_6e9a9581.webp',
    fileName: 'KidZoro_Host_Jacket_Studio_Ref4.webp',
    label: 'Ref #4 · Jacket & Red Moon Tee',
  },
];

export const COMPOSITION_LABELS: Record<CompositionMode, string> = {
  presenter_on_camera: 'Presenter Speaking (Full)',
  presenter_split: 'Split-Screen 30:70 (Host Left)',
  cinematic_cutaway: 'Cinematic B-Roll Only',
  presenter_reaction: 'Host Reaction (Split-Screen Left)',
};

/**
 * Resolves a scene's effective host-presence mode.
 * Default is ALWAYS fixed 30:70 split-screen with Host LEFT enabled ('presenter_split', presenterRequired: true)
 * unless the user explicitly selected 'cinematic_cutaway' or set presenterRequired: false.
 */
export function resolveSceneHostPresence(
  scene?: Pick<Scene, 'compositionMode' | 'presenterRequired'> | null
): { compositionMode: CompositionMode; presenterRequired: boolean; isBrollOnly: boolean } {
  if (!scene) {
    return { compositionMode: 'presenter_split', presenterRequired: true, isBrollOnly: false };
  }
  if (scene.compositionMode === 'cinematic_cutaway' || scene.presenterRequired === false) {
    return { compositionMode: 'cinematic_cutaway', presenterRequired: false, isBrollOnly: true };
  }
  const mode: CompositionMode = scene.compositionMode || 'presenter_split';
  return { compositionMode: mode, presenterRequired: true, isBrollOnly: false };
}

export function getRecommendedComposition(_sceneNumber: number, _totalScenes: number): CompositionMode {
  // Global default across all projects & categories:
  // Fixed 16:9 30:70 split-screen (LEFT 30% KidZoro Host · RIGHT 70% Cinematic Story Visual).
  void _sceneNumber;
  void _totalScenes;
  return 'presenter_split';
}

export interface UploadedAudioRef {
  audioId: string;
  fileName: string;
  fileSize: number;
  mimeType: string;
  duration: number;
  uploadedAt: string;
}

export interface ProjectAudioConfig {
  narrationRef: UploadedAudioRef | null;
  narrationVolume: number; // 0 to 1.5
  musicRef: UploadedAudioRef | null;
  musicVolume: number; // 0 to 1.0
  fadeInSec: number;
  fadeOutSec: number;
  muteClipAudio: boolean;
}

export const DEFAULT_AUDIO_CONFIG: ProjectAudioConfig = {
  narrationRef: null,
  narrationVolume: 1.0,
  musicRef: null,
  musicVolume: 0.14,
  fadeInSec: 1.0,
  fadeOutSec: 1.5,
  muteClipAudio: false,
};

export interface ReviewSettings {
  duration: VideoDuration;
  language: ScriptLanguage;
  scriptStyle: ScriptStyle;
  narrationStyle: NarrationStyle;
  aspectRatio: AspectRatio;
  geminiWorkflow?: GeminiWorkflowId;
  clipDurationSeconds?: number;
  includeHostTemplate?: boolean;
  spoilerFree: boolean;
  includePersonalOpinion: boolean;
  focusStoryAndCharacters: boolean;
  focusAnimationAndVisuals: boolean;
  focusActingAndPerformances: boolean;
  focusStrengthsAndWeaknesses: boolean;
  customInstructions: string;
}

export interface ScriptRevision {
  version: number;
  content: string;
  label: string;
  instruction?: string;
  provider?: AIProviderId;
  model?: string;
  createdAt: string;
}

export interface UploadedVideoRef {
  videoId: string;
  fileName: string;
  fileSize: number;
  mimeType: string;
  duration: number;
  width: number;
  height: number;
  fileHash: string;
  storageProvider: 'indexeddb' | 'firebase_storage';
  localStorageReference: string;
  uploadedAt: string;
  trimMode?: 'original' | 'trim_10s';
  muted?: boolean;
  track?: 'presenter' | 'cinematic';
}

export interface Scene {
  id: string;
  projectId: string;
  sceneNumber: number;
  startTime: number;
  endTime: number;
  duration: number;
  title: string;
  narration: string;
  visualDescription: string;
  characterAppearance: string;
  environment: string;
  cameraAngle: string;
  cameraMovement: string;
  lighting: string;
  atmosphere: string;
  actionAndAnimation: string;
  videoPrompt: string;
  cinematicPrompt?: string;
  presenterPrompt?: string;
  transition: string;
  compositionMode?: CompositionMode;
  presenterRequired?: boolean;
  presenterExpression?: string;
  expressionStart?: string;
  expressionMid?: string;
  expressionEnd?: string;
  eyeAndHeadMovement?: string;
  speakingIntensity?: string;
  sceneObjective?: string;
  presenterGesture?: string;
  presenterPosition?: PresenterPosition;
  musicDirection?: string;
  audioDirection?: string;
  scriptVersion?: number;
  promptMarkedGenerated: boolean;
  uploadedVideoReference: UploadedVideoRef | null;
  presenterClipReference?: UploadedVideoRef | null;
  sceneAudioReference?: UploadedAudioRef | null;
  status: SceneStatus;
  updatedAt?: string;
}

export interface ExportRecord {
  id: string;
  projectId: string;
  format: 'mp4';
  aspectRatio: AspectRatio;
  resolution: string;
  quality: ExportQuality;
  duration: number;
  frameRate: 24 | 30 | 60;
  fileSize: number;
  sceneCount: number;
  storageProvider: 'indexeddb' | 'firebase_storage';
  fileReference: string;
  status: 'completed' | 'failed';
  createdAt: string;
}

export interface Project {
  id: string;
  ownerId: string;
  projectName: string;
  category: ContentCategory;
  contentTitle: string;
  contentMetadata: MediaItem;
  reviewSettings: ReviewSettings;
  generatedScript: string;
  editedScript: string;
  scriptApproved: boolean;
  approvedScript: string;
  approvedVersion: number;
  currentVersion: number;
  scenesScriptVersion: number;
  scenesOutdated: boolean;
  scriptRevisions: ScriptRevision[];
  lastProviderUsed?: AIProviderId | null;
  lastModelUsed?: string | null;
  timelineOrder: string[];
  exportFrameRate: 24 | 30 | 60;
  exportQuality: ExportQuality;
  sceneCount: number;
  uploadedCount: number;
  readyCount: number;
  completedExportCount: number;
  promptsDownloadedAt?: string | null;
  status: ProjectStatus;
  createdAt: string;
  updatedAt: string;
}

export interface UserPreferences {
  defaultLanguage: ScriptLanguage;
  defaultAspectRatio: AspectRatio;
  defaultDuration: VideoDuration;
  defaultScriptStyle: ScriptStyle;
  defaultPresenterPosition?: PresenterPosition;
  defaultPresenterSize?: number;
  defaultVoiceStyle?: string;
  defaultMusicVolume?: number;
  defaultVisualStyle?: string;
  updatedAt?: string;
}

export interface SystemStatus {
  geminiConfigured: boolean;
  openaiConfigured: boolean;
  claudeConfigured: boolean;
  jikanAvailable: boolean;
  anilistAvailable: boolean;
  itunesAvailable: boolean;
  tvmazeAvailable: boolean;
  ffmpegAvailable: boolean;
  firebaseConfigured: boolean;
}

export const CATEGORY_META: Record<
  ContentCategory,
  { label: string; shortLabel: string; sourceName: string; description: string }
> = {
  anime: {
    label: 'Anime',
    shortLabel: 'Anime',
    sourceName: 'Jikan (MAL) · AniList Fallback',
    description: 'Popular anime series from MyAnimeList and AniList public APIs (no API key required).',
  },
  movies: {
    label: 'Movies',
    shortLabel: 'Movies',
    sourceName: 'Apple iTunes Top Movies · IMDb Suggest',
    description: 'Current top movies from the public iTunes chart feed with IMDb public search fallback.',
  },
  web_series: {
    label: 'Web Series',
    shortLabel: 'Series',
    sourceName: 'TVmaze Public API',
    description: 'Popular television and streaming series ranked by TVmaze community weight and ratings.',
  },
  k_drama: {
    label: 'K-Drama',
    shortLabel: 'K-Drama',
    sourceName: 'TVmaze Korean TV',
    description: 'Korean television dramas sourced from TVmaze filtered by Korean language and origin.',
  },
};

export const SOURCE_LABELS: Record<MediaSourceId, string> = {
  jikan: 'Jikan (MyAnimeList)',
  anilist: 'AniList GraphQL',
  itunes: 'iTunes Top Movies (Public)',
  tvmaze: 'TVmaze Public API',
  imdb_suggest: 'IMDb Public Suggest',
  gemini_search: 'Gemini Web Search',
  manual: 'Manual Entry',
};

export const DEFAULT_REVIEW_SETTINGS: ReviewSettings = {
  duration: 2,
  language: 'Tanglish',
  scriptStyle: 'Entertaining explanation',
  narrationStyle: 'Natural conversational',
  aspectRatio: '16:9',
  geminiWorkflow: 'custom_10s',
  clipDurationSeconds: 10,
  includeHostTemplate: true,
  spoilerFree: true,
  includePersonalOpinion: true,
  focusStoryAndCharacters: true,
  focusAnimationAndVisuals: true,
  focusActingAndPerformances: false,
  focusStrengthsAndWeaknesses: true,
  customInstructions: '',
};

export const DEFAULT_AI_SETTINGS: AIProvidersSettings = {
  primaryProvider: 'gemini',
  priority: ['gemini', 'openai', 'claude'],
  autoFallback: true,
  providers: {
    gemini: { enabled: true, model: 'gemini-3.5-flash-lite' },
    openai: { enabled: true, model: 'gpt-4o-mini' },
    claude: { enabled: true, model: 'claude-3-5-sonnet-latest' },
  },
  taskProviders: {
    script_generation: 'auto',
    script_modification: 'auto',
    script_improvement: 'auto',
    scene_breakdown: 'auto',
    video_prompt_generation: 'auto',
  },
};

export function normalizeTitle(title: string): string {
  return title
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function getCanonicalKey(
  media: Pick<MediaItem, 'source' | 'externalId' | 'malId' | 'category' | 'title' | 'canonicalKey' | 'releaseYear'>
): string {
  if (media.canonicalKey && media.canonicalKey.trim()) return media.canonicalKey.trim().toLowerCase();
  if (typeof media.malId === 'number' && media.malId > 0) return `mal:${media.malId}`;
  if (media.source === 'jikan' && /^\d+$/.test(media.externalId)) return `mal:${media.externalId}`;
  if (media.source === 'anilist' && media.externalId) return `anilist:${media.externalId}`;
  if (media.source === 'itunes' && media.externalId) return `itunes:${media.externalId}`;
  if (media.source === 'tvmaze' && media.externalId) return `tvmaze:${media.externalId}`;
  if (media.source === 'imdb_suggest' && media.externalId) return `imdb:${media.externalId}`;
  const yearPart = media.releaseYear && /^\d{4}$/.test(media.releaseYear) ? `_${media.releaseYear}` : '';
  return `title:${normalizeTitle(media.title).replace(/\s+/g, '_')}${yearPart}`;
}

export function makeCompletedTitleDocId(canonicalKey: string): string {
  return (
    canonicalKey
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 120) || `title_${Date.now()}`
  );
}

export function getExpectedSceneCount(
  duration: VideoDuration,
  clipDurationSeconds = 10
): number {
  const safeClip = Math.max(1, Math.min(60, Math.round(clipDurationSeconds || 10)));
  const totalSeconds = Math.max(safeClip, Math.round(duration * 60));
  return Math.max(1, Math.ceil(totalSeconds / safeClip));
}

export interface PromptValidationReport {
  valid: boolean;
  wordCount: number;
  warnings: string[];
}

export interface HostPipValidationOptions {
  hostPipEnabled: boolean;
  hostTemplateEnabled?: boolean;
  position?: PresenterPosition;
  layoutMode?: PresenterLayoutMode;
}

const HOST_PROHIBITION_PATTERNS: Array<{ re: RegExp; label: string }> = [
  { re: /\bno\s+presenter\s+or\s+host\s+in\s+(?:the\s+)?frame\b/i, label: '"No presenter or host in frame"' },
  { re: /\bno\s+presenter\s+pip\s+required\b/i, label: '"No presenter PiP required"' },
  { re: /\bpure\s+cinematic\s+b-?roll\b/i, label: '"Pure cinematic B-roll"' },
  { re: /\bno\s+presenter\s+or\s+host\s+in\s+any\s+part\b/i, label: '"No presenter or host in any part"' },
  { re: /\bno\s+host\s+clip\s+is\s+required\b/i, label: '"No host clip is required"' },
  { re: /\bwithout\s+a\s+presenter\b/i, label: '"without a presenter"' },
];

/**
 * Validates that a Host-enabled prompt explicitly requires the KidZoro Host in either
 * the fixed LEFT 30% split-screen panel (default) or a legacy corner PiP window,
 * and contains no contradictory instructions forbidding the host.
 */
export function validateHostPipPrompt(
  promptText: string,
  options: HostPipValidationOptions
): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  if (!options.hostPipEnabled || options.hostTemplateEnabled === false) {
    return { valid: true, errors };
  }
  const text = (promptText || '').trim();
  if (!text) {
    return { valid: false, errors: ['Prompt is empty — KidZoro Host instructions are missing.'] };
  }

  for (const { re, label } of HOST_PROHIBITION_PATTERNS) {
    if (re.test(text)) {
      errors.push(`Contradictory instruction found while KidZoro Host is enabled: ${label}.`);
    }
  }

  const lower = text.toLowerCase();
  const isSplitScreen =
    options.layoutMode !== 'pip_corner' &&
    (lower.includes('split-screen') || lower.includes('30%') || options.layoutMode === 'split_30_70');

  const hasHostRequirement =
    (lower.includes('section c') || lower.includes('kidzoro host') || lower.includes('host pip')) &&
    (lower.includes('must be visibly present') ||
      lower.includes('visibly present') ||
      lower.includes('reproduce the exact same kidzoro host') ||
      lower.includes('required') ||
      lower.includes('split-screen') ||
      lower.includes('pip window'));
  if (!hasHostRequirement) {
    errors.push('Section C must explicitly require the KidZoro Host in the fixed LEFT 30% split-screen panel (or legacy PiP window).');
  }

  if (isSplitScreen) {
    const hasLeftPlacement = /\bleft[- ]side\b|\bleft\s+30%|\bhost\s*\(30%\)|\bpanel.*left/i.test(text);
    if (!hasLeftPlacement) {
      errors.push('Fixed split-screen must place the KidZoro Host on the LEFT side (30% width).');
    }
    const hasWidth = /30\s*%/i.test(text);
    if (!hasWidth) {
      errors.push('Fixed split-screen must specify exact 30% host width (and 70% cinematic visual width).');
    }
  } else {
    const pos = options.position || 'top_right';
    const expectedCorner = pos.replace('_', '-');
    const hasCorner = lower.includes(expectedCorner) || lower.includes(expectedCorner.replace('-', ' ')) || lower.includes('top-right') || lower.includes('top right');
    if (!hasCorner) {
      errors.push(`Host PiP position (${expectedCorner} corner) must be explicitly specified.`);
    }
    const hasSize = /15[–\-]20\s*%|approximately\s+\d+\s*%/i.test(text);
    if (!hasSize) {
      errors.push('Host PiP approximate size (15–20% of the screen) must be specified.');
    }
  }

  return { valid: errors.length === 0, errors };
}

export function validateGeminiPrompt(
  promptText: string,
  layer: 'main' | 'host' | 'combined',
  settings: Pick<ReviewSettings, 'aspectRatio' | 'geminiWorkflow' | 'clipDurationSeconds' | 'includeHostTemplate'>,
  referencePhotoCount = 0,
  hostOptions?: HostPipValidationOptions
): PromptValidationReport {
  const text = (promptText || '').trim();
  const warnings: string[] = [];
  const spec = resolveWorkflowSpec(settings.geminiWorkflow);
  const clipSec = resolveClipDuration(settings.geminiWorkflow, settings.clipDurationSeconds);

  if (!text) {
    return { valid: false, wordCount: 0, warnings: ['Prompt is empty.'] };
  }

  // Strip Tamil narration reference line from word-count/English heuristic checks
  const bodyWithoutQuotes = text.replace(/Spoken line for natural lip-sync[^"\n]*["“][^"”]*["”]/gi, '').trim();
  const wordCount = bodyWithoutQuotes.split(/\s+/).filter(Boolean).length;
  const maxWords = layer === 'main' ? 145 : layer === 'host' ? 240 : 420;
  if (layer !== 'combined' && wordCount > maxWords) {
    warnings.push(
      `Prompt is long (${wordCount} words). Simplify to under ${maxWords} words for cleaner ${spec.shortLabel} output.`
    );
  }

  const lower = bodyWithoutQuotes.toLowerCase();
  if (
    /\b(cut to|cuts to|shot 2|second shot|scene change|montage of|multiple shots|rapid cuts|split-screen sequence)\b/.test(
      lower
    )
  ) {
    warnings.push('Avoid multi-shot storyboards in one clip — focus on one continuous shot and one primary action.');
  }

  const andThenCount = (lower.match(/\band then\b|\bthen suddenly\b/g) || []).length;
  if (andThenCount >= 2) {
    warnings.push('Too many sequential actions in one clip. Keep one clear primary action.');
  }

  if (/\b(360[- ]degree spin|drone flip|impossible camera|whip[- ]pan zoom)\b/.test(lower)) {
    warnings.push('Camera movement may be too complex for a single short clip. Simplify to one smooth move.');
  }

  // Readable on-screen text check (ignore negative clauses like "no readable text", "no subtitles")
  const positiveTextCheck = lower
    .replace(/\b(no|without|avoid)\s+(subtitles|captions|readable text|on-screen text|random text|text|logos|watermarks)\b/g, '');
  if (/\b(subtitles|caption text|title card|readable text|glowing words reading|text overlay saying)\b/.test(positiveTextCheck)) {
    warnings.push('Avoid requesting readable text inside generated visuals — add text/captions in editing later.');
  }

  const positiveLipSyncCheck = lower.replace(
    /\b(cannot|can't|does not|doesn't|do not|don't|never|no|not|without)\s+(guarantee|promise|expect|ensure|claim)\s+[^.\n]{0,60}/gi,
    ''
  );
  if (/\b(exact|perfect|guaranteed|accurate)\s+(?:tamil\s+|english\s+|tanglish\s+)?lip[- ]?sync\b|\bexact\s+tamil\s+dialogue\b|\bword[- ]for[- ]word\s+lip/i.test(positiveLipSyncCheck)) {
    warnings.push(`${spec.shortLabel} cannot guarantee exact Tamil dialogue or lip-sync. Treat dialogue as emotion/pacing reference only.`);
  }

  if (!spec.supportedAspectRatios.includes(settings.aspectRatio)) {
    warnings.push(
      `${spec.shortLabel} natively supports ${spec.supportedAspectRatios.join(' / ')} only (not ${settings.aspectRatio}). Generate in 9:16 or 16:9 and crop later.`
    );
  }

  if (layer === 'main') {
    const cleanedMain = lower.replace(/no presenter|without presenter|no kidzoro presenter|free of embedded presenter footage|separate section c pip window|kidzoro host appears in the separate section c pip window/g, '');
    if (/\b(kidzoro host|presenter pip|talking[- ]head presenter|include the host)\b/.test(cleanedMain)) {
      warnings.push('Section B main cinematic visual should stay clean — place the KidZoro Host strictly in the Section C PiP window.');
    }
    if (hostOptions?.hostPipEnabled && hostOptions?.hostTemplateEnabled !== false) {
      for (const { re, label } of HOST_PROHIBITION_PATTERNS) {
        if (re.test(text)) {
          warnings.push(`Contradictory instruction in Section B while Host PiP is enabled: ${label}.`);
        }
      }
    }
  } else if (layer === 'host') {
    if (hostOptions?.hostPipEnabled !== false && settings.includeHostTemplate !== false) {
      const pipCheck = validateHostPipPrompt(text, {
        hostPipEnabled: true,
        hostTemplateEnabled: true,
        position: hostOptions?.position || 'top_right',
      });
      warnings.push(...pipCheck.errors);
    }
    if (spec.referenceImageDurationHint && referencePhotoCount > 0 && clipSec !== spec.referenceImageDurationHint) {
      warnings.push(
        `${spec.shortLabel} reference-image workflows typically require ${spec.referenceImageDurationHint}s clips (currently ${clipSec}s).`
      );
    }
    if (referencePhotoCount > spec.maxReferenceImages) {
      warnings.push(
        `${spec.shortLabel} accepts up to ${spec.maxReferenceImages} reference images per generation — attach your top ${spec.maxReferenceImages} saved host images manually (Portrait #1 first).`
      );
    }
    if (referencePhotoCount === 0) {
      warnings.push('Upload saved host reference photos in Host Template — text alone cannot guarantee exact facial likeness.');
    }
  } else if (layer === 'combined') {
    if (hostOptions?.hostPipEnabled && hostOptions?.hostTemplateEnabled !== false) {
      const pipCheck = validateHostPipPrompt(text, hostOptions);
      warnings.push(...pipCheck.errors);
    }
  }

  return { valid: warnings.length === 0, wordCount, warnings };
}

export function formatTimecode(seconds: number): string {
  const safe = Math.max(0, Math.round(seconds));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}
