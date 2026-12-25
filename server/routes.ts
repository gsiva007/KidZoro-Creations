import express from 'express';
import multer from 'multer';
import path from 'node:path';
import fs from 'node:fs/promises';
import { z } from 'zod';
import { discoverTitles } from './media.ts';
import {
  generateOrRefineScript,
  modifyScriptConversationally,
  regenerateSinglePrompt,
  splitScriptIntoScenes,
} from './gemini.ts';
import {
  checkFfmpegAvailable,
  cleanupExportJobDir,
  createExportJobDir,
  renderFinalMp4,
  validateUploadExt,
} from './export.ts';
import {
  checkPrimaryProviderRecovery,
  clearTemporaryCredential,
  getProvidersOverview,
  isProviderConfigured,
  runWithProviderSession,
  setTemporaryCredential,
  testProviderConnection,
  testTemporaryProviderConnection,
  updateProviderSettings,
} from './providers.ts';
import {
  ensureSessionCookie,
  verifySessionMutationOrigin,
  type SessionRequest,
} from './session.ts';
import { generateSpeechWav, listTtsVoices, type TtsVoiceName } from './tts.ts';
import { logStudioEvent } from '../shared/logger.ts';
import type { AspectRatio, ExportQuality, PresenterPipConfig } from '../shared/types.ts';

const router = express.Router();

// Scope every API request with an opaque HttpOnly session ID via AsyncLocalStorage
router.use(ensureSessionCookie);
router.use((req, _res, next) => {
  const sid = (req as SessionRequest).kzSessionId || '';
  if (sid) {
    runWithProviderSession(sid, () => next());
    return;
  }
  next();
});

const categorySchema = z.enum(['anime', 'movies', 'web_series', 'k_drama']);
const providerIdSchema = z.enum(['gemini', 'openai', 'claude']);
const sourceSchema = z.enum([
  'jikan',
  'anilist',
  'itunes',
  'tvmaze',
  'imdb_suggest',
  'gemini_search',
  'manual',
]);
const compositionSchema = z.enum([
  'presenter_on_camera',
  'presenter_split',
  'cinematic_cutaway',
  'presenter_reaction',
]);

const mediaItemSchema = z.object({
  id: z.string().min(1).max(160),
  externalId: z.string().max(120),
  canonicalKey: z.string().max(160).optional(),
  malId: z.number().int().optional(),
  category: categorySchema,
  source: sourceSchema,
  title: z.string().min(1).max(240),
  originalTitle: z.string().max(240).optional(),
  releaseYear: z.string().max(20),
  rating: z.number().nullable(),
  overview: z.string().max(5000),
  popularity: z.number().nullable(),
  popularityLabel: z.string().max(160).optional(),
  posterUrl: z.string().max(1000).nullable(),
  backdropUrl: z.string().max(1000).nullable(),
  genres: z.array(z.string().max(60)).max(10),
  episodesOrRuntime: z.string().max(80).optional(),
  status: z.string().max(80).optional(),
  sourceUrl: z.string().max(1000).optional(),
  verified: z.boolean().optional(),
});

const reviewSettingsSchema = z.object({
  duration: z.union([z.literal(2), z.literal(2.5), z.literal(3)]),
  language: z.enum(['English', 'Tamil', 'Tanglish']),
  scriptStyle: z.enum([
    'Entertaining explanation',
    'Honest and balanced review',
    'Cinematic narration',
    'Emotional storytelling',
    'Humorous review',
    'Detailed analysis',
    'Engaging storytelling',
    'Professional review',
    'Entertaining and humorous',
  ]),
  narrationStyle: z.enum([
    'Energetic',
    'Natural conversational',
    'Dramatic',
    'Professional',
    'Storytelling',
  ]),
  aspectRatio: z.enum(['9:16', '16:9', '1:1']),
  geminiWorkflow: z.enum(['veo_3_1', 'veo_2', 'custom_10s']).optional(),
  clipDurationSeconds: z.number().int().min(4).max(10).optional(),
  includeHostTemplate: z.boolean().optional(),
  spoilerFree: z.boolean(),
  includePersonalOpinion: z.boolean(),
  focusStoryAndCharacters: z.boolean(),
  focusAnimationAndVisuals: z.boolean(),
  focusActingAndPerformances: z.boolean(),
  focusStrengthsAndWeaknesses: z.boolean(),
  customInstructions: z.string().max(2000),
});

