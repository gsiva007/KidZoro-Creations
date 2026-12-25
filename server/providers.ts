import { AsyncLocalStorage } from 'node:async_hooks';
import { GoogleGenAI } from '@google/genai';
import { logStudioEvent, redactSecrets } from '../shared/logger.ts';
import {
  DEFAULT_AI_SETTINGS,
  type AIProviderId,
  type AIProvidersSettings,
  type AIResultMeta,
  type AITaskType,
  type AIUsageSummary,
  type ProviderHealthStatus,
  type ProviderModelOption,
} from '../shared/types.ts';

export type ClassifiedErrorKind =
  | 'quota_exhausted'
  | 'rate_limit'
  | 'invalid_api_key'
  | 'auth_error'
  | 'billing'
  | 'model_unavailable'
  | 'network_error'
  | 'timeout'
  | 'server_error'
  | 'content_policy'
  | 'invalid_request'
  | 'unconfigured'
  | 'unknown';

export interface ProviderError extends Error {
  kind: ClassifiedErrorKind;
  status: number;
  retryable: boolean;
  tripBreaker: boolean;
  offerQuotaFallback: boolean;
  userMessage: string;
  provider: AIProviderId;
}

export interface TemporaryProviderStatus {
  active: boolean;
  provider: AIProviderId;
  providerName: string;
  model: string;
  configuredAt: string;
  expiresAt: string;
  lastError: string | null;
  lastErrorClass: ClassifiedErrorKind | null;
}

interface TemporaryCredentialRecord {
  sessionId: string;
  provider: AIProviderId;
  apiKey: string;
  model: string;
  active: boolean;
  configuredAtMs: number;
  expiresAtMs: number;
  lastError: string | null;
  lastErrorClass: ClassifiedErrorKind | null;
}

const TEMP_SESSION_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours
const tempCredentials = new Map<string, TemporaryCredentialRecord>();
const sessionContext = new AsyncLocalStorage<{ sessionId: string }>();

// Periodically purge expired temporary keys (unref so CLI tests exit cleanly)
const purgeTimer = setInterval(() => {
  const now = Date.now();
  for (const [sid, rec] of tempCredentials.entries()) {
    if (rec.expiresAtMs <= now) {
      tempCredentials.delete(sid);
    }
  }
}, 5 * 60 * 1000);
if (typeof purgeTimer.unref === 'function') {
  purgeTimer.unref();
}

export function runWithProviderSession<T>(sessionId: string, fn: () => T): T {
  return sessionContext.run({ sessionId }, fn);
}

export function getActiveSessionId(): string | null {
  return sessionContext.getStore()?.sessionId || null;
}

export const ALL_PROVIDERS_UNAVAILABLE_MESSAGE =
  'All configured AI providers are currently unavailable. Your project data has been saved. Please configure another provider or try again later.';

export const QUOTA_FALLBACK_MESSAGE =
  'Your primary AI provider has reached its usage limit. Select an alternative AI provider to continue.';

export const PROVIDER_META: Record<
  AIProviderId,
  { name: string; envVarName: string; models: ProviderModelOption[] }
