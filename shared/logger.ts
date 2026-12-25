export type LogLevel = 'INFO' | 'SUCCESS' | 'WARNING' | 'ERROR';

export type StudioLogEvent =
  | 'PROJECT_CREATED'
  | 'CATEGORY_SELECTED'
  | 'ANIME_SELECTED'
  | 'MOVIE_SELECTED'
  | 'SCRIPT_GENERATION_STARTED'
  | 'SCRIPT_GENERATED'
  | 'SCRIPT_GENERATION_FAILED'
  | 'SCRIPT_APPROVED'
  | 'SCENES_CREATED'
  | 'SCENE_PROMPT_GENERATION_STARTED'
  | 'SCENE_PROMPT_GENERATED'
  | 'SCENE_PROMPT_GENERATION_FAILED'
  | 'HOST_TEMPLATE_UPDATED'
  | 'API_QUOTA_EXCEEDED'
  | 'API_PROVIDER_SWITCHED'
  | 'TEMPORARY_API_CONFIGURED'
  | 'VIDEO_UPLOADED'
  | 'VIDEO_REMOVED'
  | 'VIDEO_REORDERED'
  | 'VIDEO_MERGE_STARTED'
  | 'VIDEO_MERGED'
  | 'VIDEO_MERGE_FAILED'
  | 'FINAL_VIDEO_DOWNLOADED';

export interface LogDetails {
  projectId?: string;
  sceneNumber?: number;
  provider?: string;
  model?: string;
  durationMs?: number;
  status?: 'ok' | 'failed' | 'pending';
  code?: string | number;
  message?: string;
  language?: string;
  title?: string;
  category?: string;
  count?: number;
  [key: string]: string | number | boolean | undefined | null;
}

const SENSITIVE_KEY_RE = /(api[-_]?key|authorization|bearer|password|secret|token|cookie|x-api-key)/i;
const SECRET_VALUE_PATTERNS: RegExp[] = [
  /AIza[0-9A-Za-z\-_]{20,}/g,
  /sk-ant-[0-9A-Za-z\-_]{16,}/g,
  /sk-[0-9A-Za-z\-_]{16,}/g,
  /Bearer\s+[0-9A-Za-z\-_.]{12,}/gi,
];

export function redactSecrets(input: string, extraSecrets: string[] = []): string {
  let out = input;
  for (const re of SECRET_VALUE_PATTERNS) {
    out = out.replace(re, '[REDACTED]');
  }
  for (const secret of extraSecrets) {
    if (secret && secret.length >= 8) {
      out = out.split(secret).join('[REDACTED]');
    }
  }
  return out;
}

export function formatLogTimestamp(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours()
  )}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function sanitizeDetailValue(key: string, value: unknown): string | null {
  if (value === undefined || value === null || value === '') return null;
  if (SENSITIVE_KEY_RE.test(key)) return '[REDACTED]';
  const raw = typeof value === 'string' ? value : String(value);
  return redactSecrets(raw).replace(/\s+/g, ' ').trim().slice(0, 220);
}

export function formatStructuredLog(
  level: LogLevel,
  event: StudioLogEvent,
  details?: LogDetails,
  date = new Date()
): string {
  const ts = formatLogTimestamp(date);
  const segments: string[] = [];

  if (details) {
    if (details.projectId) segments.push(`Project: ${sanitizeDetailValue('projectId', details.projectId)}`);
    if (typeof details.sceneNumber === 'number') segments.push(`Scene: ${details.sceneNumber}`);
    if (details.provider) segments.push(`Provider: ${sanitizeDetailValue('provider', details.provider)}`);
    if (details.model) segments.push(`Model: ${sanitizeDetailValue('model', details.model)}`);
    if (details.language) segments.push(`Language: ${sanitizeDetailValue('language', details.language)}`);
    if (details.title) segments.push(`Title: ${sanitizeDetailValue('title', details.title)}`);
    if (details.category) segments.push(`Category: ${sanitizeDetailValue('category', details.category)}`);
    if (typeof details.durationMs === 'number') {
      segments.push(
        details.durationMs >= 1000
          ? `Duration: ${(details.durationMs / 1000).toFixed(1)}s`
          : `Duration: ${Math.round(details.durationMs)}ms`
      );
    }
    if (details.code !== undefined && details.code !== null && details.code !== '') {
      segments.push(`Code: ${sanitizeDetailValue('code', details.code)}`);
    }
    if (details.status) segments.push(`Status: ${sanitizeDetailValue('status', details.status)}`);
    if (typeof details.count === 'number') segments.push(`Count: ${details.count}`);

    const reserved = new Set([
      'projectId',
      'sceneNumber',
      'provider',
      'model',
      'language',
      'title',
      'category',
      'durationMs',
      'code',
      'status',
      'count',
      'message',
    ]);
    for (const [k, v] of Object.entries(details)) {
      if (reserved.has(k)) continue;
      const safe = sanitizeDetailValue(k, v);
      if (safe !== null) segments.push(`${k}: ${safe}`);
    }
    if (details.message) {
      const safeMsg = sanitizeDetailValue('message', details.message);
      if (safeMsg) segments.push(`Message: ${safeMsg}`);
    }
  }

  return segments.length > 0
    ? `[${ts}] ${level} | ${event} | ${segments.join(' | ')}`
    : `[${ts}] ${level} | ${event}`;
}

export function logStudioEvent(
  level: LogLevel,
  event: StudioLogEvent,
  details?: LogDetails
): string {
  const line = formatStructuredLog(level, event, details);
  if (level === 'ERROR') {
    console.error(line);
  } else if (level === 'WARNING') {
    console.warn(line);
  } else {
    console.log(line);
  }
  return line;
}
