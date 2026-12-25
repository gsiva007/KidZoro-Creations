import type {
  AIProviderId,
  AIProvidersSettings,
  AIResultMeta,
  AIUsageSummary,
  AspectRatio,
  ContentCategory,
  ExportQuality,
  MediaItem,
  PresenterPipConfig,
  PresenterPosition,
  PresenterProfileConfig,
  ProviderHealthStatus,
  ReviewSettings,
  Scene,
  ScriptLanguage,
  SystemStatus,
  TrendingResponse,
} from '../../shared/types.ts';

export const QUOTA_FALLBACK_EVENT = 'kidzoro:quota-exceeded';

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers || undefined);
  if (!headers.has('X-Requested-With')) {
    headers.set('X-Requested-With', 'KidZoro');
  }
  const response = await fetch(url, {
    ...init,
    headers,
    credentials: 'same-origin',
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const err = new Error(payload?.error || `Request failed with status ${response.status}`) as Error & {
      code?: string;
      status?: number;
      errorClass?: string;
      offerQuotaFallback?: boolean;
    };
    err.code = payload?.code;
    err.status = response.status;
    err.errorClass = payload?.errorClass;
    err.offerQuotaFallback = Boolean(payload?.offerQuotaFallback);

    if (err.offerQuotaFallback && typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent(QUOTA_FALLBACK_EVENT, {
          detail: { message: err.message, errorClass: err.errorClass },
        })
      );
    }
    throw err;
  }
  return payload as T;
}

export function fetchSystemStatus(): Promise<SystemStatus> {
  return requestJson<SystemStatus>('/api/status');
}

export interface TemporaryProviderStatus {
  active: boolean;
  provider: AIProviderId;
  providerName: string;
  model: string;
  configuredAt: string;
  expiresAt: string;
  lastError: string | null;
  lastErrorClass: string | null;
}

export interface ProvidersOverviewResponse {
  settings: AIProvidersSettings;
  providers: ProviderHealthStatus[];
  usage: AIUsageSummary;
  temporaryProvider?: TemporaryProviderStatus | null;
  activeProvider?: {
    id: AIProviderId;
    name: string;
    model: string;
    source: 'primary' | 'temporary';
  };
}

export interface ProviderTestResult {
  ok: boolean;
  latencyMs: number;
  model: string;
  message: string;
  errorClass?: string;
  offerQuotaFallback?: boolean;
}

export function fetchProvidersOverview(): Promise<ProvidersOverviewResponse> {
  return requestJson<ProvidersOverviewResponse>('/api/providers');
}

export function saveProvidersSettings(
  patch: Partial<AIProvidersSettings>
): Promise<ProvidersOverviewResponse> {
  return requestJson<ProvidersOverviewResponse>('/api/providers', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
}

export function testProviderApi(
  provider: AIProviderId
): Promise<{ result: ProviderTestResult; overview: ProvidersOverviewResponse }> {
  return requestJson('/api/providers/test', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ provider }),
  });
}