> = {
  gemini: {
    name: 'Google Gemini',
    envVarName: 'GEMINI_API_KEY',
    models: [
      { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash Lite (Fast, Higher Quota)' },
      { id: 'gemini-helium', label: 'Gemini Helium (Default)' },
      { id: 'gemini-4-neon', label: 'Gemini 4 Neon (Advanced)' },
    ],
  },
  openai: {
    name: 'OpenAI',
    envVarName: 'OPENAI_API_KEY',
    models: [
      { id: 'gpt-4o-mini', label: 'GPT-4o Mini' },
      { id: 'gpt-4o', label: 'GPT-4o' },
      { id: 'gpt-4.1-mini', label: 'GPT-4.1 Mini' },
    ],
  },
  claude: {
    name: 'Anthropic Claude',
    envVarName: 'ANTHROPIC_API_KEY',
    models: [
      { id: 'claude-3-5-sonnet-latest', label: 'Claude 3.5 Sonnet' },
      { id: 'claude-3-5-haiku-latest', label: 'Claude 3.5 Haiku' },
    ],
  },
};

export function getSupportedModels(provider: AIProviderId): ProviderModelOption[] {
  return PROVIDER_META[provider].models;
}

export function isValidModelForProvider(provider: AIProviderId, model: string): boolean {
  return PROVIDER_META[provider].models.some((m) => m.id === model);
}

interface RuntimeProviderState {
  requests: number;
  successes: number;
  failures: number;
  fallbacksUsed: number;
  consecutiveFailures: number;
  cooldownUntilMs: number | null;
  lastError: string | null;
  lastErrorClass: ClassifiedErrorKind | null;
  lastSuccessAt: string | null;
}

const runtimeState: Record<AIProviderId, RuntimeProviderState> = {
  gemini: {
    requests: 0,
    successes: 0,
    failures: 0,
    fallbacksUsed: 0,
    consecutiveFailures: 0,
    cooldownUntilMs: null,
    lastError: null,
    lastErrorClass: null,
    lastSuccessAt: null,
  },
  openai: {
    requests: 0,
    successes: 0,
    failures: 0,
    fallbacksUsed: 0,
    consecutiveFailures: 0,
    cooldownUntilMs: null,
    lastError: null,
    lastErrorClass: null,
    lastSuccessAt: null,
  },
  claude: {
    requests: 0,
    successes: 0,
    failures: 0,
    fallbacksUsed: 0,
    consecutiveFailures: 0,
    cooldownUntilMs: null,
    lastError: null,
    lastErrorClass: null,
    lastSuccessAt: null,
  },
};

let currentSettings: AIProvidersSettings = structuredClone(DEFAULT_AI_SETTINGS);
let usageSummary: AIUsageSummary = {
  totalRequests: 0,
  totalSuccesses: 0,
  totalFailures: 0,
  totalFallbacks: 0,
  lastProviderUsed: null,
  lastModelUsed: null,
  lastSuccessfulAt: null,
};

function getTempRecord(sessionId?: string | null): TemporaryCredentialRecord | null {
  const sid = sessionId || getActiveSessionId();
  if (!sid) return null;
  const rec = tempCredentials.get(sid);
  if (!rec) return null;
  if (rec.expiresAtMs <= Date.now()) {
    tempCredentials.delete(sid);
    return null;
  }
  return rec;
}

export function getTemporaryCredentialStatus(
  sessionId?: string | null
): TemporaryProviderStatus | null {
  const rec = getTempRecord(sessionId);
  if (!rec) return null;
  return {
    active: rec.active,
    provider: rec.provider,
    providerName: PROVIDER_META[rec.provider].name,
    model: rec.model,
    configuredAt: new Date(rec.configuredAtMs).toISOString(),
    expiresAt: new Date(rec.expiresAtMs).toISOString(),
    lastError: rec.lastError,
    lastErrorClass: rec.lastErrorClass,
  };
}

export function setTemporaryCredential(
  sessionId: string,
  params: { provider: AIProviderId; apiKey: string; model: string; activate?: boolean }
): TemporaryProviderStatus {
  const trimmedKey = params.apiKey.trim();
  if (!trimmedKey || trimmedKey.length < 10) {
    throw createProviderError(
      params.provider,
      'invalid_api_key',
      400,
      'API key looks too short. Please enter a valid API key.',
      false,
      false
    );
  }
  const safeModel = isValidModelForProvider(params.provider, params.model)
    ? params.model
    : PROVIDER_META[params.provider].models[0].id;
  const now = Date.now();
  const prev = tempCredentials.get(sessionId);
  const record: TemporaryCredentialRecord = {
    sessionId,
    provider: params.provider,
    apiKey: trimmedKey,
    model: safeModel,
    active: params.activate !== false,
    configuredAtMs: now,
    expiresAtMs: now + TEMP_SESSION_TTL_MS,
    lastError: null,
    lastErrorClass: null,
  };
  tempCredentials.set(sessionId, record);

  logStudioEvent('INFO', 'TEMPORARY_API_CONFIGURED', {
    provider: PROVIDER_META[params.provider].name,
    model: safeModel,
    status: 'ok',
  });
  if (record.active && (!prev || prev.provider !== record.provider || !prev.active)) {
    logStudioEvent('INFO', 'API_PROVIDER_SWITCHED', {
      provider: PROVIDER_META[params.provider].name,
      model: safeModel,
      message: 'Switched to session-scoped temporary provider',
    });
  }

  return getTemporaryCredentialStatus(sessionId)!;
}

export function clearTemporaryCredential(sessionId: string): boolean {
  const existed = tempCredentials.has(sessionId);
  const prev = tempCredentials.get(sessionId);
  tempCredentials.delete(sessionId);
  if (existed && prev) {
    logStudioEvent('INFO', 'API_PROVIDER_SWITCHED', {
      provider: PROVIDER_META[currentSettings.primaryProvider].name,
      model: currentSettings.providers[currentSettings.primaryProvider].model,
      message: 'Removed temporary key; returned to primary provider configuration',
    });
  }
  return existed;
}

export function isProviderConfigured(id: AIProviderId): boolean {
  const key = process.env[PROVIDER_META[id].envVarName]?.trim();
  return Boolean(key);
}

export function getGeminiClient(overrideApiKey?: string): GoogleGenAI {
  const apiKey = overrideApiKey?.trim() || process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw createProviderError(
      'gemini',
      'unconfigured',
      503,
      'GEMINI_API_KEY is not configured. Add it in Settings > Secrets.',
      false,
      false
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function userMessageForError(provider: AIProviderId, kind: ClassifiedErrorKind): string {
  const name = PROVIDER_META[provider].name;
  switch (kind) {
    case 'quota_exhausted':
      return `${name} API usage limit reached. Please select a temporary AI provider to continue.`;
    case 'rate_limit':
      return `${name} API rate limit exceeded. Please wait briefly or select a temporary AI provider to continue.`;
    case 'invalid_api_key':
      return 'The API key is invalid. Please verify your key and try again.';
    case 'auth_error':
      return `${name} authentication failed. Please check your API key permissions and try again.`;
    case 'billing':
      return `${name} has insufficient credits or billing is required. Please configure another provider.`;
    case 'model_unavailable':
      return `The selected ${name} model is unavailable. Please choose a different model in AI Settings.`;
    case 'network_error':
    case 'timeout':
      return `Unable to connect to ${name}. Please check your connection and try again.`;
    case 'server_error':
      return `${name} is temporarily experiencing server issues. Please try again shortly.`;
    case 'content_policy':
      return `The request was blocked by ${name} safety filters. Please adjust your content and retry.`;
    case 'invalid_request':
      return `${name} rejected the request parameters. Please check your inputs and try again.`;
    case 'unconfigured':
      return `${name} is not configured on the server. Add its key in Settings > Secrets or use a temporary key.`;
    default:
      return `${name} request failed. Please try again or configure another provider.`;
  }
}

function createProviderError(
  provider: AIProviderId,
  kind: ClassifiedErrorKind,
  status: number,
  message: string,
  retryable: boolean,
  tripBreaker: boolean,
  extraSecrets: string[] = []
): ProviderError {
  const safeMsg = redactSecrets(message || userMessageForError(provider, kind), extraSecrets);
  const err = new Error(safeMsg) as ProviderError;
  err.provider = provider;
  err.kind = kind;
  err.status = status;
  err.retryable = retryable;
  err.tripBreaker = tripBreaker;
  err.offerQuotaFallback = kind === 'quota_exhausted' || kind === 'rate_limit';
  err.userMessage = userMessageForError(provider, kind);
  return err;
}

export function classifyError(
  provider: AIProviderId,
  raw: unknown,
  extraSecrets: string[] = []
): ProviderError {
  if ((raw as ProviderError)?.kind && (raw as ProviderError)?.provider) {
    return raw as ProviderError;
  }
  const rawMsg = raw instanceof Error ? raw.message : String(raw);
  const safeMsg = redactSecrets(rawMsg, extraSecrets);
  const lower = safeMsg.toLowerCase();

  if (lower.includes('not configured') || lower.includes('missing api key')) {
    return createProviderError(provider, 'unconfigured', 503, safeMsg, false, false, extraSecrets);
  }
  if (
    lower.includes('insufficient_quota') ||
    lower.includes('insufficient credits') ||
    lower.includes('credit balance') ||
    lower.includes('no credits') ||
    lower.includes('billing')
  ) {
    return createProviderError(provider, 'billing', 402, safeMsg, false, true, extraSecrets);
  }
  if (
    lower.includes('api_key_invalid') ||
    lower.includes('invalid api key') ||
    lower.includes('invalid_api_key') ||
    lower.includes('incorrect api key') ||
    lower.includes('api key not valid')
  ) {
    return createProviderError(provider, 'invalid_api_key', 401, safeMsg, false, true, extraSecrets);
  }
  if (
    lower.includes('unauthorized') ||
    lower.includes('authentication_error') ||
    lower.includes('permission_denied') ||
    /\b401\b/.test(lower) ||
    /\b403\b/.test(lower)
  ) {
    return createProviderError(provider, 'auth_error', 401, safeMsg, false, true, extraSecrets);
  }
  if (
    lower.includes('resource_exhausted') ||
    lower.includes('quota exceeded') ||
    lower.includes('daily quota') ||
    lower.includes('per day') ||
    lower.includes('usage limit')
  ) {
    return createProviderError(provider, 'quota_exhausted', 429, safeMsg, false, true, extraSecrets);
  }
  if (lower.includes('rate limit') || /\b429\b/.test(lower) || lower.includes('too many requests')) {
    return createProviderError(provider, 'rate_limit', 429, safeMsg, true, true, extraSecrets);
  }
  if (
    lower.includes('model_not_found') ||
    lower.includes('does not exist') ||
    lower.includes('not_found') ||
    /\b404\b/.test(lower)
  ) {
    return createProviderError(provider, 'model_unavailable', 404, safeMsg, false, false, extraSecrets);
  }
  if (lower.includes('safety') || lower.includes('content policy') || lower.includes('blocked')) {
    return createProviderError(provider, 'content_policy', 400, safeMsg, false, false, extraSecrets);
  }
  if (lower.includes('invalid_argument') || lower.includes('bad request') || /\b400\b/.test(lower)) {
    return createProviderError(provider, 'invalid_request', 400, safeMsg, false, false, extraSecrets);
  }
  if (lower.includes('timeout') || lower.includes('aborted') || lower.includes('etimedout')) {
    return createProviderError(provider, 'timeout', 504, safeMsg, true, true, extraSecrets);
  }
  if (
    lower.includes('fetch failed') ||
    lower.includes('enotfound') ||
    lower.includes('econnrefused') ||
    lower.includes('econnreset') ||
    lower.includes('network')
  ) {
    return createProviderError(provider, 'network_error', 503, safeMsg, true, false, extraSecrets);
  }
  if (
    /\b500\b/.test(lower) ||
    /\b502\b/.test(lower) ||
    /\b503\b/.test(lower) ||
    /\b504\b/.test(lower) ||
    lower.includes('overloaded') ||
    lower.includes('unavailable')
  ) {
    return createProviderError(provider, 'server_error', 503, safeMsg, true, true, extraSecrets);
  }
  return createProviderError(
    provider,
    'unknown',
    502,
    safeMsg || 'Provider request failed.',
    false,
    false,
    extraSecrets
  );
}

export function getProviderSettings(): AIProvidersSettings {
  return structuredClone(currentSettings);
}

export function updateProviderSettings(next: Partial<AIProvidersSettings>): AIProvidersSettings {
  const validIds: AIProviderId[] = ['gemini', 'openai', 'claude'];
  const prevPrimary = currentSettings.primaryProvider;

  if (next.primaryProvider && validIds.includes(next.primaryProvider)) {
    currentSettings.primaryProvider = next.primaryProvider;
  }
  if (typeof next.autoFallback === 'boolean') {
    currentSettings.autoFallback = next.autoFallback;
  }
  if (Array.isArray(next.priority)) {
    const filtered = next.priority.filter((id): id is AIProviderId => validIds.includes(id));
    for (const id of validIds) {
      if (!filtered.includes(id)) filtered.push(id);
    }
    currentSettings.priority = filtered;
  }
  if (next.providers) {
    for (const id of validIds) {
      const patch = next.providers[id];
      if (patch) {
        const prevModel = currentSettings.providers[id].model;
        const nextModel =
          typeof patch.model === 'string' && patch.model.trim()
            ? patch.model.trim().slice(0, 80)
            : prevModel;
        currentSettings.providers[id] = {
          enabled:
            typeof patch.enabled === 'boolean'
              ? patch.enabled
              : currentSettings.providers[id].enabled,
          model: nextModel,
        };
        if (nextModel !== prevModel || patch.enabled === true) {
          runtimeState[id].cooldownUntilMs = null;
          runtimeState[id].consecutiveFailures = 0;
        }
      }
    }
  }
  if (next.taskProviders) {
    currentSettings.taskProviders = {
      ...currentSettings.taskProviders,
      ...next.taskProviders,
    };
  }

  if (currentSettings.primaryProvider !== prevPrimary) {
    logStudioEvent('INFO', 'API_PROVIDER_SWITCHED', {
      provider: PROVIDER_META[currentSettings.primaryProvider].name,
      model: currentSettings.providers[currentSettings.primaryProvider].model,
      message: `Primary switched from ${PROVIDER_META[prevPrimary].name}`,
    });
  }

  return getProviderSettings();
}

export function getProvidersOverview(sessionId?: string | null): {
  settings: AIProvidersSettings;
  providers: ProviderHealthStatus[];
  usage: AIUsageSummary;
  temporaryProvider: TemporaryProviderStatus | null;
  activeProvider: {
    id: AIProviderId;
    name: string;
    model: string;
    source: 'primary' | 'temporary';
  };
} {
  const now = Date.now();
  const providers: ProviderHealthStatus[] = currentSettings.priority.map((id, idx) => {
    const meta = PROVIDER_META[id];
    const conf = currentSettings.providers[id];
    const st = runtimeState[id];
    const configured = isProviderConfigured(id);

    if (st.cooldownUntilMs && st.cooldownUntilMs <= now) {
      st.cooldownUntilMs = null;
      st.consecutiveFailures = 0;
    }

    let health: ProviderHealthStatus['health'] = 'healthy';
    if (!configured) health = 'unconfigured';
    else if (!conf.enabled) health = 'disabled';
    else if (st.cooldownUntilMs && st.cooldownUntilMs > now) health = 'cooldown';
    else if (st.consecutiveFailures > 0) health = 'degraded';

    return {
      id,
      name: meta.name,
      configured,
      enabled: conf.enabled,
      model: conf.model,
      priority: idx + 1,
      envVarName: meta.envVarName,
      health,
      cooldownUntil: st.cooldownUntilMs ? new Date(st.cooldownUntilMs).toISOString() : null,
      consecutiveFailures: st.consecutiveFailures,
      lastError: st.lastError,
      lastErrorClass: st.lastErrorClass,
      lastSuccessAt: st.lastSuccessAt,
      requests: st.requests,
      successes: st.successes,
      failures: st.failures,
      fallbacksUsed: st.fallbacksUsed,
      availableModels: meta.models,
    };
  });

  const temporaryProvider = getTemporaryCredentialStatus(sessionId);
  const activeProvider =
    temporaryProvider && temporaryProvider.active
      ? {
          id: temporaryProvider.provider,
          name: temporaryProvider.providerName,
          model: temporaryProvider.model,
          source: 'temporary' as const,
        }
      : {
          id: currentSettings.primaryProvider,
          name: PROVIDER_META[currentSettings.primaryProvider].name,
          model: currentSettings.providers[currentSettings.primaryProvider].model,
          source: 'primary' as const,
        };

  return {
    settings: getProviderSettings(),
    providers,
    usage: { ...usageSummary },
    temporaryProvider,
    activeProvider,
  };
}

export interface TextCompletionInput {
  systemInstruction: string;
  userPrompt: string;
  jsonSchema?: Record<string, unknown>;
  expectJson?: boolean;
}

async function callGeminiProvider(
  model: string,
  input: TextCompletionInput,
  overrideApiKey?: string
): Promise<string> {
  const ai = getGeminiClient(overrideApiKey);
  const interaction = await ai.interactions.create({
    model: model || 'gemini-3.5-flash-lite',
    system_instruction: input.systemInstruction,
    input: input.userPrompt,
    ...(input.expectJson
      ? {
          response_format: {
            type: 'text' as const,
            mime_type: 'application/json',
            ...(input.jsonSchema ? { schema: input.jsonSchema } : {}),
          },
        }
      : {}),
    store: false,
  });
  const text = (interaction.output_text ?? '').trim();
  if (!text) {
    throw createProviderError(
      'gemini',
      'server_error',
      502,
      'Gemini returned an empty response.',
      true,
      false,
      overrideApiKey ? [overrideApiKey] : []
    );
  }
  return text;
}

async function callOpenAIProvider(
  model: string,
  input: TextCompletionInput,
  overrideApiKey?: string
): Promise<string> {
  const apiKey = overrideApiKey?.trim() || process.env.OPENAI_API_KEY?.trim();
  if (!apiKey) {
    throw createProviderError(
      'openai',
      'unconfigured',
      503,
      'OPENAI_API_KEY is not configured. Add it in Settings > Secrets or configure a temporary key.',
      false,
      false
    );
  }

  const body: Record<string, unknown> = {
    model: model || 'gpt-4o-mini',
    messages: [
      { role: 'system', content: input.systemInstruction },
      { role: 'user', content: input.userPrompt },
    ],
  };
  if (input.expectJson) {
    body.response_format = { type: 'json_object' };
    body.messages = [
      {
        role: 'system',
        content: `${input.systemInstruction}\n\nIMPORTANT: Return valid JSON only (no markdown code fences). Wrap array outputs in an object key "items" ONLY if requested; otherwise match the required schema exactly.`,
      },
      { role: 'user', content: input.userPrompt },
    ];
  }

  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(45000),
  });

  if (!res.ok) {
    const errPayload = await res.json().catch(() => ({}));
    const msg = errPayload?.error?.message || `OpenAI API responded with status ${res.status}`;
    throw classifyError('openai', new Error(`${res.status} ${msg}`), [apiKey]);
  }

  const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
  const text = (data.choices?.[0]?.message?.content ?? '').trim();
  if (!text) {
    throw createProviderError(
      'openai',
      'server_error',
      502,
      'OpenAI returned an empty response.',
      true,
      false,
      [apiKey]
    );
  }
  return text;
}

async function callClaudeProvider(
  model: string,
  input: TextCompletionInput,
  overrideApiKey?: string
): Promise<string> {
  const apiKey = overrideApiKey?.trim() || process.env.ANTHROPIC_API_KEY?.trim();
  if (!apiKey) {
    throw createProviderError(
      'claude',
      'unconfigured',
      503,
      'ANTHROPIC_API_KEY is not configured. Add it in Settings > Secrets or configure a temporary key.',
      false,
      false
    );
  }

  const sys = input.expectJson
    ? `${input.systemInstruction}\n\nReturn strictly valid JSON only with no markdown fences or extra prose.`
    : input.systemInstruction;

  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: model || 'claude-3-5-sonnet-latest',
      max_tokens: 4096,
      system: sys,
      messages: [{ role: 'user', content: input.userPrompt }],
    }),
    signal: AbortSignal.timeout(45000),
  });

  if (!res.ok) {
    const errPayload = await res.json().catch(() => ({}));
    const msg = errPayload?.error?.message || `Anthropic API responded with status ${res.status}`;
    throw classifyError('claude', new Error(`${res.status} ${msg}`), [apiKey]);
  }

  const data = (await res.json()) as { content?: Array<{ type: string; text?: string }> };
  const text = (data.content || [])
    .filter((c) => c.type === 'text' && c.text)
    .map((c) => c.text)
    .join('\n')
    .trim();
  if (!text) {
    throw createProviderError(
      'claude',
      'server_error',
      502,
      'Claude returned an empty response.',
      true,
      false,
      [apiKey]
    );
  }
  return text;
}

