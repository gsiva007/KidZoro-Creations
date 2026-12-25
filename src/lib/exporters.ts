import JSZip from 'jszip';
import { jsPDF } from 'jspdf';
import {
  DEFAULT_PRESENTER_PROFILE,
  formatTimecode,
  PRESENTER_POSITION_LABELS,
  resolveClipDuration,
  resolveSceneHostPresence,
  resolveWorkflowSpec,
  validateGeminiPrompt,
  validateHostPipPrompt,
  type PresenterPipConfig,
  type PresenterProfileConfig,
  type Project,
  type Scene,
} from '../../shared/types.ts';
import { getApprovedScenesForExport } from '../../shared/scenePromptWorkflow.ts';

export async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.setAttribute('readonly', '');
      textarea.className = 'fixed -left-[9999px] top-0';
      document.body.appendChild(textarea);
      textarea.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(textarea);
      return ok;
    } catch {
      return false;
    }
  }
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function safeFileSlug(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 60) || 'kidzoro-project'
  );
}

function pascalTitleSlug(name: string): string {
  const words = name
    .replace(/[^a-zA-Z0-9\s]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1));
  return (words.join('').slice(0, 40) || 'Review');
}

export interface ScenePromptExportOptions {
  presenterProfile?: PresenterProfileConfig;
  pipConfig?: PresenterPipConfig;
  referencePhotoCount?: number;
  prevSceneTitle?: string;
  nextSceneTitle?: string;
}

export function buildScenePromptFilename(project: Project, scene: Scene): string {
  const titleSlug = pascalTitleSlug(project.contentTitle || project.projectName);
  const num = String(scene.sceneNumber).padStart(2, '0');
  return `KidZoro_${titleSlug}_Scene_${num}.txt`;
}

export function buildMainScenePromptFilename(project: Project, scene: Scene): string {
  const titleSlug = pascalTitleSlug(project.contentTitle || project.projectName);
  const num = String(scene.sceneNumber).padStart(2, '0');
  return `KidZoro_${titleSlug}_Scene_${num}_Main.txt`;
}

export function buildHostScenePromptFilename(project: Project, scene: Scene): string {
  const titleSlug = pascalTitleSlug(project.contentTitle || project.projectName);
  const num = String(scene.sceneNumber).padStart(2, '0');
  return `KidZoro_${titleSlug}_Scene_${num}_Host.txt`;
}

export function buildMainScenePromptText(
  project: Project,
  scene: Scene,
  options: ScenePromptExportOptions = {}
): string {
  const s = project.reviewSettings;
  const spec = resolveWorkflowSpec(s.geminiWorkflow);
  const clipSec = scene.duration || resolveClipDuration(s.geminiWorkflow, s.clipDurationSeconds);
  const sceneNum = String(scene.sceneNumber).padStart(2, '0');
  const hostPresence = resolveSceneHostPresence(scene);
  const hostEnabled = s.includeHostTemplate !== false && !hostPresence.isBrollOnly;
  const promptBody = (scene.cinematicPrompt || scene.visualDescription || '').trim();
  const report = validateGeminiPrompt(promptBody, 'main', s, options.referencePhotoCount ?? 0, {
    hostPipEnabled: !hostPresence.isBrollOnly,
    hostTemplateEnabled: s.includeHostTemplate !== false,
    position: scene.presenterPosition || options.pipConfig?.position || 'top_right',
  });

  return [
    `KIDZORO CREATIONS — SCENE ${sceneNum} MAIN CINEMATIC PROMPT (SECTION B)`,
    `Title: ${project.contentTitle} (${project.category})`,
    `Workflow: ${spec.label} | Duration: ${clipSec}s | Aspect Ratio: ${s.aspectRatio} | ${spec.fps} FPS`,
    `Scene: ${sceneNum} — ${scene.title} (${formatTimecode(scene.startTime)}–${formatTimecode(scene.endTime)})`,
    hostEnabled
      ? 'NOTE: Main cinematic visuals occupy approximately 80–85% of the vertical frame. No presenter inside the main cinematic visual; the KidZoro Host appears in the separate Section C PiP window.'
      : 'NOTE: Pure cinematic B-roll scene (no presenter or host in frame).',
    '----------------------------------------------------------------',
    '',
    promptBody,
    '',
    '----------------------------------------------------------------',
    `Narration Reference (${s.language} — for creator review only; do NOT expect Gemini to speak it):`,
    scene.narration,
    ...(report.warnings.length > 0
      ? ['', 'COMPATIBILITY NOTES:', ...report.warnings.map((w) => `- ${w}`)]
      : []),
    '',
  ].join('\n');
}