let cachedFfmpegAvailable: boolean | null = null;

router.get('/status', async (_req, res) => {
  if (cachedFfmpegAvailable === null) {
    cachedFfmpegAvailable = await checkFfmpegAvailable();
  }
  res.json({
    geminiConfigured: isProviderConfigured('gemini'),
    openaiConfigured: isProviderConfigured('openai'),
    claudeConfigured: isProviderConfigured('claude'),
    jikanAvailable: true,
    anilistAvailable: true,
    itunesAvailable: true,
    tvmazeAvailable: true,
    ffmpegAvailable: cachedFfmpegAvailable,
    firebaseConfigured: true,
  });
});

// Multi-AI Provider Manager routes
router.get('/providers', (req, res) => {
  const sid = (req as SessionRequest).kzSessionId || null;
  res.json(getProvidersOverview(sid));
});

const providerUpdateSchema = z.object({
  primaryProvider: providerIdSchema.optional(),
  priority: z.array(providerIdSchema).min(1).max(3).optional(),
  autoFallback: z.boolean().optional(),
  providers: z
    .object({
      gemini: z.object({ enabled: z.boolean(), model: z.string().min(1).max(80) }).optional(),
      openai: z.object({ enabled: z.boolean(), model: z.string().min(1).max(80) }).optional(),
      claude: z.object({ enabled: z.boolean(), model: z.string().min(1).max(80) }).optional(),
    })
    .optional(),
  taskProviders: z
    .object({
      script_generation: z.union([providerIdSchema, z.literal('auto')]).optional(),
      script_modification: z.union([providerIdSchema, z.literal('auto')]).optional(),
      script_improvement: z.union([providerIdSchema, z.literal('auto')]).optional(),
      scene_breakdown: z.union([providerIdSchema, z.literal('auto')]).optional(),
      video_prompt_generation: z.union([providerIdSchema, z.literal('auto')]).optional(),
    })
    .optional(),
});

router.put('/providers', (req, res) => {
  const parsed = providerUpdateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid provider settings.', details: parsed.error.flatten() });
    return;
  }
  const sid = (req as SessionRequest).kzSessionId || null;
  updateProviderSettings(parsed.data as Parameters<typeof updateProviderSettings>[0]);
  res.json(getProvidersOverview(sid));
});

router.post('/providers/test', async (req, res) => {
  const parsed = z.object({ provider: providerIdSchema }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid provider ID.' });
    return;
  }
  const sid = (req as SessionRequest).kzSessionId || null;
  const result = await testProviderConnection(parsed.data.provider);
  res.json({ result, overview: getProvidersOverview(sid) });
});

const tempProviderSchema = z.object({
  provider: providerIdSchema,
  apiKey: z.string().min(10).max(300),
  model: z.string().min(1).max(80),
  activate: z.boolean().optional(),
});

// Test a temporary alternative API key without persisting it
router.post('/providers/temp/test', verifySessionMutationOrigin, async (req, res) => {
  const parsed = tempProviderSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'The API key is invalid. Please verify your key and try again.' });
    return;
  }
  const result = await testTemporaryProviderConnection(parsed.data);
  res.json({ result });
});

// Store a temporary alternative API key strictly inside this backend session (never disk/DB/frontend)
router.post('/providers/temp', verifySessionMutationOrigin, (req, res) => {
  const parsed = tempProviderSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please select a provider, model, and valid API key.' });
    return;
  }
  const sid = (req as SessionRequest).kzSessionId;
  if (!sid) {
    res.status(400).json({ error: 'Session unavailable. Please refresh and try again.' });
    return;
  }
  try {
    const temp = setTemporaryCredential(sid, parsed.data);
    res.json({ temporaryProvider: temp, overview: getProvidersOverview(sid) });
  } catch (err) {
    const pe = err as Error & { status?: number; kind?: string; userMessage?: string };
    res.status(pe.status || 400).json({
      code: (pe.kind || 'INVALID_API_KEY').toUpperCase(),
      error: pe.userMessage || pe.message,
    });
  }
});