async function invokeSingleProvider(
  provider: AIProviderId,
  model: string,
  input: TextCompletionInput,
  overrideApiKey?: string
): Promise<string> {
  if (provider === 'gemini') return callGeminiProvider(model, input, overrideApiKey);
  if (provider === 'openai') return callOpenAIProvider(model, input, overrideApiKey);
  return callClaudeProvider(model, input, overrideApiKey);
}

function recordFailure(provider: AIProviderId, err: ProviderError) {
  const st = runtimeState[provider];
  st.failures += 1;
  st.lastError = redactSecrets(err.userMessage || err.message).slice(0, 300);
  st.lastErrorClass = err.kind;
  usageSummary.totalFailures += 1;

  if (err.kind === 'quota_exhausted' || err.kind === 'rate_limit') {
    logStudioEvent('WARNING', 'API_QUOTA_EXCEEDED', {
      provider: PROVIDER_META[provider].name,
      code: err.status,
      message: err.userMessage,
    });
  }

  if (!err.tripBreaker) return;

  st.consecutiveFailures += 1;
  if (err.kind === 'quota_exhausted' || err.kind === 'billing') {
    st.cooldownUntilMs = Date.now() + 5 * 60 * 1000;
  } else if (err.kind === 'auth_error' || err.kind === 'invalid_api_key') {
    st.cooldownUntilMs = Date.now() + 3 * 60 * 1000;
  } else if (err.kind === 'rate_limit') {
    st.cooldownUntilMs = Date.now() + 60 * 1000;
  } else if (st.consecutiveFailures >= 3) {
    st.cooldownUntilMs = Date.now() + 2 * 60 * 1000;
  }
}

