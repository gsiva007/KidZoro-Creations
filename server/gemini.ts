import { executeWithFallback } from './providers.ts';
import {
  DEFAULT_PRESENTER_PROFILE,
  getExpectedSceneCount,
  getRecommendedComposition,
  resolveClipDuration,
  resolveSceneHostPresence,
  resolveWorkflowSpec,
  type AIResultMeta,
  type CompositionMode,
  type MediaItem,
  type PresenterPosition,
  type PresenterProfileConfig,
  type ReviewSettings,
  type Scene,
} from '../shared/types.ts';

export type ScriptAction =
  | 'generate'
  | 'regenerate'
  | 'improve'
  | 'engaging'
  | 'natural'
  | 'shorten'
  | 'expand';

function getWordTarget(duration: ReviewSettings['duration'], language: ReviewSettings['language']): string {
  if (language === 'English') {
    if (duration === 2) return '270–315 spoken words (~120s natural reviewer pace)';
    if (duration === 2.5) return '330–380 spoken words (~150s natural reviewer pace)';
    return '385–440 spoken words (~180s natural reviewer pace)';
  }
  if (language === 'Tamil') {
    if (duration === 2) return '240–280 natural spoken Tamil words (~120s speaking duration)';
    if (duration === 2.5) return '285–335 natural spoken Tamil words (~150s speaking duration)';
    return '335–385 natural spoken Tamil words (~180s speaking duration)';
  }
  if (duration === 2) return '250–295 natural Tanglish words (spoken Tamil in Roman letters mixed with English)';
  if (duration === 2.5) return '300–355 natural Tanglish words (~150s)';
  return '355–415 natural Tanglish words (~180s)';
}

function buildFocusList(settings: ReviewSettings): string {
  const focus: string[] = [];
  if (settings.focusStoryAndCharacters) focus.push('story and characters');
  if (settings.focusAnimationAndVisuals) focus.push('animation/cinematography and visuals');
  if (settings.focusActingAndPerformances) focus.push('acting/voice performances');
  if (settings.focusStrengthsAndWeaknesses) focus.push('strengths and weaknesses');
  if (settings.includePersonalOpinion) focus.push('honest personal creator opinion');
  return focus.length > 0 ? focus.join(', ') : 'balanced overall review';
}

function inferGenreGuidance(media: MediaItem): string {
  const g = media.genres.map((x) => x.toLowerCase()).join(' ');
  const tips: string[] = [];
  if (/action|adventure|martial|superhero|sci-fi|mecha/.test(g)) {
    tips.push('Focus strongly on action choreography, pacing, stakes, and visual spectacle.');
  }
  if (/thriller|mystery|psychological|suspense|crime/.test(g)) {
    tips.push('Focus strongly on suspense, mind games, tension building, and tight storytelling.');
  }
  if (/romance|melodrama|slice of life|drama/.test(g)) {
    tips.push('Focus strongly on character chemistry, emotional payoff, dialogue nuance, and music.');
  }
  if (/comedy|sitcom|parody/.test(g)) {
    tips.push('Focus strongly on comic timing, character interactions, and genuinely fun moments.');
  }
  if (/horror|supernatural/.test(g)) {
    tips.push('Focus strongly on dread, atmosphere, sound design, and eerie pacing.');
  }
  if (media.category === 'k_drama') {
    tips.push('Highlight performances, episode pacing, emotional resonance, and OST mood naturally.');
  }
  if (tips.length === 0) {
    tips.push('Adapt structure naturally to the title’s tone, genre, and core audience appeal.');
  }
  return tips.join(' ');
}

function buildSystemInstruction(settings: ReviewSettings): string {
  return [
    'You are the lead scriptwriter for KidZoro Creations, writing an original, dynamic presenter-led entertainment review delivered by the KidZoro Host.',
    'Write pure spoken voice-over paragraphs — NO stage directions like [Cut to], NO timestamps, NO markdown headers, NO bullet lists, and NO emoji.',
    'CRITICAL DYNAMIC & FACTUALITY RULES:',
    '- Adapt strictly to the SELECTED TITLE and its real metadata. Never copy hardcoded stories, unrelated titles, or invented characters.',
    '- Never invent character names, plot twists, ratings, awards, release dates, or fake personal experiences.',
    '- Separate factual context from subjective creator opinions clearly.',
    '- Do NOT force filler words just to pad duration. Prioritize crisp, captivating spoken flow.',
    settings.spoilerFree
      ? '- STRICT SPOILER-FREE: Do NOT reveal major twists, deaths, endings, or late-story surprises.'
      : '- Spoilers allowed where helpful to explain narrative impact.',
    `- Language: ${settings.language}.`,
    settings.language === 'Tamil'
      ? [
          '- GENERATE ORIGINAL SPOKEN TAMIL DIRECTLY (Unicode Tamil script — தமிழ்) — NEVER translate from English word-for-word and NEVER write English sentences.',
          '- Use natural, charming, respectful spoken Tamil used by top Tamil entertainment reviewers.',
          '- Use respectful audience address naturally: "நீங்க", "உங்களுக்கு", "உங்ககிட்ட", "நம்ம", "பாருங்க", "அப்படின்னா", "என்ன நடக்குதுன்னு தெரியுமா?" (vary phrasing naturally — never repeat filler phrases).',
          '- AVOID: English sentences with a few Tamil words inserted, robotic word-for-word translations, overly literary/formal Tamil, excessive slang, repeated filler phrases, "மச்சி", "உன்கிட்ட", or any disrespectful audience address.',
          '- Allowed occasional English terms INSIDE Tamil sentences only where natural: Plot twist, Character development, Psychological thriller, Animation quality, Background score, Climax, plus real movie/anime/series titles and character names. Every complete sentence MUST still be Tamil.',
          '- Style reference for TONE ONLY (never copy these exact lines — write completely original content for the selected title):',
          '  "ஒரு சாதாரண மனிதருக்கு அசாதாரணமான ஒரு Power கிடைச்சா என்ன நடக்கும்? ஆரம்பத்துல எல்லாமே நல்லதுக்காகத்தான் பயன்படுத்தணும்னு நினைப்பாங்க. ஆனா அந்த Power கொஞ்சம் கொஞ்சமா அவங்களோட எண்ணத்தையே மாற்ற ஆரம்பிச்சா? அங்கதான் கதையோட உண்மையான சுவாரஸ்யம் ஆரம்பிக்குது."',
        ].join('\n')
      : settings.language === 'Tanglish'
      ? '- Write natural conversational Tanglish (everyday respectful spoken Tamil in clean Roman script blended naturally with English).'
      : '- Write natural, crisp, engaging spoken English suited for Indian entertainment audiences.',
  ].join('\n');
}