// Remove this session's temporary alternative API key
router.delete('/providers/temp', verifySessionMutationOrigin, (req, res) => {
  const sid = (req as SessionRequest).kzSessionId;
  if (!sid) {
    res.status(400).json({ error: 'Session unavailable.' });
    return;
  }
  const removed = clearTemporaryCredential(sid);
  res.json({ removed, overview: getProvidersOverview(sid) });
});

// Manual one-shot primary provider recovery verification (never polls automatically)
router.post('/providers/primary/check', verifySessionMutationOrigin, async (req, res) => {
  const sid = (req as SessionRequest).kzSessionId || '';
  const result = await checkPrimaryProviderRecovery(sid);
  res.json({ result, overview: getProvidersOverview(sid || null) });
});

// Unified Free Public Discovery routes (NO mandatory API keys)
const discoveryBodySchema = z.object({
  query: z.string().max(120).optional(),
  refresh: z.boolean().optional(),
  simulatePrimaryFailure: z.boolean().optional(),
  excludeIds: z.array(z.string().max(160)).max(500).optional(),
  excludeTitles: z.array(z.string().max(260)).max(500).optional(),
});

router.post('/discovery/:category', async (req, res) => {
  const parsedCat = categorySchema.safeParse(req.params.category);
  if (!parsedCat.success) {
    res.status(400).json({ error: 'Invalid content category.' });
    return;
  }
  const parsedBody = discoveryBodySchema.safeParse(req.body || {});
  if (!parsedBody.success) {
    res.status(400).json({ error: 'Invalid discovery request parameters.' });
    return;
  }
  try {
    const data = await discoverTitles({
      category: parsedCat.data,
      query: parsedBody.data.query || '',
      forceRefresh: Boolean(parsedBody.data.refresh),
      simulatePrimaryFailure: Boolean(parsedBody.data.simulatePrimaryFailure),
      excludeIds: parsedBody.data.excludeIds || [],
      excludeTitles: parsedBody.data.excludeTitles || [],
    });
    res.json(data);
  } catch (error) {
    const err = error as Error & { status?: number; code?: string; attempts?: unknown };
    res.status(err.status || 502).json({
      code: err.code || 'DISCOVERY_ERROR',
      error: err.message || 'Unable to fetch popular titles.',
      attempts: err.attempts,
    });
  }
});

router.get('/trending/:category', async (req, res) => {
  const parsed = categorySchema.safeParse(req.params.category);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid content category.' });
    return;
  }
  const q = typeof req.query.q === 'string' ? req.query.q.slice(0, 120) : '';
  const refresh = req.query.refresh === '1' || req.query.refresh === 'true';
  const excludeIds =
    typeof req.query.excludeIds === 'string'
      ? req.query.excludeIds.split(',').map((s) => s.trim()).filter(Boolean).slice(0, 200)
      : [];
  const excludeTitles =
    typeof req.query.excludeTitles === 'string'
      ? req.query.excludeTitles.split(',').map((s) => s.trim()).filter(Boolean).slice(0, 200)
      : [];

  try {
    const data = await discoverTitles({
      category: parsed.data,
      query: q,
      forceRefresh: refresh,
      excludeIds,
      excludeTitles,
    });
    res.json(data);
  } catch (error) {
    const err = error as Error & { status?: number; code?: string; attempts?: unknown };
    res.status(err.status || 502).json({
      code: err.code || 'DISCOVERY_ERROR',
      error: err.message || 'Unable to fetch popular titles.',
      attempts: err.attempts,
    });
  }
});