export function testTemporaryProviderApi(params: {
  provider: AIProviderId;
  apiKey: string;
  model: string;
}): Promise<{ result: ProviderTestResult }> {
  return requestJson('/api/providers/temp/test', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
}

export function saveTemporaryProviderApi(params: {
  provider: AIProviderId;
  apiKey: string;
  model: string;
  activate?: boolean;
}): Promise<{ temporaryProvider: TemporaryProviderStatus; overview: ProvidersOverviewResponse }> {
  return requestJson('/api/providers/temp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
}

export function removeTemporaryProviderApi(): Promise<{
  removed: boolean;
  overview: ProvidersOverviewResponse;
}> {
  return requestJson('/api/providers/temp', {
    method: 'DELETE',
  });
}

export function checkPrimaryRecoveryApi(): Promise<{
  result: ProviderTestResult & { switchedBack: boolean };
  overview: ProvidersOverviewResponse;
}> {
  return requestJson('/api/providers/primary/check', {
    method: 'POST',
  });
}

export function fetchTrending(
  category: ContentCategory,
  query = '',
  refresh = false,
  excludeIds: string[] = [],
  excludeTitles: string[] = [],
  simulatePrimaryFailure = false
): Promise<TrendingResponse> {
  return requestJson<TrendingResponse>(`/api/discovery/${category}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      query: query.trim(),
      refresh,
      simulatePrimaryFailure,
      excludeIds,
      excludeTitles,
    }),
  });
}

export type ScriptAction =
  | 'generate'
  | 'regenerate'
  | 'improve'
  | 'engaging'
  | 'natural'
  | 'shorten'
  | 'expand';

export function callScriptApi(params: {
  media: MediaItem;
  settings: ReviewSettings;
  action: ScriptAction;
  currentScript?: string;
}): Promise<{ script: string; wordCount: number; estimatedSeconds: number; meta: AIResultMeta }> {
  return requestJson('/api/ai/script', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
}

export function callModifyScriptApi(params: {
  media: MediaItem;
  settings: ReviewSettings;
  currentScript: string;
  instruction: string;
}): Promise<{
  script: string;
  summary: string;
  wordCount: number;
  estimatedSeconds: number;
  meta: AIResultMeta;
}> {
  return requestJson('/api/ai/script-modify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
}

export function callSplitScenesApi(params: {
  projectId: string;
  media: MediaItem;
  settings: ReviewSettings;
  approvedScript: string;
  scriptApproved: true;
  hasPresenterPhotos?: boolean;
  presenterPhotoCount?: number;
  presenterProfile?: PresenterProfileConfig;
  presenterPosition?: PresenterPosition;
}): Promise<{
  scenes: Array<
    Omit<
      Scene,
      'id' | 'projectId' | 'uploadedVideoReference' | 'status' | 'promptMarkedGenerated' | 'updatedAt'
    >
  >;
  meta: AIResultMeta;
}> {
  return requestJson('/api/ai/scenes', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
}

export function callRegenerateSceneApi(params: {
  media: MediaItem;
  settings: ReviewSettings;
  scene: Omit<Scene, 'updatedAt' | 'scriptVersion'>;
  prevTitle?: string;
  nextTitle?: string;
  prevSceneContext?: string;
  projectId?: string;
  approvedScript?: string;
  visualStyle?: string;
  includeHostTemplate?: boolean;
  hasPresenterPhotos?: boolean;
  presenterPhotoCount?: number;
  presenterProfile?: PresenterProfileConfig;
  presenterPosition?: PresenterPosition;
}): Promise<{
  sceneUpdate: Partial<Scene>;
  meta: AIResultMeta;
}> {
  return requestJson('/api/ai/scene-regenerate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
}

export type TtsVoiceName = 'Charon' | 'Fenrir' | 'Puck' | 'Kore' | 'Zephyr';

export async function generateTtsAudioApi(params: {
  text: string;
  language: ScriptLanguage;
  voice?: TtsVoiceName;
  style?: string;
}): Promise<{ blob: Blob; model: string; voice: string; languageCode: string }> {
  const response = await fetch('/api/ai/tts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  if (!response.ok) {
    const errPayload = await response.json().catch(() => ({}));
    throw new Error(errPayload?.error || `Voice generation failed (HTTP ${response.status}).`);
  }
  const blob = await response.blob();
  return {
    blob,
    model: response.headers.get('X-Audio-Model') || 'gemini-3.8-flash-lite-tts',
    voice: response.headers.get('X-Audio-Voice') || params.voice || 'Charon',
    languageCode: response.headers.get('X-Audio-Language') || 'ta-IN',
  };
}

export interface ServerRenderResult {
  blob: Blob;
  duration: number;
  width: number;
  height: number;
  resolution: string;
  videoCodec: string;
  audioCodec: string;
  verified: boolean;
}

export async function renderExportMp4Server(params: {
  projectId?: string;
  expectedSceneCount?: number;
  allPromptsApproved?: boolean;
  onUploadProgress?: (percent: number) => void;
  clips: Array<{
    blob: Blob;
    fileName: string;
    trim10s: boolean;
    muted: boolean;
    presenterBlob?: Blob;
    presenterFileName?: string;
    presenterMuted?: boolean;
  }>;
  narration?: { blob: Blob; fileName: string; volume: number };
  music?: { blob: Blob; fileName: string; volume: number };
  aspectRatio: AspectRatio;
  quality: ExportQuality;
  frameRate: 24 | 30 | 60;
  fadeInSec: number;
  fadeOutSec: number;
  muteClipAudio: boolean;
  pip?: PresenterPipConfig;
}): Promise<ServerRenderResult> {
  const form = new FormData();
  const clipMeta: Array<{
    trim10s: boolean;
    muted: boolean;
    presenterClipIndex: number | null;
    presenterMuted: boolean;
  }> = [];
  let pipCounter = 0;

  for (const clip of params.clips) {
    form.append('clips', clip.blob, clip.fileName || 'clip.mp4');
    let presenterClipIndex: number | null = null;
    if (clip.presenterBlob) {
      form.append('presenterClips', clip.presenterBlob, clip.presenterFileName || `presenter_${pipCounter}.mp4`);
      presenterClipIndex = pipCounter;
      pipCounter += 1;
    }
    clipMeta.push({
      trim10s: clip.trim10s,
      muted: clip.muted,
      presenterClipIndex,
      presenterMuted: Boolean(clip.presenterMuted),
    });
  }
  if (params.narration) {
    form.append('narration', params.narration.blob, params.narration.fileName || 'narration.wav');
  }
  if (params.music) {
    form.append('music', params.music.blob, params.music.fileName || 'music.mp3');
  }
  form.append(
    'options',
    JSON.stringify({
      ...(params.projectId ? { projectId: params.projectId } : {}),
      ...(typeof params.expectedSceneCount === 'number'
        ? { expectedSceneCount: params.expectedSceneCount }
        : {}),
      ...(typeof params.allPromptsApproved === 'boolean'
        ? { allPromptsApproved: params.allPromptsApproved }
        : {}),
      aspectRatio: params.aspectRatio,
      quality: params.quality,
      frameRate: params.frameRate,
      fadeInSec: params.fadeInSec,
      fadeOutSec: params.fadeOutSec,
      muteClipAudio: params.muteClipAudio,
      narrationVolume: params.narration?.volume ?? 1.0,
      musicVolume: params.music?.volume ?? 0.14,
      pip: params.pip,
      clipMeta,
    })
  );

  let blob: Blob;
  let duration = 0;
  let width = 0;
  let height = 0;
  let videoCodec = 'h264';
  let audioCodec = 'aac';
  let verifiedHeader = false;

  if (params.onUploadProgress && typeof XMLHttpRequest !== 'undefined') {
    const res = await new Promise<{
      status: number;
      body: Blob;
      duration: number;
      width: number;
      height: number;
      videoCodec: string;
      audioCodec: string;
      verifiedHeader: boolean;
    }>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', '/api/export/render');
      xhr.responseType = 'blob';
      xhr.upload.onprogress = (ev) => {
        if (ev.lengthComputable && ev.total > 0) {
          params.onUploadProgress?.(Math.min(100, Math.round((ev.loaded / ev.total) * 100)));
        }
      };
      xhr.onload = () => {
        resolve({
          status: xhr.status,
          body: xhr.response as Blob,
          duration: Number(xhr.getResponseHeader('X-Export-Duration') || 0),
          width: Number(xhr.getResponseHeader('X-Export-Width') || 0),
          height: Number(xhr.getResponseHeader('X-Export-Height') || 0),
          videoCodec: xhr.getResponseHeader('X-Export-Video-Codec') || 'h264',
          audioCodec: xhr.getResponseHeader('X-Export-Audio-Codec') || 'aac',
          verifiedHeader: xhr.getResponseHeader('X-Export-Verified') === 'true',
        });
      };
      xhr.onerror = () => reject(new Error('Network error while uploading clips for video combine.'));
      xhr.send(form);
    });

    if (res.status < 200 || res.status >= 300) {
      let msg = `Server MP4 export failed (HTTP ${res.status}).`;
      try {
        const text = await res.body.text();
        const errPayload = JSON.parse(text) as { error?: string };
        if (errPayload?.error) msg = errPayload.error;
      } catch {
        // Keep default message
      }
      throw new Error(msg);
    }

    blob = res.body;
    duration = res.duration;
    width = res.width;
    height = res.height;
    videoCodec = res.videoCodec;
    audioCodec = res.audioCodec;
    verifiedHeader = res.verifiedHeader;
  } else {
    const response = await fetch('/api/export/render', {
      method: 'POST',
      body: form,
    });

    if (!response.ok) {
      const errPayload = await response.json().catch(() => ({}));
      throw new Error(errPayload?.error || `Server MP4 export failed (HTTP ${response.status}).`);
    }

    blob = await response.blob();
    duration = Number(response.headers.get('X-Export-Duration') || 0);
    width = Number(response.headers.get('X-Export-Width') || 0);
    height = Number(response.headers.get('X-Export-Height') || 0);
    videoCodec = response.headers.get('X-Export-Video-Codec') || 'h264';
    audioCodec = response.headers.get('X-Export-Audio-Codec') || 'aac';
    verifiedHeader = response.headers.get('X-Export-Verified') === 'true';
  }

  const verified = verifiedHeader && blob.size > 0 && duration > 0;
  if (!verified) {
    throw new Error('Exported MP4 failed server integrity check.');
  }

  return {
    blob,
    duration,
    width,
    height,
    resolution: `${width}x${height}`,
    videoCodec,
    audioCodec,
    verified,
  };
}