function buildProviderQueue(task: AITaskType): AIProviderId[] {
  const preferredTask = currentSettings.taskProviders[task];
  const baseOrder: AIProviderId[] = [...currentSettings.priority];

  const pIdx = baseOrder.indexOf(currentSettings.primaryProvider);
  if (pIdx > 0) {
    baseOrder.splice(pIdx, 1);
    baseOrder.unshift(currentSettings.primaryProvider);
  }

  if (preferredTask && preferredTask !== 'auto') {
    const tIdx = baseOrder.indexOf(preferredTask);
    if (tIdx >= 0) {
      baseOrder.splice(tIdx, 1);
      baseOrder.unshift(preferredTask);
    }
    if (!currentSettings.autoFallback) return [preferredTask];
  }

  if (!currentSettings.autoFallback) {
    return [baseOrder[0]];
  }
  return baseOrder;
}

export async function executeWithFallback(
  task: AITaskType,
  input: TextCompletionInput
): Promise<{ text: string; meta: AIResultMeta }> {
  const attempts: AIResultMeta['attempts'] = [];

  // 1. If the caller's session has an active temporary provider credential, use it first
  const tempRec = getTempRecord();
  if (tempRec && tempRec.active) {
    // Slide expiration while actively used
    tempRec.expiresAtMs = Date.now() + TEMP_SESSION_TTL_MS;
    try {
      const text = await invokeSingleProvider(tempRec.provider, tempRec.model, input, tempRec.apiKey);
      tempRec.lastError = null;
      tempRec.lastErrorClass = null;
      usageSummary.totalRequests += 1;
      usageSummary.totalSuccesses += 1;
      usageSummary.lastProviderUsed = tempRec.provider;
      usageSummary.lastModelUsed = tempRec.model;
      usageSummary.lastSuccessfulAt = new Date().toISOString();
      attempts.push({ provider: tempRec.provider, model: tempRec.model, status: 'ok' });
      return {
        text,
        meta: {
          provider: tempRec.provider,
          model: tempRec.model,
          fallbackUsed: true,
          attempts,
        },
      };
    } catch (rawErr) {
      const classified = classifyError(tempRec.provider, rawErr, [tempRec.apiKey]);
      tempRec.lastError = classified.userMessage;
      tempRec.lastErrorClass = classified.kind;
      attempts.push({
        provider: tempRec.provider,
        model: tempRec.model,
        status: 'failed',
        error: `[${classified.kind}] ${classified.userMessage}`,
      });
      if (classified.kind === 'quota_exhausted' || classified.kind === 'rate_limit') {
        tempRec.active = false;
        logStudioEvent('WARNING', 'API_QUOTA_EXCEEDED', {
          provider: PROVIDER_META[tempRec.provider].name,
          model: tempRec.model,
          code: classified.status,
          message: 'Temporary provider limit reached',
        });
        const err = new Error(QUOTA_FALLBACK_MESSAGE) as Error & {
          status?: number;
          code?: string;
          errorClass?: ClassifiedErrorKind;
          offerQuotaFallback?: boolean;
          attempts?: AIResultMeta['attempts'];
        };
        err.status = 429;
        err.code = classified.kind.toUpperCase();
        err.errorClass = classified.kind;
        err.offerQuotaFallback = true;
        err.attempts = attempts;
        throw err;
      }
      // For invalid key / auth / billing on temporary key, fail fast with a clear message
      const err = new Error(classified.userMessage) as Error & {
        status?: number;
        code?: string;
        errorClass?: ClassifiedErrorKind;
        offerQuotaFallback?: boolean;
        attempts?: AIResultMeta['attempts'];
      };
      err.status = classified.status;
      err.code = classified.kind.toUpperCase();
      err.errorClass = classified.kind;
      err.offerQuotaFallback = false;
      err.attempts = attempts;
      throw err;
    }
  }

  // 2. Normal server-configured provider priority queue
  const queue = buildProviderQueue(task);
  const now = Date.now();
  let anyEligible = false;
  let sawQuotaOrRateLimit = false;

  for (let i = 0; i < queue.length; i++) {
    const provider = queue[i];
    const conf = currentSettings.providers[provider];
    const st = runtimeState[provider];

    if (!isProviderConfigured(provider)) {
      attempts.push({
        provider,
        model: conf.model,
        status: 'failed',
        error: `${PROVIDER_META[provider].envVarName} is not configured.`,
      });
      continue;
    }

    if (!conf.enabled) {
      attempts.push({
        provider,
        model: conf.model,
        status: 'failed',
        error: `${PROVIDER_META[provider].name} is disabled in AI Settings.`,
      });
      continue;
    }

    if (st.cooldownUntilMs && st.cooldownUntilMs > now) {
      if (st.lastErrorClass === 'quota_exhausted' || st.lastErrorClass === 'rate_limit') {
        sawQuotaOrRateLimit = true;
      }
      attempts.push({
        provider,
        model: conf.model,
        status: 'failed',
        error: `${PROVIDER_META[provider].name} is cooling down until ${new Date(
          st.cooldownUntilMs
        ).toLocaleTimeString()}.`,
      });
      continue;
    }

    anyEligible = true;
    const modelCandidates =
      provider === 'gemini'
        ? Array.from(
            new Set(
              [conf.model, 'gemini-3.5-flash-lite', 'gemini-helium'].filter(
                (m) =>
                  Boolean(m) &&
                  (m === conf.model || m === 'gemini-3.5-flash-lite' || m === 'gemini-helium')
              )
            )
          )
        : [conf.model];

    let providerSucceeded = false;
    for (let mIdx = 0; mIdx < modelCandidates.length; mIdx++) {
      const activeModel = modelCandidates[mIdx];
      const usedModelFallback = mIdx > 0;
      const isFallback = usedModelFallback || attempts.some((a) => a.status === 'failed');

      for (let retry = 0; retry <= 1; retry++) {
        st.requests += 1;
        usageSummary.totalRequests += 1;
        if (isFallback && retry === 0) {
          st.fallbacksUsed += 1;
          usageSummary.totalFallbacks += 1;
        }

        try {
          const text = await invokeSingleProvider(provider, activeModel, input);
          st.successes += 1;
          st.consecutiveFailures = 0;
          st.cooldownUntilMs = null;
          st.lastError = null;
          st.lastErrorClass = null;
          const ts = new Date().toISOString();
          st.lastSuccessAt = ts;

          usageSummary.totalSuccesses += 1;
          usageSummary.lastProviderUsed = provider;
          usageSummary.lastModelUsed = activeModel;
          usageSummary.lastSuccessfulAt = ts;

          attempts.push({ provider, model: activeModel, status: 'ok' });
          providerSucceeded = true;

          return {
            text,
            meta: {
              provider,
              model: activeModel,
              fallbackUsed: isFallback,
              attempts,
            },
          };
        } catch (rawErr) {
          const classified = classifyError(provider, rawErr);

          if (classified.kind === 'quota_exhausted' || classified.kind === 'rate_limit') {
            sawQuotaOrRateLimit = true;
          }

          if (classified.kind === 'invalid_request' || classified.kind === 'content_policy') {
            recordFailure(provider, classified);
            const err = new Error(classified.userMessage) as Error & {
              status?: number;
              code?: string;
              errorClass?: ClassifiedErrorKind;
              offerQuotaFallback?: boolean;
            };
            err.status = classified.status;
            err.code = classified.kind.toUpperCase();
            err.errorClass = classified.kind;
            err.offerQuotaFallback = false;
            throw err;
          }

          const isDailyLimit = /per day|daily quota|free tier/i.test(classified.message);
          const canTryNextGeminiModel =
            provider === 'gemini' &&
            mIdx < modelCandidates.length - 1 &&
            (classified.kind === 'rate_limit' ||
              classified.kind === 'quota_exhausted' ||
              classified.kind === 'model_unavailable');

          if (canTryNextGeminiModel) {
            attempts.push({
              provider,
              model: activeModel,
              status: 'failed',
              error: `[${classified.kind}] ${classified.userMessage}`,
            });
            break;
          }

          recordFailure(provider, classified);

          if (classified.retryable && !isDailyLimit && retry === 0) {
            await new Promise((r) => setTimeout(r, 700));
            continue;
          }

          attempts.push({
            provider,
            model: activeModel,
            status: 'failed',
            error: `[${classified.kind}] ${classified.userMessage}`,
          });
          break;
        }
      }
      if (providerSucceeded) break;
    }
  }

  const err = new Error(
    sawQuotaOrRateLimit ? QUOTA_FALLBACK_MESSAGE : ALL_PROVIDERS_UNAVAILABLE_MESSAGE
  ) as Error & {
    status?: number;
    code?: string;
    errorClass?: ClassifiedErrorKind;
    offerQuotaFallback?: boolean;
    attempts?: AIResultMeta['attempts'];
  };
  err.status = sawQuotaOrRateLimit ? 429 : anyEligible ? 502 : 503;
  err.code = sawQuotaOrRateLimit
    ? 'QUOTA_EXCEEDED'
    : anyEligible
    ? 'ALL_PROVIDERS_FAILED'
    : 'NO_PROVIDER_CONFIGURED';
  err.errorClass = sawQuotaOrRateLimit ? 'quota_exhausted' : 'server_error';
  err.offerQuotaFallback = sawQuotaOrRateLimit;
  err.attempts = attempts;
  throw err;
}