const TAMIL_CHAR_RE = /[\u0B80-\u0BFF]/g;
const TAMIL_WORD_RE = /[\u0B80-\u0BFF]+/g;
const LATIN_WORD_RE = /[A-Za-z]+(?:['’][A-Za-z]+)*/g;
const DISALLOWED_TAMIL_SLANG_RE = /(?:^|[\s.,!?;:"'()])(மச்சி|உன்கிட்ட)(?=$|[\s.,!?;:"'()])/u;

const ALLOWED_TAMIL_LOANWORDS = new Set([
  'plot', 'twist', 'twists', 'character', 'characters', 'development', 'psychological',
  'thriller', 'animation', 'quality', 'background', 'score', 'ost', 'bgm', 'climax',
  'cinematography', 'pacing', 'screenplay', 'direction', 'director', 'performance',
  'performances', 'acting', 'dialogue', 'dialogues', 'story', 'storytelling', 'writing',
  'world', 'building', 'sound', 'design', 'visual', 'visuals', 'effects', 'vfx', 'cgi',
  'action', 'choreography', 'drama', 'comedy', 'romance', 'horror', 'mystery', 'suspense',
  'crime', 'fantasy', 'sci', 'fi', 'anime', 'movie', 'film', 'series', 'season', 'episode',
  'episodes', 'show', 'kdrama', 'k', 'review', 'verdict', 'spoiler', 'free', 'hook', 'intro',
  'outro', 'subscribe', 'comment', 'like', 'share', 'power', 'hero', 'villain', 'protagonist',
  'antagonist', 'mind', 'game', 'games', 'emotional', 'emotion', 'chemistry', 'rating',
  'watch', 'binge', 'worth', 'netflix', 'prime', 'hotstar', 'crunchyroll', 'youtube', 'shorts',
  'reels', 'kidzoro', 'creations', 'scene', 'scenes', 'camera', 'lighting', 'editing', 'color',
  'grading', 'theme', 'themes', 'concept', 'premise', 'ending', 'finale', 'arc', 'arcs', 'cast',
  'creator', 'music', 'composer', 'voice', 'dubbing', 'tension', 'thrill', 'goosebumps', 'impact',
  'peak', 'masterpiece', 'underrated', 'overrated', 'slow', 'fast', 'tight', 'fresh', 'unique',
  'classic', 'iconic', 'brilliant', 'engaging', 'entertaining', 'intense', 'dark', 'fun',
  'comic', 'timing', 'jump', 'scare', 'scares', 'twist', 'mass', 'feel', 'good', 'vibe', 'vibes',
  'style', 'stylish', 'epic', 'stunt', 'stunts', 'fight', 'fights', 'budget', 'studio', 'tv',
  'hd', 'ai', '2d', '3d', '4k', 'ok', 'okay', 'vs', 'part', 'chapter', 'volume', 'vol',
  'korean', 'japanese', 'indian', 'hollywood', 'detective', 'police', 'captain', 'precinct',
  'squad', 'heiress', 'officer', 'army', 'syndicate', 'mafia', 'gang', 'high', 'table',
]);

function buildAllowedLatinSet(media: MediaItem): Set<string> {
  const allowed = new Set<string>(ALLOWED_TAMIL_LOANWORDS);
  const sources = [media.title, ...media.genres, media.originalTitle || ''];
  for (const src of sources) {
    const tokens = src.toLowerCase().match(/[a-z]+/g) || [];
    for (const t of tokens) {
      if (t.length >= 2) allowed.add(t);
    }
  }
  return allowed;
}

interface TamilValidationResult {
  valid: boolean;
  reason?: string;
  tamilChars: number;
  disallowedLatinChars: number;
  hasDisallowedSlang: boolean;
}

function validateTamilText(
  text: string,
  media: MediaItem,
  mode: 'script' | 'scene'
): TamilValidationResult {
  const cleaned = text.trim();
  const tamilChars = (cleaned.match(TAMIL_CHAR_RE) || []).length;
  const tamilWords = (cleaned.match(TAMIL_WORD_RE) || []).length;
  const allowed = buildAllowedLatinSet(media);
  const hasDisallowedSlang = DISALLOWED_TAMIL_SLANG_RE.test(cleaned);

  const latinWords = cleaned.match(LATIN_WORD_RE) || [];
  let disallowedLatinChars = 0;
  let disallowedLatinWordCount = 0;
  for (const w of latinWords) {
    const lower = w.toLowerCase().replace(/['’][a-z]+$/, '');
    if (lower.length <= 1 || allowed.has(lower)) continue;
    disallowedLatinChars += lower.length;
    disallowedLatinWordCount += 1;
  }

  if (!cleaned || tamilChars === 0) {
    return {
      valid: false,
      reason: 'Output contains no Tamil Unicode script.',
      tamilChars,
      disallowedLatinChars,
      hasDisallowedSlang,
    };
  }

  const minTamilChars = mode === 'script' ? 60 : 8;
  if (tamilChars < minTamilChars) {
    return {
      valid: false,
      reason: `Insufficient Tamil script (${tamilChars} Tamil characters found; expected at least ${minTamilChars}).`,
      tamilChars,
      disallowedLatinChars,
      hasDisallowedSlang,
    };
  }

  const denom = tamilChars + disallowedLatinChars;
  const tamilRatio = denom > 0 ? tamilChars / denom : 0;
  const minRatio = mode === 'script' ? 0.65 : 0.6;
  if (tamilRatio < minRatio) {
    return {
      valid: false,
      reason: `Text is too English-dominant (Tamil share ${Math.round(tamilRatio * 100)}%).`,
      tamilChars,
      disallowedLatinChars,
      hasDisallowedSlang,
    };
  }

  // Catch any standalone English sentence leaking inside Tamil script or dialogue
  const sentences = cleaned.split(/[.!?\n]+/).map((s) => s.trim()).filter(Boolean);
  for (const sentence of sentences) {
    const sTamil = (sentence.match(TAMIL_CHAR_RE) || []).length;
    const sDisallowed = (sentence.match(LATIN_WORD_RE) || []).filter((w) => {
      const lower = w.toLowerCase().replace(/['’][a-z]+$/, '');
      return lower.length > 1 && !allowed.has(lower);
    });
    if (sTamil === 0 && sDisallowed.length >= 4) {
      return {
        valid: false,
        reason: `Contains an English-only sentence: "${sentence.slice(0, 90)}"`,
        tamilChars,
        disallowedLatinChars,
        hasDisallowedSlang,
      };
    }
    if (sTamil > 0 && sTamil < 10 && sDisallowed.length >= 5) {
      return {
        valid: false,
        reason: `Contains an English-dominant sentence: "${sentence.slice(0, 90)}"`,
        tamilChars,
        disallowedLatinChars,
        hasDisallowedSlang,
      };
    }
  }

  if (mode === 'scene' && disallowedLatinWordCount > Math.max(4, tamilWords * 2)) {
    return {
      valid: false,
      reason: 'Scene dialogue contains too many English words instead of Tamil.',
      tamilChars,
      disallowedLatinChars,
      hasDisallowedSlang,
    };
  }

  if (hasDisallowedSlang) {
    return {
      valid: false,
      reason: 'Contains disallowed slang ("மச்சி" or "உன்கிட்ட"). Use respectful spoken Tamil ("நீங்க", "உங்களுக்கு", "உங்ககிட்ட", "நம்ம").',
      tamilChars,
      disallowedLatinChars,
      hasDisallowedSlang,
    };
  }

  return { valid: true, tamilChars, disallowedLatinChars, hasDisallowedSlang };
}

function createTypedError(message: string, code: string, status: number): Error & { code: string; status: number } {
  const err = new Error(message) as Error & { code: string; status: number };
  err.code = code;
  err.status = status;
  return err;
}

function parseJsonFlexible(raw: string): unknown {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const body = fenced ? fenced[1].trim() : trimmed;
  try {
    return JSON.parse(body);
  } catch {
    const arrStart = body.indexOf('[');
    const arrEnd = body.lastIndexOf(']');
    if (arrStart >= 0 && arrEnd > arrStart) {
      return JSON.parse(body.slice(arrStart, arrEnd + 1));
    }
    const objStart = body.indexOf('{');
    const objEnd = body.lastIndexOf('}');
    if (objStart >= 0 && objEnd > objStart) {
      return JSON.parse(body.slice(objStart, objEnd + 1));
    }
    throw new Error('AI response could not be parsed as valid JSON.');
  }
}

function estimateScriptStats(script: string, language: ReviewSettings['language']) {
  const wordCount = script.trim() ? script.trim().split(/\s+/).filter(Boolean).length : 0;
  const wpm = language === 'Tamil' ? 115 : language === 'Tanglish' ? 130 : 145;
  const estimatedSeconds = Math.round((wordCount / wpm) * 60);
  return { wordCount, estimatedSeconds };
}

export async function generateOrRefineScript(params: {
  media: MediaItem;
  settings: ReviewSettings;
  action: ScriptAction;
  currentScript?: string;
}): Promise<{ script: string; wordCount: number; estimatedSeconds: number; meta: AIResultMeta }> {
  const { media, settings, action, currentScript } = params;
  const task = action === 'generate' || action === 'regenerate' ? 'script_generation' : 'script_improvement';

  const actionGoal: Record<ScriptAction, string> = {
    generate: 'Write a complete, fresh, presenter-led review script.',
    regenerate: 'Write a brand-new alternative review script with a fresh hook angle and phrasing.',
    improve: 'Improve narrative flow, clarity, emotional impact, and smooth transitions without losing facts.',
    engaging: 'Punch up the opening hook, rhythm, and closing takeaway so viewers watch until the final second.',
    natural: 'Rewrite to sound genuinely human, respectful, and conversational when spoken aloud by the host.',
    shorten: 'Tighten wording and remove repetition while keeping every key insight intact.',
    expand: 'Deepen observations about storytelling, characters, visuals, sound design, and pacing grounded in verified facts.',
  };

  const userPrompt = [
    `TASK: ${actionGoal[action]}`,
    `TITLE: ${media.title} (${media.category}${media.releaseYear ? `, ${media.releaseYear}` : ''})`,
    media.overview ? `KNOWN CONTEXT: ${media.overview}` : 'KNOWN CONTEXT: Use only verified public knowledge about this title; never fabricate plot twists or names.',
    media.genres.length ? `GENRES: ${media.genres.join(', ')}` : '',
    `GENRE-ADAPTIVE DIRECTION: ${inferGenreGuidance(media)}`,
    `TARGET DURATION: ${settings.duration} minutes (${getWordTarget(settings.duration, settings.language)})`,
    `REVIEW STYLE: ${settings.scriptStyle}`,
    `NARRATION STYLE: ${settings.narrationStyle}`,
    `FOCUS AREAS: ${buildFocusList(settings)}`,
    `FORMAT: ${settings.aspectRatio}`,
    settings.language === 'Tamil'
      ? 'REQUIRED SPOKEN LANGUAGE: Tamil (தமிழ் Unicode script). Write 100% of spoken sentences in natural conversational Tamil. NEVER output English sentences, even if the known context or current draft is in English.'
      : '',
    settings.customInstructions ? `CUSTOM INSTRUCTIONS: ${settings.customInstructions}` : '',
    '',
    'FLEXIBLE STRUCTURE (adapt naturally — do not force irrelevant sections):',
    'Opening hook → Brief title introduction & story premise → Main characters & interesting developments → Themes/storytelling craft → Visuals/cinematography/animation & music/performances → Strengths & weaknesses → Honest personal opinion → Final verdict & viewer engagement.',
    '',
    currentScript && action !== 'generate' ? `CURRENT SCRIPT:\n${currentScript}` : 'Return only the spoken voice-over paragraphs.',
  ]
    .filter(Boolean)
    .join('\n');

  let lastResult = await executeWithFallback(task, {
    systemInstruction: buildSystemInstruction(settings),
    userPrompt,
  });
  let script = lastResult.text.trim();

  if (settings.language === 'Tamil') {
    let check = validateTamilText(script, media, 'script');
    let attempt = 0;
    while (!check.valid && attempt < 2) {
      attempt += 1;
      const correctivePrompt = [
        userPrompt,
        '',
        `VALIDATION CORRECTION REQUIRED (attempt ${attempt}): Your previous output failed Tamil validation: ${check.reason}`,
        'Rewrite the ENTIRE review script strictly in natural, respectful spoken Tamil Unicode (தமிழ்) using "நீங்க", "உங்களுக்கு", "உங்ககிட்ட", "நம்ம".',
        'Do NOT include any English-only sentences and do NOT use "மச்சி" or "உன்கிட்ட". Keep only natural technical terms (like Plot twist, Character development, Background score, Climax) and proper title/character names in English.',
      ].join('\n');
      lastResult = await executeWithFallback(task, {
        systemInstruction: buildSystemInstruction(settings),
        userPrompt: correctivePrompt,
      });
      script = lastResult.text.trim();
      check = validateTamilText(script, media, 'script');
    }
    if (!check.valid) {
      throw createTypedError(
        `Could not generate valid spoken Tamil script (${check.reason}). Please retry — refusing to fall back to English.`,
        'TAMIL_VALIDATION_FAILED',
        502
      );
    }
  }

  const { wordCount, estimatedSeconds } = estimateScriptStats(script, settings.language);
  return { script, wordCount, estimatedSeconds, meta: lastResult.meta };
}

export async function modifyScriptConversationally(params: {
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
  const { media, settings, currentScript, instruction } = params;

  const schema = {
    type: 'object',
    properties: {
      script: { type: 'string' },
      summary: { type: 'string' },
    },
    required: ['script', 'summary'],
  };

  const baseUserPrompt = [
    `TITLE: ${media.title} (${media.category})`,
    `LANGUAGE: ${settings.language} | TARGET DURATION: ${settings.duration} minutes`,
    settings.language === 'Tamil'
      ? 'REQUIRED SPOKEN LANGUAGE: Tamil (தமிழ் Unicode script). Keep every spoken sentence in natural respectful Tamil. Never translate into English and never use "மச்சி" or "உன்கிட்ட".'
      : '',
    `USER INSTRUCTION: "${instruction}"`,
    '',
    'CURRENT SCRIPT:',
    currentScript,
  ]
    .filter(Boolean)
    .join('\n');

  let lastResult = await executeWithFallback('script_modification', {
    systemInstruction: [
      buildSystemInstruction(settings),
      'You are performing a targeted conversational revision of an existing review script.',
      'Modify ONLY the sections relevant to the user instruction and PRESERVE all unchanged sentences and paragraphs verbatim wherever possible.',
      'Return JSON with exactly two keys: "script" (the full updated voice-over script) and "summary" (1 concise sentence explaining what changed).',
    ].join('\n'),
    userPrompt: baseUserPrompt,
    expectJson: true,
    jsonSchema: schema,
  });

  let parsed = parseJsonFlexible(lastResult.text) as { script?: string; summary?: string };
  let script = String(parsed.script || '').trim();
  if (!script) {
    throw new Error('The AI did not return an updated script. Please try a clearer instruction.');
  }

  if (settings.language === 'Tamil') {
    let check = validateTamilText(script, media, 'script');
    let attempt = 0;
    while (!check.valid && attempt < 2) {
      attempt += 1;
      lastResult = await executeWithFallback('script_modification', {
        systemInstruction: [
          buildSystemInstruction(settings),
          'Return JSON with exactly two keys: "script" and "summary".',
        ].join('\n'),
        userPrompt: [
          baseUserPrompt,
          '',
          `VALIDATION CORRECTION (attempt ${attempt}): Your previous revision failed Tamil validation: ${check.reason}`,
          'Ensure the entire "script" value is natural, respectful spoken Tamil Unicode (தமிழ்) with no English-only sentences and no "மச்சி" or "உன்கிட்ட".',
        ].join('\n'),
        expectJson: true,
        jsonSchema: schema,
      });
      parsed = parseJsonFlexible(lastResult.text) as { script?: string; summary?: string };
      script = String(parsed.script || '').trim();
      check = validateTamilText(script, media, 'script');
    }
    if (!check.valid) {
      throw createTypedError(
        `Could not preserve valid spoken Tamil during revision (${check.reason}). Refusing to fall back to English.`,
        'TAMIL_VALIDATION_FAILED',
        502
      );
    }
  }

  const summary = String(parsed.summary || 'Updated the script based on your instruction.').trim();
  const { wordCount, estimatedSeconds } = estimateScriptStats(script, settings.language);
  return { script, summary, wordCount, estimatedSeconds, meta: lastResult.meta };
}

function resolvePresenterProfile(override?: Partial<PresenterProfileConfig>): PresenterProfileConfig {
  const pick = (val: unknown, fallback: string) =>
    typeof val === 'string' ? val.trim() : fallback;
  return {
    name: typeof override?.name === 'string' ? override.name.trim() : DEFAULT_PRESENTER_PROFILE.name,
    characterDescription: pick(
      override?.characterDescription,
      DEFAULT_PRESENTER_PROFILE.characterDescription || ''
    ),
    appearance: (override?.appearance || DEFAULT_PRESENTER_PROFILE.appearance).trim(),
    signatureOutfit: (override?.signatureOutfit || DEFAULT_PRESENTER_PROFILE.signatureOutfit).trim(),
    personalityStyle: pick(
      override?.personalityStyle,
      DEFAULT_PRESENTER_PROFILE.personalityStyle || ''
    ),
    studioEnvironment: (override?.studioEnvironment || DEFAULT_PRESENTER_PROFILE.studioEnvironment).trim(),
    cameraFraming: pick(
      override?.cameraFraming,
      DEFAULT_PRESENTER_PROFILE.cameraFraming || ''
    ),
    voiceProfile: (override?.voiceProfile || DEFAULT_PRESENTER_PROFILE.voiceProfile).trim(),
    consistencyInstructions: (
      override?.consistencyInstructions || DEFAULT_PRESENTER_PROFILE.consistencyInstructions
    ).trim(),
    additionalInstructions: pick(
      override?.additionalInstructions,
      DEFAULT_PRESENTER_PROFILE.additionalInstructions || ''
    ),
  };
}

/**
 * Concise global Host Template context passed to single-scene prompt generation
 * when enabled for a project. Omits repeated full appearance/outfit paragraphs.
 */
export function buildHostTemplatePromptGuidelines(
  profile: PresenterProfileConfig,
  includeHostTemplate: boolean
): string {
  if (!includeHostTemplate) return '';
  const hostLabel = profile.name?.trim() || 'KidZoro Host';
  const parts: string[] = [];
  if (profile.characterDescription?.trim()) {
    parts.push(`Character: ${profile.characterDescription.trim()}`);
  }
  if (profile.personalityStyle?.trim()) {
    parts.push(`Personality/Style: ${profile.personalityStyle.trim()}`);
  }
  if (profile.cameraFraming?.trim()) {
    parts.push(`Framing: ${profile.cameraFraming.trim()}`);
  }
  if (profile.consistencyInstructions?.trim()) {
    parts.push(`Consistency: ${profile.consistencyInstructions.trim()}`);
  }
  if (profile.additionalInstructions?.trim()) {
    parts.push(`Extra Guidelines: ${profile.additionalInstructions.trim()}`);
  }
  if (parts.length === 0) return '';
  return `HOST TEMPLATE COMMON GUIDELINES (${hostLabel} — apply without duplicating full physical description):\n${parts.join('\n')}`;
}

function buildPresenterIdentityBlock(
  compositionMode: CompositionMode,
  hasReferencePhotos: boolean,
  profile: PresenterProfileConfig,
  photoCount = 0
): string {
  if (compositionMode === 'cinematic_cutaway') return '';
  const countLabel = photoCount > 0 ? `${photoCount} approved` : 'your approved';
  const photoInstruction = hasReferencePhotos
    ? `REQUIRED IMAGE ATTACHMENT: Attach ${countLabel} ${profile.name} portrait reference photo(s) as the PRIMARY facial-identity authority, plus the Character Turnaround / Brand Board as secondary guide for pose, outfit, gestures, and studio.`
    : `SETUP REMINDER — NO REFERENCE PHOTOS: Upload 1–4 approved ${profile.name} reference photos in Settings before generating in Gemini. Text alone cannot guarantee exact facial likeness.`;

  const classificationHeader =
    compositionMode === 'presenter_split'
      ? `[SHOT TYPE: PRESENTER + VISUALS SPLIT-SCREEN] [PRESENTER IDENTITY LOCK — ${profile.name.toUpperCase()}]`
      : compositionMode === 'presenter_reaction'
      ? `[SHOT TYPE: PRESENTER REACTION FOOTAGE] [PRESENTER IDENTITY LOCK — ${profile.name.toUpperCase()}]`
      : `[SHOT TYPE: PRESENTER SPEAKING FOOTAGE] [PRESENTER IDENTITY LOCK — ${profile.name.toUpperCase()}]`;

  return [
    classificationHeader,
    photoInstruction,
    `Host identity (exact same person — do not beautify, age, or redesign): ${profile.appearance}`,
    `Outfit: ${profile.signatureOutfit}`,
    `Studio: ${profile.studioEnvironment}`,
    `Consistency: ${profile.consistencyInstructions}`,
    `Voice profile: ${profile.voiceProfile}`,
  ].join(' ');
}

function ensurePromptQuality(
  rawPrompt: string,
  compositionMode: CompositionMode,
  ratioDesc: string,
  hasReferencePhotos: boolean,
  profile: PresenterProfileConfig,
  photoCount = 0
): string {
  const cleaned = rawPrompt.trim();
  const parts: string[] = [];
  if (compositionMode === 'cinematic_cutaway') {
    if (!cleaned.includes('[SHOT TYPE:')) {
      parts.push('[SHOT TYPE: CINEMATIC B-ROLL — NARRATION OVER VISUALS] No presenter required on screen; keep visual focus on original atmospheric transformative visuals matching the voice-over.');
    }
  } else if (!cleaned.includes('[PRESENTER IDENTITY LOCK')) {
    parts.push(buildPresenterIdentityBlock(compositionMode, hasReferencePhotos, profile, photoCount));
  }
  parts.push(cleaned);
  if (!cleaned.toLowerCase().includes('10 seconds')) {
    parts.push(`Duration: 10 seconds. Aspect ratio: ${ratioDesc}.`);
  }
  if (!cleaned.toLowerCase().includes('no subtitles')) {
    parts.push('No subtitles, no watermarks, no random text, no distorted anatomy.');
  }
  return parts.join('\n\n').slice(0, 6000);
}

function formatCornerLabel(position: PresenterPosition): string {
  if (position === 'top_left') return 'top-left';
  if (position === 'bottom_right') return 'bottom-right';
  if (position === 'bottom_left') return 'bottom-left';
  return 'top-right';
}

export function buildDualLayerCombinedPrompt(
  cinematicPrompt: string,
  presenterPrompt: string,
  position: PresenterPosition = 'top_right'
): string {
  const posLabel = formatCornerLabel(position);
  const posHeading = posLabel.charAt(0).toUpperCase() + posLabel.slice(1);
  if (!presenterPrompt.trim()) {
    return cinematicPrompt.trim().slice(0, 6000);
  }
  return [
    'SECTION B — MAIN CINEMATIC VISUAL (80–85%)',
    cinematicPrompt.trim(),
    '',
    `SECTION C — PERMANENT KIDZORO HOST PiP (15–20% · ${posHeading} corner)`,
    presenterPrompt.trim(),
  ]
    .join('\n')
    .slice(0, 6000);
}

export function ensureCinematicPromptQuality(
  rawPrompt: string,
  ratioDesc: string,
  clipSec: number,
  workflowShortLabel: string,
  hostPipEnabled = true
): string {
  let cleaned = rawPrompt
    .trim()
    .replace(/\b10 seconds\b/gi, `${clipSec} seconds`)
    .trim();
  if (hostPipEnabled) {
    // Strip contradictory B-roll/no-presenter phrases when Host PiP is enabled
    cleaned = cleaned
      .replace(/\[SHOT TYPE:\s*CINEMATIC B-ROLL[^\]]*\]/gi, '')
      .replace(/No presenter or host in (?:the )?frame\.?/gi, '')
      .replace(/No presenter PiP required\.?/gi, '')
      .replace(/Pure cinematic B-roll\.?/gi, '')
      .replace(/No presenter required on screen;?/gi, '')
      .replace(/\s{2,}/g, ' ')
      .trim();
  }
  const parts: string[] = [];
  if (cleaned) {
    parts.push(cleaned);
  }
  if (hostPipEnabled) {
    parts.push(
      `Single continuous ${clipSec}-second shot (${ratioDesc}, ${workflowShortLabel}). Main cinematic visuals occupy approximately 80–85% of the vertical frame. No presenter inside the main cinematic visual. Keep the main visual clean and cinematic (the KidZoro Host appears in the separate Section C PiP window).`
    );
  } else if (!cleaned.toLowerCase().includes(`${clipSec} second`)) {
    parts.push(`Single continuous ${clipSec}-second shot (${ratioDesc}, ${workflowShortLabel}). One primary action only. No presenter or host in frame.`);
  }
  if (!cleaned.toLowerCase().includes('no subtitles')) {
    parts.push('No subtitles, no readable text, no watermarks, no logos, no distorted anatomy.');
  }
  return parts.join('\n\n').slice(0, 2600);
}

function stripStaleSpokenLine(
  promptText: string,
  language: ReviewSettings['language'],
  narration?: string
): string {
  const safeNarration = (narration || '').trim();
  const lines = promptText.split('\n');
  const mapped: string[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (/^spoken\s+(line|dialogue)\s+for\s+natural\s+lip-sync/i.test(trimmed)) continue;
    if (/^host\s+(spoken\s+)?dialogue\s*:/i.test(trimmed)) continue;
    if (language === 'Tamil' && safeNarration) {
      const updated = line.replace(
        /((?:saying|speaks?|speaking|delivers?|delivering|lip-syncing|line|dialogue)[:\s]*["“])([^"”]{20,})(["”])/gi,
        (full, prefix: string, quoted: string, suffix: string) =>
          /[\u0B80-\u0BFF]/.test(quoted) ? full : `${prefix}${safeNarration}${suffix}`
      );
      mapped.push(updated);
    } else {
      mapped.push(line);
    }
  }
  return mapped.join('\n').trim();
}

export function ensurePresenterPromptQuality(
  rawPrompt: string,
  compositionMode: CompositionMode,
  ratioDesc: string,
  hasReferencePhotos: boolean,
  profile: PresenterProfileConfig,
  photoCount: number,
  position: PresenterPosition,
  narration: string,
  language: ReviewSettings['language'] = 'Tamil',
  clipSec = 8,
  maxRefImages = 3,
  workflowShortLabel = 'Veo 3.1'
): string {
  if (compositionMode === 'cinematic_cutaway') return '';
  const hostLabel = profile.name?.trim() || 'KidZoro Host';
  const cleaned = stripStaleSpokenLine(
    rawPrompt
      .trim()
      .replace(/\b10 seconds\b/gi, `${clipSec} seconds`)
      .replace(/no presenter PiP required\.?/gi, '')
      .replace(/no presenter or host in (?:the )?frame\.?/gi, '')
      .replace(/pure cinematic B-roll\.?/gi, ''),
    language,
    narration
  ).trim();
  const posLabel = formatCornerLabel(position);
  const posTitle = posLabel.charAt(0).toUpperCase() + posLabel.slice(1);
  const attachCount = Math.min(maxRefImages, Math.max(1, photoCount));
  const parts: string[] = [];

  parts.push(
    hasReferencePhotos
      ? `[MANUAL REFERENCE ATTACHMENT — Saved locally in Host Template (${photoCount} image${photoCount === 1 ? '' : 's'}). Local photos are NOT automatically attached to Gemini; manually attach up to ${attachCount} ${hostLabel} reference photo(s) with Portrait #1 first as PRIMARY facial identity authority.]`
      : `[REFERENCE PHOTO REQUIRED — Upload ${hostLabel} portrait reference photo(s) in Host Template and attach them manually in Gemini; text alone cannot guarantee exact facial likeness.]`
  );

  parts.push(
    [
      `- The ${hostLabel} MUST be visibly present in a separate PiP window.`,
      `- Position: ${posTitle} corner.`,
      '- Size: Approximately 15–20% of the screen.',
      `- Preserve the same host identity, outfit and appearance using the supplied reference photos (${profile.appearance ? profile.appearance.trim() : 'exact saved face, hair, skin tone, and signature outfit'}).`,
      '- Host must visibly speak the scene\'s assigned narration.',
      '- Include natural facial expressions, eye contact, blinking and conversational hand gestures where visible.',
      '- Keep the PiP window visible throughout the scene unless a specific transition is necessary.',
      '- Never replace the host with a random person or a different presenter.',
    ].join('\n')
  );

  if (profile.signatureOutfit?.trim()) {
    parts.push(`Outfit: ${profile.signatureOutfit.trim()} Studio: ${profile.studioEnvironment?.trim() || 'Dark navy KidZoro studio with subtle red/blue accent lighting.'}`);
  }

  if (cleaned && !/MUST be visibly present in a separate PiP window/i.test(cleaned)) {
    parts.push(cleaned);
  }

  parts.push(
    `Single continuous ${clipSec}-second clip (${ratioDesc}, ${workflowShortLabel}). Keep camera simple (static or very gentle push-in). Note: Do not assume exact Tamil lip-sync or automatic PiP composition.`
  );

  if (narration.trim()) {
    parts.push(`Spoken line for natural lip-sync & expressions (${language}): "${narration.trim()}"`);
  }

  parts.push('No subtitles, no readable text, no watermarks, no distorted hands or face.');
  return parts.join('\n\n').slice(0, 3600);
}

const fullSceneArraySchema = {
  type: 'array',
  items: {
    type: 'object',
    properties: {
      sceneNumber: { type: 'integer' },
      title: { type: 'string' },
      sceneObjective: { type: 'string' },
      narration: { type: 'string' },
      visualDescription: { type: 'string' },
      characterAppearance: { type: 'string' },
      environment: { type: 'string' },
      cameraAngle: { type: 'string' },
      cameraMovement: { type: 'string' },
      lighting: { type: 'string' },
      atmosphere: { type: 'string' },
      actionAndAnimation: { type: 'string' },
      presenterExpression: { type: 'string' },
      expressionStart: { type: 'string' },
      expressionMid: { type: 'string' },
      expressionEnd: { type: 'string' },
      eyeAndHeadMovement: { type: 'string' },
      speakingIntensity: { type: 'string' },
      presenterGesture: { type: 'string' },
      musicDirection: { type: 'string' },
      audioDirection: { type: 'string' },
      cinematicPrompt: { type: 'string' },
      presenterPrompt: { type: 'string' },
      videoPrompt: { type: 'string' },
      transition: { type: 'string' },
    },
    required: [
      'sceneNumber',
      'title',
      'sceneObjective',
      'narration',
      'visualDescription',
      'characterAppearance',
      'environment',
      'cameraAngle',
      'cameraMovement',
      'lighting',
      'atmosphere',
      'actionAndAnimation',
      'presenterExpression',
      'expressionStart',
      'expressionMid',
      'expressionEnd',
      'eyeAndHeadMovement',
      'speakingIntensity',
      'presenterGesture',
      'musicDirection',
      'audioDirection',
      'cinematicPrompt',
      'presenterPrompt',
      'videoPrompt',
      'transition',
    ],
  },
};

export async function splitScriptIntoScenes(params: {
  media: MediaItem;
  settings: ReviewSettings;
  approvedScript: string;
  hasPresenterPhotos?: boolean;
  presenterPhotoCount?: number;
  presenterProfile?: Partial<PresenterProfileConfig>;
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
  const {
    media,
    settings,
    approvedScript,
    hasPresenterPhotos = false,
    presenterPhotoCount = hasPresenterPhotos ? 1 : 0,
    presenterProfile,
    presenterPosition = 'top_right',
  } = params;
  const profile = resolvePresenterProfile(presenterProfile);
  const workflow = resolveWorkflowSpec(settings.geminiWorkflow);
  const clipSec = resolveClipDuration(settings.geminiWorkflow, settings.clipDurationSeconds);
  const targetCount = getExpectedSceneCount(settings.duration, clipSec);
  const ratioDesc =
    settings.aspectRatio === '9:16'
      ? 'vertical 9:16'
      : settings.aspectRatio === '1:1'
      ? 'square 1:1 (reframe from 9:16/16:9 if using Veo)'
      : 'widescreen 16:9';

  // Gate: refuse to silently segment an English script when project language is Tamil
  if (settings.language === 'Tamil') {
    const inputCheck = validateTamilText(approvedScript, media, 'script');
    if (!inputCheck.valid && inputCheck.tamilChars < 30) {
      throw createTypedError(
        `Project language is set to Tamil, but the approved script is predominantly English (${inputCheck.reason}). Please regenerate the script in Tamil and approve it before splitting into scenes.`,
        'TAMIL_SCRIPT_REQUIRED',
        400
      );
    }
  }

  const posLabel = formatCornerLabel(presenterPosition);
  const systemInstruction = [
    `You are a concise storyboard director and ${workflow.shortLabel} prompt engineer for KidZoro Creations.`,
    `Split the APPROVED review script into EXACTLY ${targetCount} sequential ${clipSec}-second scenes (${settings.duration} minutes total).`,
    'DIALOGUE PRESERVATION & LANGUAGE RULE (CRITICAL):',
    `- Preserve the COMPLETE approved "${settings.language}" narration VERBATIM across scenes 1..${targetCount}.`,
    settings.language === 'Tamil'
      ? '- EVERY scene "narration" MUST be in Unicode Tamil script (தமிழ்) copied verbatim from the approved Tamil script. NEVER translate, paraphrase into English, or mix English sentences into "narration".'
      : '',
    settings.language === 'Tamil'
      ? '- Inside "presenterPrompt", keep direction/framing/expression instructions in concise English — NEVER write an English translation of what the host says.'
      : '',
    '- Use sentence-aware splitting. If one sentence is long, divide cleanly at a natural clause boundary without breaking meaning.',
    '- NEVER omit, duplicate, shorten, or rewrite approved dialogue.',
    'CONCISE GEMINI-COMPATIBLE PROMPT RULES:',
    `- Target workflow: ${workflow.label} (clip duration: ${clipSec}s, max ${workflow.maxReferenceImages} reference images, ${workflow.fps} FPS).`,
    '- Generate TWO SEPARATE standalone concise English prompts per scene:',
    '  1. "cinematicPrompt" (Layer A — 60–110 words): ONE primary visual idea, main subject, environment, ONE clear action, lighting/atmosphere, ONE smooth camera move, visual style. NO presenter/host. NO multi-shot cuts. NO readable text. NO copyrighted shot-for-shot recreation.',
    `  2. "presenterPrompt" (Layer B — 50–95 words, direction only): Chest-up studio shot framing suitable for later ${posLabel} PiP overlay (do NOT assume Gemini creates PiP or exact Tamil lip-sync!). Describe scene-specific expression, natural eye/head movement, and ONE simple hand gesture. Do NOT repeat the full physical appearance paragraph — it will be attached cleanly by the app.`,
    'DYNAMIC HOST EXPRESSION ENGINE:',
    '- Vary "expressionStart", "expressionMid", "expressionEnd", "eyeAndHeadMovement", "speakingIntensity", and "presenterGesture" dynamically based on each scene’s narration.',
    `- End both prompts with: "No subtitles, no readable text, no watermarks, no distorted anatomy."`,
    `- Output a JSON array with EXACTLY ${targetCount} items numbered 1 to ${targetCount}.`,
  ]
    .filter(Boolean)
    .join('\n');

  const sceneUserPrompt = [
    `TITLE: ${media.title} (${media.category}${media.genres.length ? ` · ${media.genres.join(', ')}` : ''})`,
    `TARGET WORKFLOW: ${workflow.label} (${clipSec}s clips)`,
    `SPOKEN NARRATION LANGUAGE: ${settings.language}${settings.language === 'Tamil' ? ' (தமிழ் Unicode ONLY in narration — DO NOT translate to English!)' : ''}`,
    `ASPECT RATIO: ${ratioDesc}`,
    `PRESENTER PiP POSITION: ${posLabel}`,
    `REQUIRED SCENES: ${targetCount} scenes × ${clipSec} seconds`,
    '',
    'APPROVED MASTER SCRIPT (PRESERVE VERBATIM ACROSS SCENES):',
    approvedScript,
  ].join('\n');

  const { text, meta } = await executeWithFallback('scene_breakdown', {
    systemInstruction,
    userPrompt: sceneUserPrompt,
    expectJson: true,
    jsonSchema: fullSceneArraySchema,
  });

  const parsedRaw = parseJsonFlexible(text);
  let arr: Array<Record<string, unknown>> = [];
  if (Array.isArray(parsedRaw)) arr = parsedRaw as Array<Record<string, unknown>>;
  else if (parsedRaw && Array.isArray((parsedRaw as { scenes?: unknown[] }).scenes)) {
    arr = (parsedRaw as { scenes: Array<Record<string, unknown>> }).scenes;
  } else if (parsedRaw && Array.isArray((parsedRaw as { items?: unknown[] }).items)) {
    arr = (parsedRaw as { items: Array<Record<string, unknown>> }).items;
  }

  if (arr.length === 0) {
    throw new Error('Could not parse generated scenes. Please click Generate Scene Prompts again.');
  }
  if (arr.length > targetCount) arr = arr.slice(0, targetCount);
  if (arr.length < targetCount) {
    throw new Error(
      `Expected ${targetCount} scenes for a ${settings.duration}-minute video, but received ${arr.length}. Please retry.`
    );
  }

  // Validate every scene's narration in Tamil and repair any English-leaked scenes directly from approvedScript
  if (settings.language === 'Tamil') {
    const getFailingScenes = (items: Array<Record<string, unknown>>) =>
      items
        .map((item, idx) => ({
          sceneNumber: idx + 1,
          narration: String(item.narration || '').trim(),
          check: validateTamilText(String(item.narration || ''), media, 'scene'),
        }))
        .filter((x) => !x.check.valid);

    let failing = getFailingScenes(arr);
    let repairAttempt = 0;
    while (failing.length > 0 && repairAttempt < 2) {
      repairAttempt += 1;
      const repairSchema = {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            sceneNumber: { type: 'integer' },
            narration: { type: 'string' },
          },
          required: ['sceneNumber', 'narration'],
        },
      };
      const repairPrompt = [
        `TITLE: ${media.title}`,
        `REQUIRED: Return exact natural spoken Tamil Unicode (தமிழ்) narration for these scenes ONLY: ${failing.map((f) => f.sceneNumber).join(', ')}.`,
        'DO NOT translate into English. Split verbatim from the APPROVED TAMIL MASTER SCRIPT below so every scene matches its timeline slot cleanly, with zero "மச்சி" or "உன்கிட்ட".',
        '',
        'FAILED SCENES TO REPAIR:',
        failing.map((f) => `Scene ${f.sceneNumber}: "${f.narration}" (issue: ${f.check.reason})`).join('\n'),
        '',
        `TOTAL SCENES IN VIDEO: ${targetCount}`,
        'CURRENT SCENE MAP (for context):',
        arr.map((it, i) => `Scene ${i + 1}: ${String(it.title || '')} — ${String(it.narration || '').slice(0, 120)}`).join('\n'),
        '',
        'APPROVED TAMIL MASTER SCRIPT:',
        approvedScript,
      ].join('\n');

      const repaired = await executeWithFallback('scene_breakdown', {
        systemInstruction:
          'You are repairing Tamil narration fields so EVERY scene has natural spoken Tamil Unicode (தமிழ்) copied verbatim from the approved script. Return JSON array of { "sceneNumber": number, "narration": string } for the listed scenes only. Zero English sentences.',
        userPrompt: repairPrompt,
        expectJson: true,
        jsonSchema: repairSchema,
      });

      const repRaw = parseJsonFlexible(repaired.text);
      const repArr = Array.isArray(repRaw) ? (repRaw as Array<{ sceneNumber?: number; narration?: string }>) : [];
      for (const r of repArr) {
        const idx = Number(r.sceneNumber) - 1;
        if (idx >= 0 && idx < arr.length && String(r.narration || '').trim()) {
          arr[idx] = { ...arr[idx], narration: String(r.narration).trim() };
        }
      }
      failing = getFailingScenes(arr);
    }

    if (failing.length > 0) {
      throw createTypedError(
        `Tamil validation failed for scene(s) ${failing.map((f) => f.sceneNumber).join(', ')} (${failing[0].check.reason}). Refusing to return English narration.`,
        'TAMIL_VALIDATION_FAILED',
        502
      );
    }
  }

  const defaultAudioDir =
    settings.language === 'Tamil'
      ? 'Native spoken Tamil narration clear above subtle low-volume background music.'
      : settings.language === 'Tanglish'
      ? 'Natural conversational Tanglish narration clear above subtle low-volume background music.'
      : 'Natural crisp English narration clear above subtle low-volume background music.';

  const scenes = arr.map((item, idx) => {
    const sceneNumber = idx + 1;
    const compositionMode = getRecommendedComposition(sceneNumber, targetCount);
    const presenterRequired = compositionMode !== 'cinematic_cutaway';
    const narration = String(item.narration || '').trim().slice(0, 2000);
    const rawCinematic = String(item.cinematicPrompt || item.videoPrompt || '').trim();
    const rawPresenter = String(item.presenterPrompt || '').trim();

    const cinematicPrompt = ensureCinematicPromptQuality(
      rawCinematic,
      ratioDesc,
      clipSec,
      workflow.shortLabel
    );
    const presenterPrompt = ensurePresenterPromptQuality(
      rawPresenter,
      compositionMode,
      ratioDesc,
      hasPresenterPhotos,
      profile,
      presenterPhotoCount,
      presenterPosition,
      narration,
      settings.language,
      clipSec,
      workflow.maxReferenceImages,
      workflow.shortLabel
    );

    return {
      sceneNumber,
      startTime: idx * clipSec,
      endTime: (idx + 1) * clipSec,
      duration: clipSec,
      title: String(item.title || `Scene ${String(sceneNumber).padStart(2, '0')}`).slice(0, 160),
      sceneObjective: String(item.sceneObjective || `Advance viewer understanding in scene ${sceneNumber}`).trim().slice(0, 400),
      narration,
      visualDescription: String(item.visualDescription || '').trim().slice(0, 2000),
      characterAppearance: String(item.characterAppearance || profile.appearance).trim().slice(0, 1200),
      environment: String(item.environment || profile.studioEnvironment).trim().slice(0, 1200),
      cameraAngle: String(item.cameraAngle || 'Eye-level cinematic framing').trim().slice(0, 400),
      cameraMovement: String(item.cameraMovement || 'Subtle handheld / slow push-in').trim().slice(0, 400),
      lighting: String(item.lighting || 'Moody red & blue accent rim lighting').trim().slice(0, 600),
      atmosphere: String(item.atmosphere || 'Atmospheric cinematic tension').trim().slice(0, 600),
      actionAndAnimation: String(item.actionAndAnimation || 'Expressive cinematic motion matching narration').trim().slice(0, 1200),
      compositionMode,
      presenterRequired,
      presenterPosition,
      presenterExpression: String(item.presenterExpression || 'Engaged, expressive eye contact matching narration').trim().slice(0, 400),
      expressionStart: String(item.expressionStart || '').trim().slice(0, 400),
      expressionMid: String(item.expressionMid || '').trim().slice(0, 400),
      expressionEnd: String(item.expressionEnd || '').trim().slice(0, 400),
      eyeAndHeadMovement: String(item.eyeAndHeadMovement || 'Steady eye contact with natural nods and eyebrow emphasis').trim().slice(0, 400),
      speakingIntensity: String(item.speakingIntensity || 'Warm conversational storytelling emphasis').trim().slice(0, 300),
      presenterGesture: String(item.presenterGesture || 'Subtle natural hand emphasis while speaking to camera').trim().slice(0, 400),
      musicDirection: String(item.musicDirection || 'Subtle atmospheric mood underscore at low volume (-18 dB) under voice').trim().slice(0, 400),
      audioDirection: String(item.audioDirection || defaultAudioDir).trim().slice(0, 500),
      cinematicPrompt,
      presenterPrompt,
      videoPrompt: buildDualLayerCombinedPrompt(cinematicPrompt, presenterPrompt, presenterPosition),
      transition: String(item.transition || 'Smooth cut to next scene').trim().slice(0, 400),
    };
  });

  return { scenes, meta };
}

export async function regenerateSinglePrompt(params: {
  media: MediaItem;
  settings: ReviewSettings;
  scene: Scene;
  prevTitle?: string;
  nextTitle?: string;
  approvedScript?: string;
  visualStyle?: string;
  includeHostTemplate?: boolean;
  hasPresenterPhotos?: boolean;
  presenterPhotoCount?: number;
  presenterProfile?: Partial<PresenterProfileConfig>;
  presenterPosition?: PresenterPosition;
}): Promise<{ sceneUpdate: Partial<Scene>; meta: AIResultMeta }> {
  const {
    media,
    settings,
    scene,
    prevTitle,
    nextTitle,
    approvedScript,
    visualStyle,
    includeHostTemplate = true,
    hasPresenterPhotos = false,
    presenterPhotoCount = hasPresenterPhotos ? 1 : 0,
    presenterProfile,
    presenterPosition = scene.presenterPosition || 'top_right',
  } = params;
  const profile = resolvePresenterProfile(presenterProfile);
  const workflow = resolveWorkflowSpec(settings.geminiWorkflow);
  const clipSec = resolveClipDuration(settings.geminiWorkflow, scene.duration || settings.clipDurationSeconds);
  const ratioDesc =
    settings.aspectRatio === '9:16'
      ? 'vertical 9:16'
      : settings.aspectRatio === '1:1'
      ? 'square 1:1'
      : 'widescreen 16:9';
  const effectiveIncludeHost =
    includeHostTemplate !== undefined
      ? includeHostTemplate
      : settings.includeHostTemplate !== false;
  const hostLabel = profile.name?.trim() || 'KidZoro Host';
  // Explicit scene-level host presence (default is ALWAYS Host PiP enabled unless explicitly cinematic_cutaway / presenterRequired: false)
  const resolvedSceneHost = resolveSceneHostPresence(scene);
  const effectiveCompositionMode: CompositionMode = effectiveIncludeHost
    ? resolvedSceneHost.compositionMode
    : 'cinematic_cutaway';
  const presenterRequired = effectiveIncludeHost && !resolvedSceneHost.isBrollOnly;
  const posLabel = formatCornerLabel(presenterPosition);

  const schema = {
    type: 'object',
    properties: {
      sceneObjective: { type: 'string' },
      visualDescription: { type: 'string' },
      characterAppearance: { type: 'string' },
      environment: { type: 'string' },
      cameraAngle: { type: 'string' },
      cameraMovement: { type: 'string' },
      lighting: { type: 'string' },
      atmosphere: { type: 'string' },
      actionAndAnimation: { type: 'string' },
      presenterExpression: { type: 'string' },
      expressionStart: { type: 'string' },
      expressionMid: { type: 'string' },
      expressionEnd: { type: 'string' },
      eyeAndHeadMovement: { type: 'string' },
      speakingIntensity: { type: 'string' },
      presenterGesture: { type: 'string' },
      musicDirection: { type: 'string' },
      audioDirection: { type: 'string' },
      cinematicPrompt: { type: 'string' },
      presenterPrompt: { type: 'string' },
      videoPrompt: { type: 'string' },
      transition: { type: 'string' },
    },
    required: [
      'sceneObjective',
      'visualDescription',
      'characterAppearance',
      'environment',
      'cameraAngle',
      'cameraMovement',
      'lighting',
      'atmosphere',
      'actionAndAnimation',
      'presenterExpression',
      'expressionStart',
      'expressionMid',
      'expressionEnd',
      'eyeAndHeadMovement',
      'speakingIntensity',
      'presenterGesture',
      'musicDirection',
      'audioDirection',
      'cinematicPrompt',
      'presenterPrompt',
      'videoPrompt',
      'transition',
    ],
  };

  const hostGuidelines = buildHostTemplatePromptGuidelines(profile, presenterRequired);
  const userPrompt = [
    `TITLE: ${media.title} (${media.category})`,
    `VISUAL STYLE: ${visualStyle || settings.scriptStyle}`,
    `TARGET WORKFLOW: ${workflow.label} (${clipSec}s, ${settings.aspectRatio})`,
    `SPOKEN LANGUAGE: ${settings.language}`,
    `SCENE ${scene.sceneNumber} (${scene.startTime}s–${scene.endTime}s): ${scene.title}`,
    prevTitle ? `PREVIOUS: ${prevTitle}` : '',
    nextTitle ? `NEXT: ${nextTitle}` : '',
    hostGuidelines,
    approvedScript?.trim()
      ? `APPROVED COMPLETE SCRIPT (continuity context ONLY — do NOT include the full script in the prompt and do NOT alter any wording):\n${approvedScript.trim().slice(0, 6000)}`
      : '',
    `PRIMARY SOURCE FOR VISUALS — SCENE ${scene.sceneNumber} NARRATION (${settings.language} — preserve verbatim, do not translate or rewrite): ${scene.narration}`,
  ]
    .filter(Boolean)
    .join('\n');

  const { text, meta } = await executeWithFallback('video_prompt_generation', {
    systemInstruction: [
      presenterRequired
        ? `You are crafting concise standalone ${clipSec}-second ${ratioDesc} DUAL-LAYER prompts for ${workflow.label}.`
        : `You are crafting concise standalone ${clipSec}-second ${ratioDesc} CINEMATIC prompts for ${workflow.label} (Host Template is DISABLED for this project).`,
      presenterRequired
        ? `COMPOSITION MODE: ${effectiveCompositionMode} | PiP POSITION: ${posLabel} | SIZE: approximately 15–20% of the screen.`
        : effectiveIncludeHost
        ? 'COMPOSITION MODE: cinematic_cutaway (explicitly selected B-Roll Only — NO presenter or host in any part of the scene).'
        : 'COMPOSITION MODE: Host Template is DISABLED for this project (NO presenter or host in any part of the scene).',
      presenterRequired
        ? 'Distinguish Section B main cinematic visual (80–85% of vertical frame, clean, no presenter inside the main cinematic visual) and Section C Permanent KidZoro Host PiP (15–20% separate window, top-right corner by default). One primary action per clip, no multi-shot cuts, no readable text:'
        : 'Describe ONLY the main cinematic visual, camera framing, lighting/style, and scene-specific narration context. One primary action per clip, no multi-shot cuts, no readable text:',
      presenterRequired
        ? '1. "cinematicPrompt" (Section B, 60–110 words): Original cinematic visual matching ONLY the selected scene narration segment. Keep the main visual clean and cinematic. Do NOT write "No presenter or host in frame" or "Pure cinematic B-roll".'
        : '1. "cinematicPrompt" (Section B, 60–110 words): Original cinematic visual matching ONLY the selected scene narration segment with NO presenter on screen.',
      presenterRequired
        ? `2. "presenterPrompt" (Section C, 50–90 words, direction only): Mandatory separate PiP window of ${hostLabel} (${posLabel} corner, 15–20% size), visibly speaking the scene narration with natural facial expressions, eye contact, blinking, and conversational hand gestures. Do NOT promise exact Tamil lip-sync and do NOT duplicate the full physical description.`
        : '2. "presenterPrompt": Empty string "" — no host appears in this scene; do NOT mention a presenter or host.',
      'Use the complete approved script ONLY as continuity context. Do NOT include the full script in the prompt, and do NOT invent dialogue or rewrite the approved script.',
      presenterRequired
        ? 'Fill dynamic scene-specific expressionStart, expressionMid, expressionEnd, eyeAndHeadMovement, speakingIntensity, and presenterGesture matching the exact dialogue.'
        : 'Leave presenter expression/gesture fields brief or empty since no host appears.',
      'Keep all visual/camera/lighting/style/technical direction in clear detailed English.',
      `SPOKEN DIALOGUE LANGUAGE: ${settings.language}. ${settings.language === 'Tamil' ? 'Never translate the host spoken line into English.' : ''}`,
      'Keep narration unchanged. End prompts with: "No subtitles, no readable text, no watermarks, no distorted anatomy." Return strictly valid JSON.',
    ].join('\n'),
    userPrompt,
    expectJson: true,
    jsonSchema: schema,
  });

  const parsed = parseJsonFlexible(text) as Record<string, unknown>;
  const cinematicPrompt = ensureCinematicPromptQuality(
    String(parsed.cinematicPrompt || parsed.videoPrompt || scene.cinematicPrompt || scene.videoPrompt),
    ratioDesc,
    clipSec,
    workflow.shortLabel,
    presenterRequired
  );
  const presenterPrompt = presenterRequired
    ? ensurePresenterPromptQuality(
        String(parsed.presenterPrompt || ''),
        effectiveCompositionMode,
        ratioDesc,
        hasPresenterPhotos,
        profile,
        presenterPhotoCount,
        presenterPosition,
        scene.narration,
        settings.language,
        clipSec,
        workflow.maxReferenceImages,
        workflow.shortLabel
      )
    : '';
  const legacyCombined = presenterRequired
    ? buildDualLayerCombinedPrompt(cinematicPrompt, presenterPrompt, presenterPosition)
    : cinematicPrompt;

  return {
    sceneUpdate: {
      sceneObjective: String(parsed.sceneObjective || scene.sceneObjective || '').slice(0, 400),
      visualDescription: String(parsed.visualDescription || scene.visualDescription).slice(0, 2000),
      characterAppearance: String(parsed.characterAppearance || scene.characterAppearance).slice(0, 1200),
      environment: String(parsed.environment || scene.environment).slice(0, 1200),
      cameraAngle: String(parsed.cameraAngle || scene.cameraAngle).slice(0, 400),
      cameraMovement: String(parsed.cameraMovement || scene.cameraMovement).slice(0, 400),
      lighting: String(parsed.lighting || scene.lighting).slice(0, 600),
      atmosphere: String(parsed.atmosphere || scene.atmosphere).slice(0, 600),
      actionAndAnimation: String(parsed.actionAndAnimation || scene.actionAndAnimation).slice(0, 1200),
      presenterExpression: String(parsed.presenterExpression || scene.presenterExpression || '').slice(0, 400),
      expressionStart: String(parsed.expressionStart || scene.expressionStart || '').slice(0, 400),
      expressionMid: String(parsed.expressionMid || scene.expressionMid || '').slice(0, 400),
      expressionEnd: String(parsed.expressionEnd || scene.expressionEnd || '').slice(0, 400),
      eyeAndHeadMovement: String(parsed.eyeAndHeadMovement || scene.eyeAndHeadMovement || '').slice(0, 400),
      speakingIntensity: String(parsed.speakingIntensity || scene.speakingIntensity || '').slice(0, 300),
      presenterGesture: String(parsed.presenterGesture || scene.presenterGesture || '').slice(0, 400),
      presenterPosition,
      musicDirection: String(parsed.musicDirection || scene.musicDirection || '').slice(0, 400),
      audioDirection: String(parsed.audioDirection || scene.audioDirection || '').slice(0, 500),
      // Preserve the scene's explicit host-presence choice even when Host Template is temporarily disabled!
      compositionMode: resolvedSceneHost.compositionMode,
      presenterRequired: resolvedSceneHost.presenterRequired,
      cinematicPrompt,
      presenterPrompt,
      videoPrompt: legacyCombined,
      transition: String(parsed.transition || scene.transition).slice(0, 400),
    },
    meta,
  };
}
