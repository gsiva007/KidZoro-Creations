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
import {
  buildConciseScenePrompt,
  buildReusableHostPipInstruction,
  HOST_MANUAL_ATTACHMENT_REMINDER,
  stripContradictoryHostPhrases,
} from '../../shared/visualPromptTemplate.ts';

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
  const layoutMode = options.pipConfig?.layoutMode === 'pip_corner' ? 'pip_corner' : 'split_30_70';
  const promptBody = (scene.cinematicPrompt || scene.visualDescription || '').trim();
  const report = validateGeminiPrompt(promptBody, 'main', s, options.referencePhotoCount ?? 0, {
    hostPipEnabled: !hostPresence.isBrollOnly,
    hostTemplateEnabled: s.includeHostTemplate !== false,
    position: scene.presenterPosition || options.pipConfig?.position || 'top_left',
    layoutMode,
  });

  return [
    layoutMode === 'split_30_70' && hostEnabled
      ? `KIDZORO CREATIONS — SCENE ${sceneNum} RIGHT-SIDE CINEMATIC VISUAL PROMPT (70% · SECTION B)`
      : `KIDZORO CREATIONS — SCENE ${sceneNum} MAIN CINEMATIC PROMPT (SECTION B)`,
    `Title: ${project.contentTitle} (${project.category})`,
    `Workflow: ${spec.label} | Duration: ${clipSec}s | Aspect Ratio: ${s.aspectRatio} | ${spec.fps} FPS`,
    `Scene: ${sceneNum} — ${scene.title} (${formatTimecode(scene.startTime)}–${formatTimecode(scene.endTime)})`,
    hostEnabled
      ? layoutMode === 'split_30_70'
        ? 'NOTE: Fixed 30:70 split-screen — RIGHT 70% full height is reserved exclusively for this cinematic story visual. Keep no host inside this panel (KidZoro Host stays fixed on the LEFT 30%).'
        : 'NOTE: Main cinematic visuals occupy approximately 80–85% of the frame. No presenter inside the main cinematic visual; the KidZoro Host appears in the separate Section C PiP window.'
      : 'NOTE: Pure cinematic B-roll scene (no presenter or host in frame).',
    '----------------------------------------------------------------',
    '',
    promptBody,
    '',
    '----------------------------------------------------------------',
    `Narration Reference (${s.language} — for creator review only; do NOT alter approved wording):`,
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
  const pipPosition = scene.presenterPosition || options.pipConfig?.position || 'top_right';
  const pipLabel = PRESENTER_POSITION_LABELS[pipPosition];
  const photoCount = options.referencePhotoCount ?? 0;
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

  const layoutMode = options.pipConfig?.layoutMode === 'pip_corner' ? 'pip_corner' : 'split_30_70';
  const hostPresence = resolveSceneHostPresence(scene);
  const hostEnabled = s.includeHostTemplate !== false;
  const promptBody = !hostEnabled
    ? 'Global Host Template is disabled for this project — no host clip is required for this scene.'
    : hostPresence.isBrollOnly
      ? 'This scene is explicitly set to Cinematic B-Roll Only — no host clip is required.'
      : cleanedHost && /reproduce the exact same kidzoro host/i.test(cleanedHost) && (layoutMode === 'pip_corner' || /30%|left[- ]side/i.test(cleanedHost))
        ? cleanedHost
        : [
            buildReusableHostPipInstruction(pipPosition, layoutMode),
            cleanedHost && !/reproduce the exact same kidzoro host/i.test(cleanedHost)
              ? `Delivery: ${stripContradictoryHostPhrases(cleanedHost)}`
              : `Delivery: ${scene.presenterExpression || 'Match emotion of narration'}, steady eye contact, blinking, and ${scene.presenterGesture || 'subtle conversational hand gestures'}.`,
            `Manual reference note (${photoCount} saved locally): ${HOST_MANUAL_ATTACHMENT_REMINDER}`,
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
          layoutMode,
        });

  return [
    layoutMode === 'split_30_70'
      ? `KIDZORO CREATIONS — SCENE ${sceneNum} LEFT-SIDE KIDZORO HOST PROMPT (30% · SECTION C)`
      : `KIDZORO CREATIONS — SCENE ${sceneNum} PERMANENT HOST PiP PROMPT (SECTION C)`,
    `Title: ${project.contentTitle} (${project.category})`,
    `Workflow: ${spec.label} | Duration: ${clipSec}s | Aspect Ratio: ${s.aspectRatio} | Max Ref Images: ${spec.maxReferenceImages}`,
    `Scene: ${sceneNum} — ${scene.title} (${formatTimecode(scene.startTime)}–${formatTimecode(scene.endTime)})`,
    layoutMode === 'split_30_70'
      ? 'Layout: Fixed LEFT-side split-screen panel | Width: Exactly 30% of 16:9 frame at full height'
      : `PiP Position: ${pipLabel} corner | Size: Approximately 15–20% of the screen`,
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
  const pipPosition = scene.presenterPosition || options.pipConfig?.position || 'top_right';
  const photoCount = options.referencePhotoCount ?? 0;
  const hostPresence = resolveSceneHostPresence(scene);
  const hostEnabled = s.includeHostTemplate !== false;
  const clipSec = scene.duration || resolveClipDuration(s.geminiWorkflow, s.clipDurationSeconds);

  const mainVisualParts: string[] = [];
  if (scene.cinematicPrompt?.trim()) {
    mainVisualParts.push(scene.cinematicPrompt.trim());
  } else {
    const fallback = [
      scene.visualDescription?.trim(),
      scene.characterAppearance?.trim(),
      scene.environment?.trim(),
      scene.cameraAngle?.trim(),
      scene.cameraMovement?.trim(),
      scene.lighting?.trim(),
    ]
      .filter(Boolean)
      .join('. ');
    if (fallback) mainVisualParts.push(fallback);
  }

  const hostActionCue = [
    scene.presenterExpression?.trim(),
    scene.eyeAndHeadMovement?.trim(),
    scene.presenterGesture?.trim(),
  ]
    .filter(Boolean)
    .join(', ');

  const audioCue = [
    scene.audioDirection?.trim() || `Clear ${s.language} narration`,
    scene.musicDirection?.trim(),
  ]
    .filter(Boolean)
    .join(' — ');

  const layoutMode = options.pipConfig?.layoutMode === 'pip_corner' ? 'pip_corner' : 'split_30_70';
  const promptText = buildConciseScenePrompt({
    projectTitle: project.contentTitle,
    category: project.category,
    media: project.contentMetadata,
    sceneNumber: scene.sceneNumber,
    sceneTitle: scene.title,
    durationSeconds: clipSec,
    aspectRatio: s.aspectRatio,
    language: s.language,
    narration: scene.narration,
    mainVisual: mainVisualParts.join(' '),
    hostActionCue: hostActionCue || undefined,
    prevContinuity: options.prevSceneTitle
      ? `Follows Scene "${options.prevSceneTitle}" — maintain character/style continuity and switch location only when narration shifts`
      : undefined,
    audioCue: audioCue || undefined,
    hostPipEnabled: !hostPresence.isBrollOnly,
    hostTemplateEnabled: hostEnabled,
    layoutMode,
    pipPosition,
    referencePhotoCount: photoCount,
  });

  if (hostEnabled && !hostPresence.isBrollOnly) {
    const check = validateHostPipPrompt(promptText, {
      hostPipEnabled: true,
      hostTemplateEnabled: true,
      position: pipPosition,
      layoutMode,
    });
    if (!check.valid) {
      return `${promptText}\n\nHOST SPLIT-SCREEN VALIDATION WARNINGS:\n${check.errors.map((e) => `- ${e}`).join('\n')}\n`;
    }
  }
  return `${promptText}\n`;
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
    `Language: ${project.reviewSettings.language} | Aspect Ratio: ${project.reviewSettings.aspectRatio} | Layout: Fixed 30:70 Split-Screen (Host LEFT 30% · Visual RIGHT 70%)`,
    '',
    'FILES INCLUDED:',
    '- Common_Host_Template.txt → Permanent reusable KidZoro Host identity, outfit & studio instructions',
    '- Scene_XX.txt             → Standalone ready-to-paste prompt for each scene (Sections A–E)',
    '- KidZoro_<Title>_Approved_Script.txt → Complete approved narration reference',
    '',
    'SEPARATE LAYER FILES (IN /layers/):',
    '- KidZoro_<Title>_Scene_XX_Main.txt  → RIGHT 70% standalone cinematic story visual',
    '- KidZoro_<Title>_Scene_XX_Host.txt  → LEFT 30% standalone KidZoro Host clip (attach reference photos)',
    '',
    'DOCUMENTED WORKFLOW LIMITATIONS:',
    `- ${spec.limitationsNote}`,
    `- ${spec.supportsNativeAudioNote}`,
    '- Most AI video generators produce one stream at a time — generate Host (LEFT 30%) and Visual (RIGHT 70%) separately, then combine into a fixed 16:9 30:70 split-screen MP4 via Combine Video (server-side FFmpeg hstack).',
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