export async function testProviderConnection(
  provider: AIProviderId
): Promise<{
  ok: boolean;
  latencyMs: number;
  model: string;
  message: string;
  errorClass?: ClassifiedErrorKind;
  offerQuotaFallback?: boolean;
}> {
  const conf = currentSettings.providers[provider];
  const started = Date.now();
  try {
    await invokeSingleProvider(provider, conf.model, {
      systemInstruction: 'Respond with the single word OK.',
      userPrompt: 'Ping',
    });
    const latencyMs = Date.now() - started;
    const st = runtimeState[provider];
    st.consecutiveFailures = 0;
    st.cooldownUntilMs = null;
    st.lastError = null;
    st.lastErrorClass = null;
    st.lastSuccessAt = new Date().toISOString();
    return {
      ok: true,
      latencyMs,
      model: conf.model,
      message: `${PROVIDER_META[provider].name} (${conf.model}) responded in ${latencyMs} ms.`,
    };
  } catch (rawErr) {
    const classified = classifyError(provider, rawErr);
    recordFailure(provider, classified);
    return {
      ok: false,
      latencyMs: Date.now() - started,
      model: conf.model,
      errorClass: classified.kind,
      offerQuotaFallback: classified.offerQuotaFallback,
      message: classified.userMessage,
    };
  }
}