export function buildHostScenePromptText(
  project: Project,
  scene: Scene,
  options: ScenePromptExportOptions = {}
): string {
  const s = project.reviewSettings;
  const spec = resolveWorkflowSpec(s.geminiWorkflow);
  const clipSec = scene.duration || resolveClipDuration(s.geminiWorkflow, s.clipDurationSeconds);
  const profile = options.presenterProfile || DEFAULT_PRESENTER_PROFILE;
  const pipPosition = scene.presenterPosition || options.pipConfig?.position || 'top_right';
  const pipLabel = PRESENTER_POSITION_LABELS[pipPosition];
  const photoCount = options.referencePhotoCount ?? 0;
  const attachMax = Math.min(spec.maxReferenceImages, Math.max(1, photoCount));
  const sceneNum = String(scene.sceneNumber).padStart(2, '0');

  const baseHost = (scene.presenterPrompt || '').trim();
  const safeNarration = (scene.narration || '').trim();
  const cleanedHost = baseHost
    .split('\n')
    .filter((line) => {
      const t = line.trim();
      if (/^spoken\s+(line|dialogue)\s+for\s+natural\s+lip-sync/i.test(t)) return false;
      if (/^host\s+(spoken\s+)?dialogue\s*:/i.test(t)) return false;
      return true;
    })
    .map((line) =>
      s.language === 'Tamil' && safeNarration
        ? line.replace(
            /((?:saying|speaks?|speaking|delivers?|delivering|lip-syncing|line|dialogue)[:\s]*["“])([^"”]{20,})(["”])/gi,
            (full, prefix: string, quoted: string, suffix: string) =>
              /[\u0B80-\u0BFF]/.test(quoted) ? full : `${prefix}${safeNarration}${suffix}`
          )
        : line
    )
    .join('\n')
    .trim();

  const hostPresence = resolveSceneHostPresence(scene);
  const hostEnabled = s.includeHostTemplate !== false;
  const hostLabel = profile.name?.trim() || 'KidZoro Host';
  const promptBody = !hostEnabled
    ? 'Global Host Template is disabled for this project — no host clip is required for this scene.'
    : hostPresence.isBrollOnly
      ? 'This scene is explicitly set to Cinematic B-Roll Only — no host clip is required.'
      : cleanedHost ||
        [
          `[MANUAL REFERENCE ATTACHMENT — Local photos saved in Host Template (${photoCount}) are NOT automatically attached to Gemini. Attach up to ${attachMax} approved ${hostLabel} reference image(s) manually (portrait photo first as primary facial identity authority).]`,
          `- The ${hostLabel} MUST be visibly present in a separate PiP window.`,
          `- Position: ${pipLabel} corner.`,
          '- Size: Approximately 15–20% of the screen.',
          `- Preserve the same host identity, outfit and appearance using the supplied reference photos: ${profile.appearance}`,
          '- Host must visibly speak the scene\'s assigned narration.',
          '- Include natural facial expressions, eye contact, blinking and conversational hand gestures where visible.',
          '- Keep the PiP window visible throughout the scene unless a specific transition is necessary.',
          '- Never replace the host with a random person or a different presenter.',
          `Outfit: ${profile.signatureOutfit}`,
          profile.cameraFraming?.trim() ? `Framing: ${profile.cameraFraming.trim()}` : '',
          `Studio: ${profile.studioEnvironment}`,
          `Expression: ${scene.presenterExpression || 'Match emotion of narration'}. Eye/Head: ${scene.eyeAndHeadMovement || 'Steady eye contact with natural nods'}. Gesture: ${scene.presenterGesture || 'Subtle natural hand gesture'}.`,
          `Single continuous ${clipSec}-second chest-up clip (${s.aspectRatio}, ${spec.shortLabel}) for ${pipLabel} PiP overlay. No subtitles, no readable text, no watermarks, no distorted anatomy.`,
        ]
          .filter(Boolean)
          .join('\n\n');

  const report =
    !hostEnabled || hostPresence.isBrollOnly
      ? { valid: true, wordCount: 0, warnings: [] as string[] }
      : validateGeminiPrompt(promptBody, 'host', s, photoCount, {
          hostPipEnabled: true,
          hostTemplateEnabled: true,
          position: pipPosition,
        });

  return [
    `KIDZORO CREATIONS — SCENE ${sceneNum} PERMANENT HOST PiP PROMPT (SECTION C)`,
    `Title: ${project.contentTitle} (${project.category})`,
    `Workflow: ${spec.label} | Duration: ${clipSec}s | Aspect Ratio: ${s.aspectRatio} | Max Ref Images: ${spec.maxReferenceImages}`,
    `Scene: ${sceneNum} — ${scene.title} (${formatTimecode(scene.startTime)}–${formatTimecode(scene.endTime)})`,
    `PiP Position: ${pipLabel} corner | Size: Approximately 15–20% of the screen`,
    'NOTE: Saved host reference photos live locally in your browser and are NOT auto-attached to Gemini — attach them manually when generating.',
    '----------------------------------------------------------------',
    '',
    promptBody,
    '',
    '----------------------------------------------------------------',
    `Narration Reference (${s.language} — for timing/emotion only; Gemini cannot guarantee exact lip-sync):`,
    safeNarration,
    ...(report.warnings.length > 0
      ? ['', 'COMPATIBILITY NOTES:', ...report.warnings.map((w) => `- ${w}`)]
      : []),
    '',
  ].join('\n');
}

/**
 * Generates a complete, self-contained UTF-8 Gemini prompt TXT for ONE individual 10-second scene.
 * Preserves full Tamil Unicode text and never truncates long descriptions.
 */
export function buildStandaloneScenePromptText(
  project: Project,
  scene: Scene,
  options: ScenePromptExportOptions = {}
): string {
  const s = project.reviewSettings;
  const profile = options.presenterProfile || DEFAULT_PRESENTER_PROFILE;
  const pipPosition = scene.presenterPosition || options.pipConfig?.position || 'top_right';
  const pipLabel = PRESENTER_POSITION_LABELS[pipPosition];
  const pipSize = options.pipConfig?.sizePercent ?? 20;
  const photoCount = options.referencePhotoCount ?? 0;
  const sceneNum = String(scene.sceneNumber).padStart(2, '0');
  const timeRange = `${formatTimecode(scene.startTime)}–${formatTimecode(scene.endTime)}`;
  const dialogueHeading =
    s.language === 'Tamil'
      ? 'SECTION E — TAMIL SPOKEN DIALOGUE'
      : s.language === 'Tanglish'
      ? 'SECTION E — TANGLISH SPOKEN DIALOGUE'
      : 'SECTION E — SPOKEN DIALOGUE';

  const hostPresence = resolveSceneHostPresence(scene);
  const hostEnabled = s.includeHostTemplate !== false;
  const hostLabel = profile.name?.trim() || 'KidZoro Host';
  const showHostPip = hostEnabled && !hostPresence.isBrollOnly;
  const layerADesc = [
    scene.cinematicPrompt?.trim() ||
      `Original anime/movie-inspired transformative visuals matching the exact ${s.language} narration for "${scene.title}".`,
    '',
    `Visual Description: ${scene.visualDescription}`,
    `Characters / Subject: ${scene.characterAppearance}`,
    `Environment: ${scene.environment}`,
    `Lighting: ${scene.lighting}`,
    `Atmosphere: ${scene.atmosphere}`,
    '- Main cinematic visuals occupy approximately 80–85% of the vertical frame.',
    '- No presenter inside the main cinematic visual.',
    '- Keep the main visual clean and cinematic.',
    showHostPip
      ? `- The ${hostLabel} appears in the separate Section C PiP window (${pipLabel} corner, 15–20% of the screen).`
      : '- This scene is explicitly configured with no presenter in frame.',
    'STRICT RULE: Do NOT recreate copyrighted footage shot-for-shot.',
  ]
    .filter(Boolean)
    .join('\n');

  const cleanPresenterLayerPrompt = (() => {
    const raw = (scene.presenterPrompt || '').trim();
    const safeNarration = (scene.narration || '').trim();
    if (!raw) return safeNarration ? `Spoken line for natural lip-sync & expressions (${s.language}): "${safeNarration}"` : '';
    const filtered = raw
      .split('\n')
      .filter((line) => {
        const t = line.trim();
        if (/^spoken\s+(line|dialogue)\s+for\s+natural\s+lip-sync/i.test(t)) return false;
        if (/^host\s+(spoken\s+)?dialogue\s*:/i.test(t)) return false;
        return true;
      })
      .map((line) => {
        const cleaned = showHostPip
          ? line
              .replace(/no presenter or host in (?:the )?frame\.?/gi, '')
              .replace(/no presenter PiP required\.?/gi, '')
              .replace(/pure cinematic B-roll\.?/gi, '')
          : line;
        return s.language === 'Tamil' && safeNarration
          ? cleaned.replace(
              /((?:saying|speaks?|speaking|delivers?|delivering|lip-syncing|line|dialogue)[:\s]*["“])([^"”]{20,})(["”])/gi,
              (full, prefix: string, quoted: string, suffix: string) =>
                /[\u0B80-\u0BFF]/.test(quoted) ? full : `${prefix}${safeNarration}${suffix}`
            )
          : cleaned;
      })
      .filter((l) => l.trim().length > 0)
      .join('\n')
      .trim();
    const spokenSync = safeNarration
      ? `Spoken line for natural lip-sync & expressions (${s.language}): "${safeNarration}"`
      : '';
    return [filtered, spokenSync].filter(Boolean).join('\n\n');
  })();

  const layerBDesc = !hostEnabled
    ? 'Global Host Template is disabled for this project — generate main cinematic visual only.'
    : hostPresence.isBrollOnly
      ? 'This scene is explicitly set to Cinematic B-Roll Only — no presenter PiP window.'
      : [
          `- The ${hostLabel} MUST be visibly present in a separate PiP window.`,
          `- Position: ${pipLabel} corner.`,
          `- Size: Approximately ${pipSize >= 15 && pipSize <= 20 ? `${pipSize}% (15–20% range)` : '15–20%'} of the screen.`,
          `- Preserve the same host identity, outfit and appearance using the supplied reference photos (${photoCount > 0 ? `${photoCount} saved locally in Host Template — attach manually in Gemini` : 'upload in Host Template and attach manually in Gemini'}).`,
          '- Host must visibly speak the scene\'s assigned narration.',
          '- Include natural facial expressions, eye contact, blinking and conversational hand gestures where visible.',
          '- Keep the PiP window visible throughout the scene unless a specific transition is necessary.',
          '- Never replace the host with a random person or a different presenter.',
          `Studio Environment: ${profile.studioEnvironment}`,
          `Outfit: ${profile.signatureOutfit}`,
          profile.cameraFraming?.trim()
            ? `Camera Framing: ${profile.cameraFraming.trim()}`
            : 'Framing: Clean chest-up talking-head studio shot with clear face visibility.',
          profile.personalityStyle?.trim()
            ? `Personality & Presentation Style: ${profile.personalityStyle.trim()}`
            : '',
          '',
          cleanPresenterLayerPrompt ? `Detailed Section C Direction:\n${cleanPresenterLayerPrompt}` : '',
        ]
          .filter(Boolean)
          .join('\n');

  const identityLock = !hostEnabled
    ? 'Host Template is disabled for this project. Do NOT insert a presenter or host identity lock.'
    : hostPresence.isBrollOnly
    ? 'This scene is explicitly set to Cinematic B-Roll Only — no host identity lock required.'
    : [
        `MANUAL REFERENCE PHOTO ATTACHMENT: Locally stored host reference photos (${photoCount} saved in this browser) are NOT automatically attached to Gemini. Manually attach ${photoCount > 0 ? `your approved ${hostLabel} portrait reference photo(s)` : `your approved ${hostLabel} portrait reference photo`} as the ONLY authority for facial identity.`,
        'SECONDARY GUIDE: Manually attach the Character Turnaround / Brand Board (KidZoro_Host_Character_Turnaround_Board.png) strictly for poses, expressions, body posture, camera angles, outfit, hand gestures, and studio setup.',
        `Permanent Host Description: ${profile.appearance}`,
        profile.additionalInstructions?.trim()
          ? `Additional Reusable Instructions: ${profile.additionalInstructions.trim()}`
          : '',
        'CRITICAL RULES: Never generate a different person. Do not beautify, redesign, age, or reinterpret the face. Preserve exact facial proportions, eyes, nose, lips, beard, moustache, curly black hairstyle, and warm medium-brown Indian skin tone across every scene. Text descriptions alone cannot guarantee exact facial likeness.',
      ]
        .filter(Boolean)
        .join('\n');

  const expressionsBlock = [
    `Overall Expression: ${scene.presenterExpression || 'Match the exact emotional tone of Section E.'}`,
    `Starting Expression (0–3s): ${scene.expressionStart || scene.presenterExpression || 'Attentive, natural welcoming focus.'}`,
    `Mid-Scene Expression (3–7s): ${scene.expressionMid || scene.presenterExpression || 'Expressive reaction matching the key point.'}`,
    `Ending Expression (7–10s): ${scene.expressionEnd || 'Smooth composed transition ready for next scene.'}`,
    `Eye & Head Movement: ${scene.eyeAndHeadMovement || 'Steady eye contact with natural blinking, eyebrow emphasis, and subtle head nods.'}`,
    `Hand Gestures: ${scene.presenterGesture || 'Natural conversational hand gestures matching spoken emphasis.'}`,
    `Speaking Intensity: ${scene.speakingIntensity || 'Warm, charming, respectful conversational energy.'}`,
  ].join('\n');

  const voiceAudioBlock = [
    `Voice Profile: ${profile.voiceProfile}`,
    'Narration Mix: Keep narration crystal clear, warm, and prominent throughout the 10 seconds.',
    'Background Music Mix: Subtle and significantly lower than narration (target 12–18%).',
    scene.musicDirection ? `Music Direction: ${scene.musicDirection}` : '',
    scene.audioDirection ? `Audio Notes: ${scene.audioDirection}` : '',
    'Honest Note: Generating a text prompt does not automatically generate synced voice audio or lip-synced video inside this app.',
  ]
    .filter(Boolean)
    .join('\n');

  const cameraAnimationBlock = [
    `Camera Angle: ${scene.cameraAngle}`,
    `Camera Movement: ${scene.cameraMovement}`,
    `Action & Animation Direction: ${scene.actionAndAnimation}`,
    `Transition: ${scene.transition}`,
    options.prevSceneTitle
      ? `Previous Scene Continuity (following "${options.prevSceneTitle}"): Open smoothly from the prior visual rhythm.`
      : 'Opening Continuity: Engaging establishing hook right at 0.0s.',
    options.nextSceneTitle
      ? `Next Scene Continuity (leading into "${options.nextSceneTitle}"): Resolve motion cleanly into "${scene.transition}".`
      : 'Closing Continuity: Clean, confident final hold.',
  ].join('\n');

  const negativeBlock = [
    'Do NOT add subtitles, captions, random on-screen text, logos, or watermarks.',
    'Do NOT generate a different person, alter facial identity, swap hairstyles/beards, or distort hands/anatomy.',
    'Do NOT place the presenter inside Layer A main visuals.',
    'Do NOT recreate copyrighted scenes shot-for-shot.',
    'Do NOT include unrelated visuals, flicker, stretched frames, or abrupt jump cuts.',
  ].join('\n');

  return [
    `KIDZORO CREATIONS — STANDALONE SCENE PROMPT (SCENE ${sceneNum})`,
    '',
    'SECTION A — SCENE INFORMATION',
    `Project: ${project.contentTitle} (${project.projectName})`,
    `Category: ${project.category}`,
    `Scene Number: ${sceneNum} (${timeRange})`,
    `Scene Title: ${scene.title}`,
    scene.sceneObjective ? `Scene Objective: ${scene.sceneObjective}` : '',
    `Duration: 10 seconds`,
    `Language: ${s.language}`,
    `Aspect Ratio: ${s.aspectRatio}`,
    `Review Style: ${s.scriptStyle}`,
    '',
    'SECTION B — MAIN CINEMATIC VISUAL (80–85%)',
    layerADesc,
    '',
    'SECTION C — PERMANENT KIDZORO HOST PiP (15–20%)',
    layerBDesc,
    '',
    ...(() => {
      if (!showHostPip) return [];
      const check = validateHostPipPrompt(
        `SECTION B — MAIN CINEMATIC VISUAL (80–85%)\n${layerADesc}\n\nSECTION C — PERMANENT KIDZORO HOST PiP (15–20%)\n${layerBDesc}`,
        { hostPipEnabled: true, hostTemplateEnabled: true, position: pipPosition }
      );
      return check.valid
        ? []
        : ['HOST PiP VALIDATION WARNINGS:', ...check.errors.map((e) => `- ${e}`), ''];
    })(),
    'SECTION D — STRICT SAME-PERSON IDENTITY LOCK',
    identityLock,
    '',
    dialogueHeading,
    scene.narration,
    '',
    'SECTION F — FACIAL EXPRESSIONS AND HAND GESTURES',
    expressionsBlock,
    '',
    'SECTION G — VOICE AND AUDIO DIRECTION',
    voiceAudioBlock,
    '',
    'SECTION H — CAMERA MOVEMENT AND ANIMATION',
    cameraAnimationBlock,
    '',
    'SECTION I — NEGATIVE INSTRUCTIONS',
    negativeBlock,
    '',
  ]
    .filter((line, idx, arr) => !(line === '' && arr[idx - 1] === ''))
    .join('\n');
}

export function downloadSingleScenePromptTxt(
  project: Project,
  scene: Scene,
  options: ScenePromptExportOptions = {}
): string {
  const filename = buildScenePromptFilename(project, scene);
  const text = buildStandaloneScenePromptText(project, scene, options);
  const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
  triggerBlobDownload(blob, filename);
  return filename;
}

export function downloadMainScenePromptTxt(
  project: Project,
  scene: Scene,
  options: ScenePromptExportOptions = {}
): string {
  const filename = buildMainScenePromptFilename(project, scene);
  const text = buildMainScenePromptText(project, scene, options);
  const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
  triggerBlobDownload(blob, filename);
  return filename;
}

export function downloadHostScenePromptTxt(
  project: Project,
  scene: Scene,
  options: ScenePromptExportOptions = {}
): string {
  const filename = buildHostScenePromptFilename(project, scene);
  const text = buildHostScenePromptText(project, scene, options);
  const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
  triggerBlobDownload(blob, filename);
  return filename;
}

export function downloadApprovedScriptTxt(project: Project): string {
  const titleSlug = pascalTitleSlug(project.contentTitle || project.projectName);
  const filename = `KidZoro_${titleSlug}_Approved_Script_${project.reviewSettings.language}.txt`;
  const script = (project.approvedScript || project.editedScript || project.generatedScript || '').trim();
  const body = [
    `KIDZORO CREATIONS — APPROVED ${project.reviewSettings.language.toUpperCase()} REVIEW SCRIPT`,
    `Title: ${project.contentTitle} (${project.category})`,
    `Duration Target: ${project.reviewSettings.duration} min | Style: ${project.reviewSettings.scriptStyle}`,
    '----------------------------------------------------------------',
    '',
    script,
    '',
  ].join('\n');
  const blob = new Blob([body], { type: 'text/plain;charset=utf-8' });
  triggerBlobDownload(blob, filename);
  return filename;
}

export function buildCommonHostTemplatePrompt(
  profile: PresenterProfileConfig = DEFAULT_PRESENTER_PROFILE,
  referencePhotoCount = 0
): string {
  const hostLabel = profile.name?.trim() || 'KidZoro Host';
  const attachNote =
    referencePhotoCount > 0
      ? `Attach your saved ${hostLabel} portrait reference photo first (${referencePhotoCount} saved reference image${referencePhotoCount === 1 ? '' : 's'} available locally in browser IndexedDB).`
      : `Attach your saved ${hostLabel} portrait reference photo as primary facial identity authority (text alone cannot guarantee exact facial likeness).`;

  const lines: string[] = [
    `KIDZORO CREATIONS — PERMANENT GLOBAL HOST TEMPLATE`,
    `================================================================`,
    ...(profile.name?.trim() ? [`HOST NAME: ${profile.name.trim()}`, ``] : []),
    `IDENTITY LOCK (PRIMARY AUTHORITY: SUPPLIED REFERENCE PHOTO):`,
    attachNote,
    `- Preserve exact facial structure, eyes, eyebrows, nose, lips, jawline, and proportions.`,
    `- Preserve exact hairstyle, hairline, beard, moustache, and natural skin tone.`,
    `- Do NOT create a different person, redesign the face, or over-beautify.`,
    ``,
  ];

  if (profile.characterDescription?.trim()) {
    lines.push(`COMMON HOST CHARACTER DESCRIPTION:`, profile.characterDescription.trim(), ``);
  }
  lines.push(`APPEARANCE DESCRIPTION:`, profile.appearance, ``);
  lines.push(`PERMANENT SIGNATURE OUTFIT:`, profile.signatureOutfit, ``);
  if (profile.personalityStyle?.trim()) {
    lines.push(`PERSONALITY & PRESENTATION STYLE:`, profile.personalityStyle.trim(), ``);
  }
  lines.push(`PERMANENT CREATOR STUDIO ENVIRONMENT:`, profile.studioEnvironment, ``);
  if (profile.cameraFraming?.trim()) {
    lines.push(`CAMERA FRAMING & POSITIONING:`, profile.cameraFraming.trim(), ``);
  }
  lines.push(`VOICE & NARRATION INSTRUCTIONS (REFERENCE ONLY):`, profile.voiceProfile, ``);
  lines.push(`IDENTITY CONSISTENCY INSTRUCTIONS:`, profile.consistencyInstructions, ``);
  if (profile.additionalInstructions?.trim()) {
    lines.push(`ADDITIONAL REUSABLE INSTRUCTIONS:`, profile.additionalInstructions.trim(), ``);
  }
  lines.push(
    `SCENE EXPRESSION OPTIONS (CHOOSE ONE MATCHING NARRATION):`,
    `Curious | Excited | Surprised | Humorous | Thoughtful | Suspenseful | Emotional | Confident`,
    ``,
    `LIMITATIONS NOTE:`,
    `- Text instructions alone cannot guarantee exact facial likeness or exact Tamil lip-sync.`,
    `- Always attach your approved portrait reference image manually when supported by your Gemini workflow.`,
    `- Reference images stay local in browser IndexedDB and are never uploaded automatically to AI providers.`,
    `- Editing this global template does NOT alter previously generated or approved scene prompts.`,
    `- Keep each generated clip to one continuous shot with one clear action.`
  );
  return lines.join('\n');
}

export function downloadCommonHostTemplateTxt(
  profile: PresenterProfileConfig = DEFAULT_PRESENTER_PROFILE,
  referencePhotoCount = 0,
  project?: Project | null
): string {
  const text = buildCommonHostTemplatePrompt(profile, referencePhotoCount);
  const titleSlug = project ? pascalTitleSlug(project.contentTitle || project.projectName) : '';
  const filename = titleSlug
    ? `KidZoro_${titleSlug}_Host_Template.txt`
    : `KidZoro_Host_Template.txt`;
  const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
  triggerBlobDownload(blob, filename);
  return filename;
}

export async function downloadAllScenePromptsZip(
  project: Project,
  scenes: Scene[],
  options: Omit<ScenePromptExportOptions, 'prevSceneTitle' | 'nextSceneTitle'> = {}
): Promise<string> {
  const zip = new JSZip();
  const titleSlug = pascalTitleSlug(project.contentTitle || project.projectName);
  const spec = resolveWorkflowSpec(project.reviewSettings.geminiWorkflow);
  const clipSec = resolveClipDuration(
    project.reviewSettings.geminiWorkflow,
    project.reviewSettings.clipDurationSeconds
  );
  const folder = zip.folder(`KidZoro_${titleSlug}_Prompts`) || zip;

  const readme = [
    `KIDZORO CREATIONS — GEMINI PROMPT PACK`,
    `Project: ${project.contentTitle} (${project.projectName})`,
    `Workflow: ${spec.label}`,
    `Total Scenes: ${scenes.length} × ${clipSec} seconds (${project.reviewSettings.duration} minutes)`,
    `Language: ${project.reviewSettings.language} | Aspect Ratio: ${project.reviewSettings.aspectRatio}`,
    '',
    'FILES INCLUDED:',
    '- Common_Host_Template.txt → Permanent reusable KidZoro Host identity, outfit & studio instructions',
    '- Scene_XX.txt             → Standalone ready-to-paste prompt for each scene',
    '- KidZoro_<Title>_Approved_Script.txt → Complete approved narration reference',
    '',
    'SEPARATE LAYER FILES (IN /layers/):',
    '- KidZoro_<Title>_Scene_XX_Main.txt  → Layer A standalone cinematic visual (NO presenter)',
    '- KidZoro_<Title>_Scene_XX_Host.txt  → Layer B standalone KidZoro Host clip (attach reference photos)',
    '',
    'DOCUMENTED WORKFLOW LIMITATIONS:',
    `- ${spec.limitationsNote}`,
    `- ${spec.supportsNativeAudioNote}`,
    '- Text instructions alone cannot guarantee exact facial likeness; always attach saved portrait reference photos.',
    '- Generate clips manually in Gemini, then upload them to Combine Video inside KidZoro Creations.',
  ].join('\n');

  folder.file('README_GEMINI_WORKFLOW.txt', readme);
  folder.file(
    'Common_Host_Template.txt',
    buildCommonHostTemplatePrompt(
      options.presenterProfile || DEFAULT_PRESENTER_PROFILE,
      options.referencePhotoCount ?? 0
    )
  );
  folder.file(
    `KidZoro_${titleSlug}_Approved_Script.txt`,
    (project.approvedScript || project.editedScript || project.generatedScript || '').trim()
  );

  const layersFolder = folder.folder('layers') || folder;
  scenes.forEach((scene, idx) => {
    const num = String(scene.sceneNumber).padStart(2, '0');
    const opts = {
      ...options,
      prevSceneTitle: scenes[idx - 1]?.title,
      nextSceneTitle: scenes[idx + 1]?.title,
    };
    folder.file(`Scene_${num}.txt`, buildStandaloneScenePromptText(project, scene, opts));
    layersFolder.file(
      buildMainScenePromptFilename(project, scene),
      buildMainScenePromptText(project, scene, opts)
    );
    layersFolder.file(
      buildHostScenePromptFilename(project, scene),
      buildHostScenePromptText(project, scene, opts)
    );
  });

  const zipBlob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
  const zipName = `KidZoro_${titleSlug}_All_Prompts.zip`;
  triggerBlobDownload(zipBlob, zipName);
  return zipName;
}

export async function buildApprovedPromptsZipBlob(
  project: Project,
  scenes: Scene[],
  options: Omit<ScenePromptExportOptions, 'prevSceneTitle' | 'nextSceneTitle'> = {}
): Promise<{ blob: Blob; zipName: string; approvedCount: number; fileNames: string[] }> {
  const approvedScenes = getApprovedScenesForExport(scenes);
  if (approvedScenes.length === 0) {
    throw new Error('Approve at least one scene prompt before downloading the approved prompts ZIP.');
  }

  const zip = new JSZip();
  const titleSlug = pascalTitleSlug(project.contentTitle || project.projectName);
  const spec = resolveWorkflowSpec(project.reviewSettings.geminiWorkflow);
  const clipSec = resolveClipDuration(
    project.reviewSettings.geminiWorkflow,
    project.reviewSettings.clipDurationSeconds
  );
  const folderName = `KidZoro_${titleSlug}_Approved_Prompts`;
  const folder = zip.folder(folderName) || zip;
  const fileNames: string[] = [];

  const readme = [
    `KIDZORO CREATIONS — APPROVED GEMINI PROMPTS`,
    `Project: ${project.contentTitle} (${project.projectName})`,
    `Workflow: ${spec.label} | Clip Duration: ${clipSec}s | Aspect Ratio: ${project.reviewSettings.aspectRatio}`,
    `Approved Prompts Included: ${approvedScenes.length} / ${scenes.length}`,
    '',
    'INCLUDED APPROVED SCENES:',
    ...approvedScenes.map(
      (s) =>
        `- Scene_${String(s.sceneNumber).padStart(2, '0')}.txt (${formatTimecode(s.startTime)}–${formatTimecode(s.endTime)})`
    ),
    '',
    'NOTE: Only explicitly approved scene prompts are included in this archive.',
  ].join('\n');

  folder.file('README_APPROVED_PROMPTS.txt', readme);
  folder.file(
    'Common_Host_Template.txt',
    buildCommonHostTemplatePrompt(
      options.presenterProfile || DEFAULT_PRESENTER_PROFILE,
      options.referencePhotoCount ?? 0
    )
  );

  for (const scene of approvedScenes) {
    const num = String(scene.sceneNumber).padStart(2, '0');
    const fileName = `Scene_${num}_Approved_Prompt.txt`;
    const idx = scenes.findIndex((s) => s.id === scene.id);
    const body = buildStandaloneScenePromptText(project, scene, {
      ...options,
      prevSceneTitle: idx > 0 ? scenes[idx - 1]?.title : undefined,
      nextSceneTitle: idx >= 0 && idx < scenes.length - 1 ? scenes[idx + 1]?.title : undefined,
    });
    folder.file(fileName, body);
    fileNames.push(fileName);
  }

  const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
  const zipName = `KidZoro_${titleSlug}_Approved_Prompts.zip`;
  return { blob, zipName, approvedCount: approvedScenes.length, fileNames };
}

export async function downloadApprovedPromptsZip(
  project: Project,
  scenes: Scene[],
  options: Omit<ScenePromptExportOptions, 'prevSceneTitle' | 'nextSceneTitle'> = {}
): Promise<{ zipName: string; approvedCount: number }> {
  const { blob, zipName, approvedCount } = await buildApprovedPromptsZipBlob(project, scenes, options);
  triggerBlobDownload(blob, zipName);
  return { zipName, approvedCount };
}

export function buildAllPromptsText(
  project: Project,
  scenes: Scene[],
  options: Omit<ScenePromptExportOptions, 'prevSceneTitle' | 'nextSceneTitle'> = {}
): string {
  const s = project.reviewSettings;
  const header = [
    `KIDZORO CREATIONS — COMPLETE GEMINI VIDEO PROMPT PACK`,
    `Project: ${project.projectName}`,
    `Title: ${project.contentTitle}`,
    `Category: ${project.category}`,
    `Format: ${s.aspectRatio} | Duration: ${s.duration} minutes (${scenes.length} scenes × 10s)`,
    `Language: ${s.language} | Style: ${s.scriptStyle} | Narration: ${s.narrationStyle}`,
    `Spoiler-Free: ${s.spoilerFree ? 'Yes' : 'No'} | Approved Script Version: v${project.approvedVersion || 0}`,
    `Generated: ${new Date().toLocaleString()}`,
    `================================================================`,
    '',
  ];

  const body = scenes.map((scene, idx) =>
    [
      buildStandaloneScenePromptText(project, scene, {
        ...options,
        prevSceneTitle: scenes[idx - 1]?.title,
        nextSceneTitle: scenes[idx + 1]?.title,
      }),
      '----------------------------------------------------------------',
      '',
    ].join('\n')
  );

  return [...header, ...body].join('\n');
}

export function downloadPromptsTxt(
  project: Project,
  scenes: Scene[],
  options: Omit<ScenePromptExportOptions, 'prevSceneTitle' | 'nextSceneTitle'> = {}
): void {
  const text = buildAllPromptsText(project, scenes, options);
  const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
  triggerBlobDownload(blob, `${safeFileSlug(project.projectName)}-prompts.txt`);
}

export function downloadSceneBreakdownJson(project: Project, scenes: Scene[]): void {
  const payload = {
    studio: 'KidZoro Creations',
    exportedAt: new Date().toISOString(),
    project: {
      id: project.id,
      projectName: project.projectName,
      category: project.category,
      contentTitle: project.contentTitle,
      approvedVersion: project.approvedVersion,
      reviewSettings: project.reviewSettings,
    },
    scenes: scenes.map((s) => ({
      sceneNumber: s.sceneNumber,
      startTime: s.startTime,
      endTime: s.endTime,
      duration: s.duration,
      title: s.title,
      narration: s.narration,
      visualDescription: s.visualDescription,
      characterAppearance: s.characterAppearance,
      environment: s.environment,
      cameraAngle: s.cameraAngle,
      cameraMovement: s.cameraMovement,
      lighting: s.lighting,
      atmosphere: s.atmosphere,
      actionAndAnimation: s.actionAndAnimation,
      compositionMode: s.compositionMode || 'presenter_split',
      presenterRequired: Boolean(s.presenterRequired),
      presenterExpression: s.presenterExpression || '',
      presenterGesture: s.presenterGesture || '',
      presenterPosition: s.presenterPosition || 'top_right',
      musicDirection: s.musicDirection || '',
      audioDirection: s.audioDirection || '',
      cinematicPrompt: s.cinematicPrompt || '',
      presenterPrompt: s.presenterPrompt || '',
      videoPrompt: s.videoPrompt,
      transition: s.transition,
      status: s.status,
    })),
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  triggerBlobDownload(blob, `${safeFileSlug(project.projectName)}-scenes.json`);
}

export function downloadScriptPdf(project: Project, scenes: Scene[]): void {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const marginX = 48;
  const maxWidth = doc.internal.pageSize.getWidth() - marginX * 2;
  const pageHeight = doc.internal.pageSize.getHeight();
  let y = 56;

  const ensureSpace = (needed: number) => {
    if (y + needed > pageHeight - 48) {
      doc.addPage();
      y = 56;
    }
  };

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(20);
  doc.setTextColor(25, 25, 45);
  doc.text('KidZoro Creations', marginX, y);
  y += 22;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(11);
  doc.setTextColor(90, 90, 120);
  doc.text('Your Stories. Your Vision. Your Creation.', marginX, y);
  y += 28;

  doc.setDrawColor(210, 210, 225);
  doc.line(marginX, y, marginX + maxWidth, y);
  y += 22;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.setTextColor(20, 20, 35);
  doc.text(project.projectName, marginX, y);
  y += 18;

  const s = project.reviewSettings;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(70, 70, 95);
  doc.text(
    `Title: ${project.contentTitle}  |  Duration: ${s.duration} min  |  Language: ${s.language}  |  Format: ${s.aspectRatio}`,
    marginX,
    y
  );
  y += 15;
  doc.text(
    `Style: ${s.scriptStyle}  |  Narration: ${s.narrationStyle}  |  Spoiler-Free: ${s.spoilerFree ? 'Yes' : 'No'}  |  Approved: v${project.approvedVersion || 0}`,
    marginX,
    y
  );
  y += 28;

  const scriptText =
    project.approvedScript || project.editedScript || project.generatedScript || 'No script generated yet.';
  const containsNonLatin = /[^\u0000-\u024F\u2000-\u206F]/.test(scriptText);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(25, 25, 45);
  doc.text('Voice-over Script', marginX, y);
  y += 18;

  if (containsNonLatin) {
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(9.5);
    doc.setTextColor(120, 60, 40);
    const note = doc.splitTextToSize(
      'Note: Non-Latin script characters (such as Tamil Unicode) may not render with the built-in PDF Helvetica font. Use the TXT / ZIP export for full Unicode fidelity.',
      maxWidth
    );
    doc.text(note, marginX, y);
    y += note.length * 13 + 10;
  }

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10.5);
  doc.setTextColor(35, 35, 50);
  const paragraphs = scriptText.split(/\n+/);
  for (const para of paragraphs) {
    const lines = doc.splitTextToSize(para, maxWidth);
    ensureSpace(lines.length * 15 + 10);
    doc.text(lines, marginX, y);
    y += lines.length * 15 + 10;
  }

  if (scenes.length > 0) {
    ensureSpace(40);
    y += 12;
    doc.setDrawColor(210, 210, 225);
    doc.line(marginX, y, marginX + maxWidth, y);
    y += 22;

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.setTextColor(25, 25, 45);
    doc.text(`Scene Breakdown (${scenes.length} Scenes)`, marginX, y);
    y += 20;

    for (const sc of scenes) {
      ensureSpace(75);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10.5);
      doc.setTextColor(40, 30, 90);
      doc.text(
        `Scene ${String(sc.sceneNumber).padStart(2, '0')} (${formatTimecode(sc.startTime)}–${formatTimecode(sc.endTime)}) — ${sc.title}`,
        marginX,
        y
      );
      y += 14;

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9.5);
      doc.setTextColor(45, 45, 60);
      const narLines = doc.splitTextToSize(`Narration: ${sc.narration}`, maxWidth);
      ensureSpace(narLines.length * 13 + 8);
      doc.text(narLines, marginX, y);
      y += narLines.length * 13 + 6;

      const camLines = doc.splitTextToSize(
        `Camera: ${sc.cameraAngle} / ${sc.cameraMovement}  |  Lighting: ${sc.lighting}  |  Transition: ${sc.transition}`,
        maxWidth
      );
      ensureSpace(camLines.length * 13 + 12);
      doc.setTextColor(95, 95, 115);
      doc.text(camLines, marginX, y);
      y += camLines.length * 13 + 12;
    }
  }

  doc.save(`${safeFileSlug(project.projectName)}-script.pdf`);
}