// Script generation & refinement
router.post('/ai/script', async (req, res) => {
  const schema = z.object({
    media: mediaItemSchema,
    settings: reviewSettingsSchema,
    action: z.enum(['generate', 'regenerate', 'improve', 'engaging', 'natural', 'shorten', 'expand']),
    currentScript: z.string().max(40000).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid script generation request.' });
    return;
  }
  const scriptStartedAt = Date.now();
  logStudioEvent('INFO', 'SCRIPT_GENERATION_STARTED', {
    title: parsed.data.media.title,
    category: parsed.data.media.category,
    language: parsed.data.settings.language,
    action: parsed.data.action,
    status: 'pending',
  });
  try {
    const result = await generateOrRefineScript(parsed.data);
    logStudioEvent('SUCCESS', 'SCRIPT_GENERATED', {
      title: parsed.data.media.title,
      category: parsed.data.media.category,
      language: parsed.data.settings.language,
      provider: result.meta.provider,
      model: result.meta.model,
      durationMs: Date.now() - scriptStartedAt,
      wordCount: result.wordCount,
      status: 'ok',
    });
    res.json(result);
  } catch (error) {
    const err = error as Error & {
      status?: number;
      code?: string;
      errorClass?: string;
      offerQuotaFallback?: boolean;
    };
    logStudioEvent('ERROR', 'SCRIPT_GENERATION_FAILED', {
      title: parsed.data.media.title,
      category: parsed.data.media.category,
      code: err.errorClass || err.code || err.status || 502,
      durationMs: Date.now() - scriptStartedAt,
      status: 'failed',
      message: err.message,
    });
    res.status(err.status || 502).json({
      code: err.code || 'AI_ERROR',
      errorClass: err.errorClass,
      offerQuotaFallback: Boolean(err.offerQuotaFallback),
      error: err.message,
    });
  }
});

// Conversational targeted script modification
router.post('/ai/script-modify', async (req, res) => {
  const schema = z.object({
    media: mediaItemSchema,
    settings: reviewSettingsSchema,
    currentScript: z.string().min(10).max(40000),
    instruction: z.string().min(3).max(1500),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please provide a valid modification instruction.' });
    return;
  }
  try {
    const result = await modifyScriptConversationally(parsed.data);
    res.json(result);
  } catch (error) {
    const err = error as Error & {
      status?: number;
      code?: string;
      errorClass?: string;
      offerQuotaFallback?: boolean;
    };
    res.status(err.status || 502).json({
      code: err.code || 'AI_ERROR',
      errorClass: err.errorClass,
      offerQuotaFallback: Boolean(err.offerQuotaFallback),
      error: err.message,
    });
  }
});

const presenterProfileSchema = z
  .object({
    name: z.string().max(80).optional(),
    characterDescription: z.string().max(1200).optional(),
    appearance: z.string().max(1200).optional(),
    signatureOutfit: z.string().max(1000).optional(),
    personalityStyle: z.string().max(1000).optional(),
    studioEnvironment: z.string().max(1200).optional(),
    cameraFraming: z.string().max(800).optional(),
    voiceProfile: z.string().max(1000).optional(),
    consistencyInstructions: z.string().max(1500).optional(),
    additionalInstructions: z.string().max(1500).optional(),
  })
  .optional();

const presenterPositionSchema = z
  .enum(['top_right', 'top_left', 'bottom_right', 'bottom_left'])
  .optional();

// Scene splitting (enforces 12 / 15 / 18 dual-layer PiP scenes strictly after approval)
router.post('/ai/scenes', async (req, res) => {
  const schema = z.object({
    projectId: z.string().min(1).max(128),
    media: mediaItemSchema,
    settings: reviewSettingsSchema,
    approvedScript: z.string().min(20).max(40000),
    scriptApproved: z.literal(true),
    hasPresenterPhotos: z.boolean().optional(),
    presenterPhotoCount: z.number().int().min(0).max(4).optional(),
    presenterProfile: presenterProfileSchema,
    presenterPosition: presenterPositionSchema,
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: 'Script must be explicitly approved before generating scene prompts.',
    });
    return;
  }
  try {
    const result = await splitScriptIntoScenes(parsed.data);
    res.json(result);
  } catch (error) {
    const err = error as Error & {
      status?: number;
      code?: string;
      errorClass?: string;
      offerQuotaFallback?: boolean;
    };
    res.status(err.status || 502).json({
      code: err.code || 'AI_ERROR',
      errorClass: err.errorClass,
      offerQuotaFallback: Boolean(err.offerQuotaFallback),
      error: err.message,
    });
  }
});

// Single scene prompt regeneration
router.post('/ai/scene-regenerate', async (req, res) => {
  const schema = z.object({
    media: mediaItemSchema,
    settings: reviewSettingsSchema,
    hasPresenterPhotos: z.boolean().optional(),
    presenterPhotoCount: z.number().int().min(0).max(4).optional(),
    presenterProfile: presenterProfileSchema,
    presenterPosition: presenterPositionSchema,
    scene: z.object({
      id: z.string(),
      projectId: z.string(),
      sceneNumber: z.number().int().min(1).max(60),
      startTime: z.number(),
      endTime: z.number(),
      duration: z.number(),
      title: z.string().max(160),
      narration: z.string().max(2000),
      visualDescription: z.string().max(2000),
      characterAppearance: z.string().max(1200),
      environment: z.string().max(1200),
      cameraAngle: z.string().max(400),
      cameraMovement: z.string().max(400),
      lighting: z.string().max(600),
      atmosphere: z.string().max(600),
      actionAndAnimation: z.string().max(1200),
      videoPrompt: z.string().max(6000),
      cinematicPrompt: z.string().max(4000).optional(),
      presenterPrompt: z.string().max(4000).optional(),
      transition: z.string().max(400),
      compositionMode: compositionSchema.optional(),
      presenterRequired: z.boolean().optional(),
      presenterExpression: z.string().max(400).optional(),
      expressionStart: z.string().max(400).optional(),
      expressionMid: z.string().max(400).optional(),
      expressionEnd: z.string().max(400).optional(),
      eyeAndHeadMovement: z.string().max(400).optional(),
      speakingIntensity: z.string().max(300).optional(),
      sceneObjective: z.string().max(400).optional(),
      presenterGesture: z.string().max(400).optional(),
      presenterPosition: presenterPositionSchema,
      musicDirection: z.string().max(400).optional(),
      audioDirection: z.string().max(500).optional(),
      promptMarkedGenerated: z.boolean(),
      uploadedVideoReference: z.any(),
      presenterClipReference: z.any().optional(),
      sceneAudioReference: z.any().optional(),
      status: z.enum(['Waiting for upload', 'Uploaded', 'Ready']),
    }),
    prevTitle: z.string().max(160).optional(),
    nextTitle: z.string().max(160).optional(),
    prevSceneContext: z.string().max(500).optional(),
    projectId: z.string().max(128).optional(),
    approvedScript: z.string().max(40000).optional(),
    visualStyle: z.string().max(160).optional(),
    includeHostTemplate: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid scene regeneration request.' });
    return;
  }
  const projectId = parsed.data.projectId || parsed.data.scene.projectId;
  const sceneNumber = parsed.data.scene.sceneNumber;
  const startedAt = Date.now();
  logStudioEvent('INFO', 'SCENE_PROMPT_GENERATION_STARTED', {
    projectId,
    sceneNumber,
    status: 'pending',
  });
  try {
    const result = await regenerateSinglePrompt(parsed.data);
    logStudioEvent('SUCCESS', 'SCENE_PROMPT_GENERATED', {
      projectId,
      sceneNumber,
      provider: result.meta.provider,
      model: result.meta.model,
      durationMs: Date.now() - startedAt,
      status: 'ok',
    });
    res.json(result);
  } catch (error) {
    const err = error as Error & {
      status?: number;
      code?: string;
      errorClass?: string;
      offerQuotaFallback?: boolean;
    };
    logStudioEvent('ERROR', 'SCENE_PROMPT_GENERATION_FAILED', {
      projectId,
      sceneNumber,
      code: err.errorClass || err.code || err.status || 502,
      durationMs: Date.now() - startedAt,
      status: 'failed',
      message: err.message,
    });
    res.status(err.status || 502).json({
      code: err.code || 'AI_ERROR',
      errorClass: err.errorClass,
      offerQuotaFallback: Boolean(err.offerQuotaFallback),
      error: err.message,
    });
  }
});

// ─── Native Tamil / Multi-Language TTS Generation (Gemini 3.8 TTS v1beta) ────
router.get('/ai/tts/voices', (_req, res) => {
  res.json({ voices: listTtsVoices() });
});

router.post('/ai/tts', async (req, res) => {
  const schema = z.object({
    text: z.string().min(3).max(12000),
    language: z.enum(['Tamil', 'Tanglish', 'English']).default('Tanglish'),
    voice: z.enum(['Charon', 'Fenrir', 'Puck', 'Kore', 'Zephyr']).default('Charon'),
    style: z.string().max(300).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please provide valid narration text for voice generation.' });
    return;
  }
  try {
    const result = await generateSpeechWav({
      text: parsed.data.text,
      language: parsed.data.language,
      voice: parsed.data.voice as TtsVoiceName,
      style: parsed.data.style,
    });
    res.setHeader('Content-Type', result.mimeType || 'audio/wav');
    res.setHeader('Content-Length', String(result.wavBuffer.length));
    res.setHeader('X-Audio-Provider', 'gemini');
    res.setHeader('X-Audio-Model', result.model);
    res.setHeader('X-Audio-Voice', result.voice);
    res.setHeader('X-Audio-Language', result.languageCode);
    res.end(result.wavBuffer);
  } catch (error) {
    const err = error as Error & { status?: number; code?: string };
    res.status(err.status || 502).json({
      code: err.code || 'TTS_ERROR',
      error: err.message || 'Unable to generate narration voice audio.',
    });
  }
});

// ─── Server-Side FFmpeg MP4 Export & Verification ─────────────────────────────
const renderJobStorage = multer.diskStorage({
  destination: (req, _file, cb) => {
    const jobDir = (req as express.Request & { _exportJobDir?: string })._exportJobDir;
    if (!jobDir) {
      cb(new Error('Export workspace not initialized.'), '');
      return;
    }
    cb(null, jobDir);
  },
  filename: (req, file, cb) => {
    const reqAny = req as express.Request & { _fileCounter?: number };
    reqAny._fileCounter = (reqAny._fileCounter || 0) + 1;
    const rawExt = path.extname(file.originalname || '').toLowerCase().replace(/[^a-z0-9.]/g, '');
    const safeExt =
      rawExt || (file.fieldname === 'clips' || file.fieldname === 'presenterClips' ? '.mp4' : '.wav');
    cb(null, `${file.fieldname}_${String(reqAny._fileCounter).padStart(2, '0')}${safeExt}`);
  },
});

const uploadRenderMiddleware = multer({
  storage: renderJobStorage,
  limits: {
    fileSize: 200 * 1024 * 1024, // 200 MB per uploaded clip/audio
    files: 62,
  },
  fileFilter: (_req, file, cb) => {
    if (file.fieldname === 'clips' || file.fieldname === 'presenterClips') {
      if (!validateUploadExt(file.originalname, 'video')) {
        cb(new Error(`Unsupported video format: ${file.originalname}. Use MP4, MOV, or WebM.`));
        return;
      }
      cb(null, true);
      return;
    }
    if (file.fieldname === 'narration' || file.fieldname === 'music') {
      if (!validateUploadExt(file.originalname, 'audio')) {
        cb(new Error(`Unsupported audio format: ${file.originalname}. Use MP3, WAV, M4A, AAC, or OGG.`));
        return;
      }
      cb(null, true);
      return;
    }
    cb(new Error(`Unexpected upload field: ${file.fieldname}`));
  },
}).fields([
  { name: 'clips', maxCount: 30 },
  { name: 'presenterClips', maxCount: 30 },
  { name: 'narration', maxCount: 1 },
  { name: 'music', maxCount: 1 },
]);

const renderOptionsSchema = z.object({
  projectId: z.string().max(128).optional(),
  expectedSceneCount: z.number().int().min(1).max(30).optional(),
  allPromptsApproved: z.boolean().optional(),
  aspectRatio: z.enum(['9:16', '16:9', '1:1']).default('16:9'),
  quality: z.enum(['standard', 'high']).default('high'),
  frameRate: z.union([z.literal(24), z.literal(30), z.literal(60)]).default(30),
  fadeInSec: z.number().min(0).max(5).default(0.5),
  fadeOutSec: z.number().min(0).max(5).default(1.0),
  muteClipAudio: z.boolean().default(false),
  narrationVolume: z.number().min(0).max(2).default(1.0),
  musicVolume: z.number().min(0).max(1.5).default(0.14),
  pip: z
    .object({
      enabled: z.boolean().default(true),
      layoutMode: z.enum(['split_30_70', 'pip_corner']).default('split_30_70'),
      position: z.enum(['top_right', 'top_left', 'bottom_right', 'bottom_left']).default('top_left'),
      sizePercent: z.number().min(15).max(35).default(30),
      roundedCorners: z.boolean().default(false),
      borderEnabled: z.boolean().default(true),
      marginPx: z.number().min(0).max(96).default(0),
    })
    .optional(),
  clipMeta: z
    .array(
      z.object({
        trim10s: z.boolean().optional(),
        muted: z.boolean().optional(),
        presenterClipIndex: z.number().int().min(0).max(29).nullable().optional(),
        presenterMuted: z.boolean().optional(),
      })
    )
    .optional(),
});

router.post('/export/render', async (req, res) => {
  const { dir: jobDir } = await createExportJobDir();
  (req as express.Request & { _exportJobDir?: string })._exportJobDir = jobDir;

  let cleaned = false;
  const cleanup = async () => {
    if (cleaned) return;
    cleaned = true;
    await cleanupExportJobDir(jobDir);
  };

  uploadRenderMiddleware(req, res, async (uploadErr) => {
    if (uploadErr) {
      await cleanup();
      res.status(400).json({
        code: 'UPLOAD_VALIDATION_ERROR',
        error: uploadErr instanceof Error ? uploadErr.message : 'Invalid upload payload.',
      });
      return;
    }

    try {
      const hasFfmpeg = await checkFfmpegAvailable();
      if (!hasFfmpeg) {
        await cleanup();
        res.status(503).json({
          code: 'FFMPEG_UNAVAILABLE',
          error: 'Server-side FFmpeg is not available on this host.',
        });
        return;
      }

      const files = (req.files || {}) as Record<string, Express.Multer.File[]>;
      const clipFiles = files.clips || [];
      const presenterClipFiles = files.presenterClips || [];
      if (clipFiles.length === 0) {
        await cleanup();
        res.status(400).json({
          code: 'NO_CLIPS',
          error: 'Upload at least one main cinematic video clip before exporting.',
        });
        return;
      }

      let rawOpts: unknown = {};
      if (typeof req.body?.options === 'string') {
        rawOpts = JSON.parse(req.body.options);
      }
      const parsedOpts = renderOptionsSchema.safeParse(rawOpts);
      if (!parsedOpts.success) {
        await cleanup();
        res.status(400).json({ code: 'INVALID_OPTIONS', error: 'Invalid export options.' });
        return;
      }
      const opts = parsedOpts.data;
      const mergeProjectId = opts.projectId || undefined;
      const mergeStartedAt = Date.now();

      if (opts.allPromptsApproved === false) {
        logStudioEvent('WARNING', 'VIDEO_MERGE_FAILED', {
          projectId: mergeProjectId,
          code: 'PROMPTS_INCOMPLETE',
          status: 'failed',
          message: 'All scene prompts must be approved before merging.',
        });
        await cleanup();
        res.status(400).json({
          code: 'PROMPTS_INCOMPLETE',
          error: 'All scene prompts must be approved in Prompt Studio before merging videos.',
        });
        return;
      }

      if (
        typeof opts.expectedSceneCount === 'number' &&
        clipFiles.length < opts.expectedSceneCount
      ) {
        logStudioEvent('WARNING', 'VIDEO_MERGE_FAILED', {
          projectId: mergeProjectId,
          count: clipFiles.length,
          code: 'MISSING_CLIPS',
          status: 'failed',
          message: `Expected ${opts.expectedSceneCount} clips, received ${clipFiles.length}.`,
        });
        await cleanup();
        res.status(400).json({
          code: 'MISSING_CLIPS',
          error: `Every required scene needs a video clip (${clipFiles.length}/${opts.expectedSceneCount} uploaded).`,
        });
        return;
      }

      const clipSpecs = clipFiles.map((file, idx) => {
        const meta = opts.clipMeta?.[idx];
        const pipIdx = meta?.presenterClipIndex;
        const pipFile =
          typeof pipIdx === 'number' && pipIdx >= 0 && pipIdx < presenterClipFiles.length
            ? presenterClipFiles[pipIdx]
            : undefined;
        return {
          filePath: file.path,
          trim10s: Boolean(meta?.trim10s),
          muted: Boolean(meta?.muted),
          presenterFilePath: pipFile?.path,
          presenterMuted: Boolean(meta?.presenterMuted),
        };
      });

      const narrFile = files.narration?.[0];
      const musicFile = files.music?.[0];

      logStudioEvent('INFO', 'VIDEO_MERGE_STARTED', {
        projectId: mergeProjectId,
        count: clipFiles.length,
        aspectRatio: opts.aspectRatio,
        hasMusic: Boolean(musicFile),
        status: 'pending',
      });

      const { outputPath, probe } = await renderFinalMp4(jobDir, {
        clips: clipSpecs,
        narration: narrFile ? { filePath: narrFile.path, volume: opts.narrationVolume } : undefined,
        music: musicFile ? { filePath: musicFile.path, volume: opts.musicVolume } : undefined,
        aspectRatio: opts.aspectRatio as AspectRatio,
        quality: opts.quality as ExportQuality,
        frameRate: opts.frameRate,
        fadeInSec: opts.fadeInSec,
        fadeOutSec: opts.fadeOutSec,
        muteClipAudio: opts.muteClipAudio,
        pip: opts.pip as PresenterPipConfig | undefined,
      });

      logStudioEvent('SUCCESS', 'VIDEO_MERGED', {
        projectId: mergeProjectId,
        count: clipFiles.length,
        fileSize: probe.fileSize,
        videoDurationSec: probe.duration,
        resolution: `${probe.width}x${probe.height}`,
        durationMs: Date.now() - mergeStartedAt,
        status: 'ok',
      });

      res.setHeader('Content-Type', 'video/mp4');
      res.setHeader('Content-Length', String(probe.fileSize));
      res.setHeader('X-Export-Duration', String(probe.duration));
      res.setHeader('X-Export-Width', String(probe.width));
      res.setHeader('X-Export-Height', String(probe.height));
      res.setHeader('X-Export-Video-Codec', probe.videoCodec);
      res.setHeader('X-Export-Audio-Codec', probe.audioCodec);
      res.setHeader('X-Export-Verified', 'true');
      res.setHeader('Content-Disposition', 'attachment; filename="kidzoro-review.mp4"');

      const buffer = await fs.readFile(outputPath);
      res.end(buffer);
    } catch (renderErr) {
      const msg = renderErr instanceof Error ? renderErr.message : 'FFmpeg rendering failed.';
      logStudioEvent('ERROR', 'VIDEO_MERGE_FAILED', {
        code: 'EXPORT_RENDER_FAILED',
        status: 'failed',
        message: msg,
      });
      res.status(500).json({
        code: 'EXPORT_RENDER_FAILED',
        error: msg,
      });
    } finally {
      await cleanup();
    }
  });
});

export default router;