export async function testTemporaryProviderConnection(params: {
  provider: AIProviderId;
  apiKey: string;
  model: string;
}): Promise<{
  ok: boolean;
  latencyMs: number;
  model: string;
  message: string;
  errorClass?: ClassifiedErrorKind;
}> {
  const trimmedKey = params.apiKey.trim();
  const safeModel = isValidModelForProvider(params.provider, params.model)
    ? params.model
    : PROVIDER_META[params.provider].models[0].id;
  if (!trimmedKey || trimmedKey.length < 10) {
    return {
      ok: false,
      latencyMs: 0,
      model: safeModel,
      errorClass: 'invalid_api_key',
      message: 'The API key is invalid. Please verify your key and try again.',
    };
  }

  const started = Date.now();
  try {
    await invokeSingleProvider(
      params.provider,
      safeModel,
      {
        systemInstruction: 'Respond with the single word OK.',
        userPrompt: 'Ping',
      },
      trimmedKey
    );
    const latencyMs = Date.now() - started;
    return {
      ok: true,
      latencyMs,
      model: safeModel,
      message: `${PROVIDER_META[params.provider].name} (${safeModel}) connection verified in ${latencyMs} ms.`,
    };
  } catch (rawErr) {
    const classified = classifyError(params.provider, rawErr, [trimmedKey]);
    return {
      ok: false,
      latencyMs: Date.now() - started,
      model: safeModel,
      errorClass: classified.kind,
      message: classified.userMessage,
    };
  }
}

