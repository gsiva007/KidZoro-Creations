import type { Scene } from './types.ts';

export type ScenePromptState = 'locked' | 'pending' | 'generating' | 'ready' | 'approved';

export const SCENE_PROMPT_STATE_LABELS: Record<ScenePromptState, string> = {
  locked: 'Locked',
  pending: 'Prompt Pending',
  generating: 'Generating',
  ready: 'Prompt Ready',
  approved: 'Approved',
};

export interface PromptWorkflowSummary {
  total: number;
  approved: number;
  ready: number;
  pending: number;
  locked: number;
  currentSceneNumber: number | null;
  progressPercent: number;
}

export function sortScenesSequentially<T extends Pick<Scene, 'sceneNumber'>>(scenes: T[]): T[] {
  return [...scenes].sort((a, b) => a.sceneNumber - b.sceneNumber);
}

export function getScenePromptText(
  scene: Pick<Scene, 'videoPrompt' | 'cinematicPrompt' | 'presenterPrompt' | 'visualDescription'>
): string {
  return (
    scene.videoPrompt?.trim() ||
    scene.cinematicPrompt?.trim() ||
    scene.presenterPrompt?.trim() ||
    scene.visualDescription?.trim() ||
    ''
  );
}

export function hasScenePromptContent(
  scene: Pick<Scene, 'videoPrompt' | 'cinematicPrompt' | 'presenterPrompt' | 'visualDescription'>
): boolean {
  return getScenePromptText(scene).length > 0;
}

/** A scene is Approved only when explicitly marked approved AND it has non-empty prompt content. */
export function isScenePromptApproved(
  scene: Pick<
    Scene,
    'promptMarkedGenerated' | 'videoPrompt' | 'cinematicPrompt' | 'presenterPrompt' | 'visualDescription'
  >
): boolean {
  return Boolean(scene.promptMarkedGenerated && hasScenePromptContent(scene));
}

/**
 * Only Scene 1 (index 0) is initially unlocked.
 * Each subsequent scene unlocks strictly after the immediately preceding scene is approved.
 */
export function isSceneUnlocked(
  orderedScenes: Array<
    Pick<
      Scene,
      'promptMarkedGenerated' | 'videoPrompt' | 'cinematicPrompt' | 'presenterPrompt' | 'visualDescription'
    >
  >,
  index: number
): boolean {
  if (index <= 0) return index === 0;
  if (index >= orderedScenes.length) return false;
  return isScenePromptApproved(orderedScenes[index - 1]);
}

export function getScenePromptState(
  orderedScenes: Array<
    Pick<
      Scene,
      | 'id'
      | 'promptMarkedGenerated'
      | 'videoPrompt'
      | 'cinematicPrompt'
      | 'presenterPrompt'
      | 'visualDescription'
    >
  >,
  index: number,
  generatingSceneId: string | null = null
): ScenePromptState {
  const scene = orderedScenes[index];
  if (!scene) return 'locked';
  if (generatingSceneId && scene.id === generatingSceneId) return 'generating';
  if (!isSceneUnlocked(orderedScenes, index)) return 'locked';
  if (isScenePromptApproved(scene)) return 'approved';
  if (hasScenePromptContent(scene)) return 'ready';
  return 'pending';
}

export function getPromptWorkflowSummary(
  scenes: Array<
    Pick<
      Scene,
      | 'id'
      | 'sceneNumber'
      | 'promptMarkedGenerated'
      | 'videoPrompt'
      | 'cinematicPrompt'
      | 'presenterPrompt'
      | 'visualDescription'
    >
  >,
  generatingSceneId: string | null = null
): PromptWorkflowSummary {
  const ordered = sortScenesSequentially(scenes);
  const total = ordered.length;
  let approved = 0;
  let ready = 0;
  let pending = 0;
  let locked = 0;
  let currentSceneNumber: number | null = null;

  ordered.forEach((scene, idx) => {
    const state = getScenePromptState(ordered, idx, generatingSceneId);
    if (state === 'approved') {
      approved += 1;
    } else if (state === 'ready') {
      ready += 1;
      if (currentSceneNumber === null) currentSceneNumber = scene.sceneNumber;
    } else if (state === 'pending' || state === 'generating') {
      pending += 1;
      if (currentSceneNumber === null) currentSceneNumber = scene.sceneNumber;
    } else {
      locked += 1;
    }
  });

  return {
    total,
    approved,
    ready,
    pending: pending + ready + locked,
    locked,
    currentSceneNumber,
    progressPercent: total > 0 ? Math.round((approved / total) * 100) : 0,
  };
}

/** Returns only approved scenes in ascending scene order for ZIP export. */
export function getApprovedScenesForExport<T extends Scene>(scenes: T[]): T[] {
  return sortScenesSequentially(scenes).filter((scene) => isScenePromptApproved(scene));
}

export interface ScenePromptContextInput {
  projectTitle: string;
  category: string;
  language: string;
  aspectRatio: string;
  visualStyle: string;
  durationSeconds: number;
  workflowLabel: string;
  sceneNumber: number;
  startTime: number;
  endTime: number;
  narrationSegment: string;
  approvedScript?: string;
  prevTitle?: string;
  nextTitle?: string;
  prevSceneContinuity?: string;
  categoryVisualGuidance?: string;
  hostTemplateName?: string;
  hostCommonInstructions?: string;
  includeHostTemplate?: boolean;
}

/**
 * Builds the single-scene AI prompt generation context.
 * Uses the approved complete script strictly as continuity context while keeping
 * the selected scene's narration segment as the primary visual source.
 */
export function buildSingleScenePromptContext(input: ScenePromptContextInput): string {
  const lines: string[] = [
    `TITLE: ${input.projectTitle} (${input.category})`,
    `VISUAL STYLE: ${input.visualStyle}`,
    `TARGET WORKFLOW: ${input.workflowLabel} (${input.durationSeconds}s, ${input.aspectRatio})`,
    `SPOKEN LANGUAGE: ${input.language}`,
    `SCENE ${input.sceneNumber} (${input.startTime}s–${input.endTime}s)`,
  ];

  if (input.categoryVisualGuidance?.trim()) {
    lines.push(input.categoryVisualGuidance.trim());
  }
  if (input.prevTitle) lines.push(`PREVIOUS SCENE: ${input.prevTitle}`);
  if (input.prevSceneContinuity?.trim()) {
    lines.push(`PREVIOUS SCENE CONTINUITY: ${input.prevSceneContinuity.trim()}`);
  }
  if (input.nextTitle) lines.push(`NEXT SCENE: ${input.nextTitle}`);

  if (input.includeHostTemplate !== false && input.hostCommonInstructions?.trim()) {
    lines.push(
      `HOST TEMPLATE COMMON INSTRUCTIONS (${input.hostTemplateName || 'KidZoro Host'} — reference only; do NOT repeat full physical host description in every scene): ${input.hostCommonInstructions.trim()}`
    );
  }

  if (input.approvedScript?.trim()) {
    const snippet = input.approvedScript.trim().slice(0, 6000);
    lines.push(
      'CONTINUITY CONTEXT — APPROVED COMPLETE SCRIPT (do NOT include the full script in the generated prompt and do NOT alter any wording):',
      snippet
    );
  }

  lines.push(
    `PRIMARY SOURCE FOR VISUALS — SELECTED SCENE ${input.sceneNumber} NARRATION (${input.language} — preserve verbatim, do NOT translate or rewrite):`,
    input.narrationSegment.trim()
  );

  return lines.join('\n');
}