/**
 * Manual, one-shot primary provider recovery check.
 * Only switches back from an active temporary provider if the primary check succeeds.
 */
export async function checkPrimaryProviderRecovery(sessionId: string): Promise<{
  ok: boolean;
  switchedBack: boolean;
  latencyMs: number;
  message: string;
  errorClass?: ClassifiedErrorKind;
}> {
  const primaryId = currentSettings.primaryProvider;
  const testRes = await testProviderConnection(primaryId);
  if (!testRes.ok) {
    return {
      ok: false,
      switchedBack: false,
      latencyMs: testRes.latencyMs,
      errorClass: testRes.errorClass,
      message: `${PROVIDER_META[primaryId].name} is still unavailable: ${testRes.message}`,
    };
  }

  const rec = getTempRecord(sessionId);
  let switchedBack = false;
  if (rec && rec.active) {
    rec.active = false;
    switchedBack = true;
    logStudioEvent('INFO', 'API_PROVIDER_SWITCHED', {
      provider: PROVIDER_META[primaryId].name,
      model: currentSettings.providers[primaryId].model,
      message: 'Primary verified healthy; switched back from temporary provider',
    });
  }

  return {
    ok: true,
    switchedBack,
    latencyMs: testRes.latencyMs,
    message: switchedBack
      ? `${PROVIDER_META[primaryId].name} is available again. Switched back to primary provider.`
      : testRes.message,
  };
}
