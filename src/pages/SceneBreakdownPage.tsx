import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, ArrowRight, Check, CheckCircle2, Edit3, Lock, RefreshCw, X } from 'lucide-react';
import { useStudio } from '../context/StudioContext.tsx';
import { callRegenerateSceneApi } from '../lib/api.ts';
import { WorkflowStepper } from '../components/WorkflowStepper.tsx';
import { NoProjectPrompt } from '../components/NoProjectPrompt.tsx';
import { ConfirmReplaceScenesModal } from '../components/ConfirmReplaceScenesModal.tsx';
import { hasExistingSceneWork, splitScriptLocally } from '../../shared/sceneSplitter.ts';
import {
  getPromptWorkflowSummary,
  getScenePromptState,
  hasScenePromptContent,
  SCENE_PROMPT_STATE_LABELS,
  sortScenesSequentially,
  type ScenePromptState,
} from '../../shared/scenePromptWorkflow.ts';
import { buildPreviousSceneContinuitySummary } from '../../shared/visualPromptTemplate.ts';
import { logStudioEvent } from '../../shared/logger.ts';
import {
  COMPOSITION_LABELS,
  formatTimecode,
  getExpectedSceneCount,
  PRESENTER_POSITION_LABELS,
  resolveClipDuration,
  resolveSceneHostPresence,
  resolveWorkflowSpec,
  validateHostPipPrompt,
  type CompositionMode,
  type Scene,
} from '../../shared/types.ts';

function compositionBadgeClass(mode: CompositionMode): string {
  if (mode === 'presenter_on_camera') return 'bg-[#8B5CF6]/15 border-[#8B5CF6]/40 text-violet-200';
  if (mode === 'presenter_split') return 'bg-[#3B82F6]/15 border-[#3B82F6]/40 text-blue-200';
  if (mode === 'presenter_reaction') return 'bg-amber-500/15 border-amber-500/40 text-amber-200';
  return 'bg-slate-800 border-slate-700 text-slate-300';
}

export function SceneBreakdownPage() {
  const navigate = useNavigate();
  const {
    activeProject,
    scenes,
    presenterPhotos,
    presenterProfile,
    activePipConfig,
    replaceScenes,
    updateScene,
    pushToast,
  } = useStudio();
  const [regenerating, setRegenerating] = useState(false);
  const [regenSceneId, setRegenSceneId] = useState<string | null>(null);
  const inFlightPromptRef = useRef<string | null>(null);
  const [editingSceneId, setEditingSceneId] = useState<string | null>(null);
  const [editingNarration, setEditingNarration] = useState('');
  const [savingSceneId, setSavingSceneId] = useState<string | null>(null);
  const [confirmReplaceOpen, setConfirmReplaceOpen] = useState(false);
  const [splitWarnings, setSplitWarnings] = useState<string[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!activeProject) {
    return (
      <NoProjectPrompt
        title="No active project selected"
        description="Open a project to inspect its 10-second scene breakdown."
      />
    );
  }

  const workflowSpec = resolveWorkflowSpec(activeProject.reviewSettings.geminiWorkflow);
  const clipSec = resolveClipDuration(
    activeProject.reviewSettings.geminiWorkflow,
    activeProject.reviewSettings.clipDurationSeconds
  );
  const targetCount = getExpectedSceneCount(activeProject.reviewSettings.duration, clipSec);

  const performLocalSplit = async () => {
    setRegenerating(true);
    setErrorMsg(null);
    setSplitWarnings([]);
    try {
      const approvedText = activeProject.approvedScript || activeProject.editedScript;
      const result = splitScriptLocally({
        script: approvedText,
        durationMinutes: activeProject.reviewSettings.duration,
        sceneDurationSeconds: clipSec,
        language: activeProject.reviewSettings.language,
      });

      if (result.scenes.length === 0) {
        const msg =
          result.warnings[0] ||
          'Approved script is empty. Write or generate a script before creating scenes.';
        setErrorMsg(msg);
        pushToast(msg, 'error');
        return;
      }

      await replaceScenes(activeProject.id, result.scenes);
      setSplitWarnings(result.warnings);
      logStudioEvent('SUCCESS', 'SCENES_CREATED', {
        projectId: activeProject.id,
        count: result.actualSceneCount,
        duration: `${result.totalDurationSeconds}s`,
        sceneDuration: `${result.sceneDurationSeconds}s`,
        method: result.method,
      });

      if (result.warnings.length > 0) {
        pushToast(result.warnings[0], 'info');
      } else {
        pushToast(
          `Created ${result.actualSceneCount} local ${result.sceneDurationSeconds}-second scenes (0 AI quota used).`,
          'success'
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to split script locally.';
      setErrorMsg(msg);
      pushToast(msg, 'error');
    } finally {
      setRegenerating(false);
    }
  };

  const handleRegenerateAll = async () => {
    if (!activeProject.scriptApproved) {
      pushToast('Please approve the script in Script Studio first.', 'error');
      navigate('/studio/script');
      return;
    }
    if (scenes.length > 0) {
      setConfirmReplaceOpen(true);
      return;
    }
    await performLocalSplit();
  };

  const handleStartEditNarration = (scene: Scene) => {
    setEditingSceneId(scene.id);
    setEditingNarration(scene.narration);
  };

  const handleSaveNarration = async (scene: Scene) => {
    const trimmed = editingNarration.trim();
    if (!trimmed) {
      pushToast('Narration cannot be empty.', 'error');
      return;
    }
    setSavingSceneId(scene.id);
    try {
      await updateScene({ ...scene, narration: trimmed });
      setEditingSceneId(null);
      pushToast(`Saved Scene ${String(scene.sceneNumber).padStart(2, '0')} narration.`, 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Unable to save narration.', 'error');
    } finally {
      setSavingSceneId(null);
    }
  };

  const orderedScenes = sortScenesSequentially(scenes);
  const promptSummary = getPromptWorkflowSummary(orderedScenes, regenSceneId);

  const stateBadgeStyle = (state: ScenePromptState): string => {
    if (state === 'approved') return 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300';
    if (state === 'ready') return 'bg-[#3B82F6]/15 border-[#3B82F6]/40 text-blue-200';
    if (state === 'generating') return 'bg-[#8B5CF6]/20 border-[#8B5CF6]/50 text-violet-200';
    if (state === 'pending') return 'bg-amber-500/15 border-amber-500/40 text-amber-200';
    return 'bg-slate-800/80 border-slate-700 text-[#9CA3AF]';
  };

  const handleApproveScenePrompt = async (scene: Scene, idx: number) => {
    const state = getScenePromptState(orderedScenes, idx, regenSceneId);
    if (state === 'locked' || !hasScenePromptContent(scene)) {
      pushToast('Generate a prompt for this scene before approving it.', 'info');
      return;
    }
    const hostPresence = resolveSceneHostPresence(scene);
    const hostTemplateOn = activeProject.reviewSettings.includeHostTemplate !== false;
    if (hostTemplateOn && !hostPresence.isBrollOnly) {
      const combined = [
        scene.cinematicPrompt || scene.videoPrompt || '',
        scene.presenterPrompt || '',
      ]
        .filter(Boolean)
        .join('\n\n');
      const pipCheck = validateHostPipPrompt(combined, {
        hostPipEnabled: true,
        hostTemplateEnabled: true,
        position: scene.presenterPosition || activePipConfig.position,
      });
      if (!pipCheck.valid) {
        pushToast(
          `Cannot approve Scene ${String(scene.sceneNumber).padStart(2, '0')} yet: ${pipCheck.errors[0]} Regenerate or switch this scene to Cinematic B-Roll Only.`,
          'error'
        );
        return;
      }
    }
    try {
      await updateScene({ ...scene, promptMarkedGenerated: true });
      const nextScene = orderedScenes[idx + 1];
      pushToast(
        nextScene
          ? `Scene ${String(scene.sceneNumber).padStart(2, '0')} approved. Scene ${String(nextScene.sceneNumber).padStart(2, '0')} unlocked.`
          : `Scene ${String(scene.sceneNumber).padStart(2, '0')} approved. All scenes ready!`,
        'success'
      );
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Unable to approve prompt.', 'error');
    }
  };

  const handleSceneHostModeChange = async (scene: Scene, nextMode: 'host_pip' | 'broll') => {
    const isBroll = nextMode === 'broll';
    try {
      await updateScene({
        ...scene,
        compositionMode: isBroll ? 'cinematic_cutaway' : 'presenter_split',
        presenterRequired: !isBroll,
        presenterPosition: scene.presenterPosition || activePipConfig.position || 'top_right',
      });
      pushToast(
        isBroll
          ? `Scene ${String(scene.sceneNumber).padStart(2, '0')} set to Cinematic B-Roll Only.`
          : `Scene ${String(scene.sceneNumber).padStart(2, '0')} set to Host PiP Enabled.`,
        'info'
      );
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Unable to update scene host setting.', 'error');
    }
  };

  const handleRegenerateSingleScene = async (scene: Scene, idx: number) => {
    if (inFlightPromptRef.current !== null || regenSceneId !== null || regenerating) return;

    const currentState = getScenePromptState(orderedScenes, idx, regenSceneId);
    if (currentState === 'locked') {
      pushToast(
        `Approve Scene ${String(orderedScenes[idx - 1]?.sceneNumber || idx).padStart(2, '0')} first to unlock this scene.`,
        'info'
      );
      return;
    }

    inFlightPromptRef.current = scene.id;
    setRegenSceneId(scene.id);
    setErrorMsg(null);
    try {
      const { updatedAt: _u, scriptVersion: _sv, ...scenePayload } = scene;
      void _u;
      void _sv;
      const res = await callRegenerateSceneApi({
        projectId: activeProject.id,
        media: activeProject.contentMetadata,
        settings: activeProject.reviewSettings,
        scene: scenePayload,
        prevTitle: orderedScenes[idx - 1]?.title,
        nextTitle: orderedScenes[idx + 1]?.title,
        prevSceneContext: buildPreviousSceneContinuitySummary(orderedScenes[idx - 1]),
        approvedScript: activeProject.approvedScript || activeProject.editedScript || '',
        visualStyle: activeProject.reviewSettings.scriptStyle,
        includeHostTemplate: activeProject.reviewSettings.includeHostTemplate !== false,
        hasPresenterPhotos: presenterPhotos.length > 0,
        presenterPhotoCount: presenterPhotos.length,
        presenterProfile,
        presenterPosition: activePipConfig.position,
      });
      await updateScene({
        ...scene,
        ...res.sceneUpdate,
        promptMarkedGenerated: false,
      });
      pushToast(
        `Generated Scene ${String(scene.sceneNumber).padStart(2, '0')} prompt via ${res.meta.provider}. Review and approve to unlock next scene.`,
        'success'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to generate scene prompt.';
      setErrorMsg(msg);
      pushToast(msg, 'error');
    } finally {
      inFlightPromptRef.current = null;
      setRegenSceneId(null);
    }
  };

  if (!activeProject.scriptApproved && scenes.length === 0) {
    return (
      <div className="space-y-6">
        <WorkflowStepper />
        <div className="rounded-2xl bg-[#15182A] border border-slate-800 p-10 text-center space-y-4">
          <Lock className="w-8 h-8 text-[#8B5CF6] mx-auto" />
          <h1 className="font-display text-xl font-bold text-[#F8FAFC]">
            Script Approval Required
          </h1>
          <p className="text-sm text-[#9CA3AF] max-w-md mx-auto">
            You must review and explicitly approve your complete script before generating 10-second
            scenes and Gemini video prompts.
          </p>
          <button
            type="button"
            onClick={() => navigate('/studio/script')}
            className="px-5 py-2.5 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-white text-sm font-semibold cursor-pointer"
          >
            Go to Script Studio
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <WorkflowStepper />

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#F8FAFC]">
            {clipSec}-Second Scene Breakdown
          </h1>
          <p className="text-xs sm:text-sm text-[#9CA3AF] mt-1 tabular-nums">
            {activeProject.reviewSettings.duration} min · {clipSec}s per scene ·{' '}
            {scenes.length} / {targetCount} scenes · {workflowSpec.shortLabel} · Script v
            {activeProject.scenesScriptVersion || activeProject.approvedVersion} ·{' '}
            {activeProject.reviewSettings.aspectRatio}
          </p>
          <p className="text-[11px] text-emerald-400 font-medium mt-1">
            Scene splitting runs locally and does not consume AI API quota.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            disabled={regenerating}
            onClick={() => void handleRegenerateAll()}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg bg-[#15182A] hover:bg-slate-800 border border-slate-700/80 text-xs font-medium text-[#F8FAFC] cursor-pointer disabled:opacity-60 whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${regenerating ? 'animate-spin' : ''}`} />
            <span>
              {regenerating
                ? 'Creating Scenes...'
                : scenes.length > 0
                ? 'Recreate Scenes'
                : 'Create Scenes'}
            </span>
          </button>
          <button
            type="button"
            onClick={() => navigate('/studio/prompts')}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg bg-[#8B5CF6] hover:bg-[#7C3AED] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
          >
            <span>Open Prompt Studio</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {activeProject.scenesOutdated && (
        <div className="rounded-xl bg-amber-500/10 border border-amber-500/35 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-xs text-amber-100">
            <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0" />
            <span>
              Script was updated since these scenes were created (v{activeProject.scenesScriptVersion}
              ). Recreate scenes after approving to sync.
            </span>
          </div>
          <button
            type="button"
            disabled={regenerating || !activeProject.scriptApproved}
            onClick={() => void handleRegenerateAll()}
            className="px-3 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 text-xs font-medium cursor-pointer disabled:opacity-50"
          >
            Recreate Scenes
          </button>
        </div>
      )}

      {splitWarnings.length > 0 ? (
        <div className="rounded-xl bg-amber-500/10 border border-amber-500/35 px-4 py-3 space-y-1">
          {splitWarnings.map((w, idx) => (
            <div key={idx} className="flex items-start gap-2.5 text-xs text-amber-100 leading-relaxed">
              <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
              <span>{w}</span>
            </div>
          ))}
        </div>
      ) : scenes.length > 0 && scenes.length < targetCount ? (
        <div className="rounded-xl bg-amber-500/10 border border-amber-500/35 px-4 py-3 flex items-start gap-2.5 text-xs text-amber-100 leading-relaxed">
          <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
          <span>
            This project has {scenes.length} non-empty scene{scenes.length === 1 ? '' : 's'} for a{' '}
            {targetCount}-scene target ({activeProject.reviewSettings.duration} min ÷ {clipSec}s)
            because the approved script is shorter than the selected duration. No filler text was
            added.
          </span>
        </div>
      ) : null}

      {errorMsg && (
        <div className="rounded-xl bg-rose-500/10 border border-rose-500/35 px-4 py-3 text-xs text-rose-200 leading-relaxed">
          <p>{errorMsg}</p>
        </div>
      )}

      {scenes.length === 0 ? (
        <div className="rounded-2xl bg-[#15182A]/80 border border-dashed border-slate-700 p-12 text-center space-y-4">
          <p className="text-sm text-[#F8FAFC]">No scenes created yet.</p>
          <p className="text-xs text-[#9CA3AF] tabular-nums">
            {activeProject.reviewSettings.duration} min ÷ {clipSec}s = {targetCount} scenes · Local split (0 AI quota used)
          </p>
          <button
            type="button"
            disabled={regenerating}
            onClick={() => void handleRegenerateAll()}
            className="px-5 py-2.5 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-white text-sm font-semibold cursor-pointer disabled:opacity-60"
          >
            {regenerating ? 'Creating Scenes...' : `Create Scenes (${targetCount})`}
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4">
          <div className="rounded-xl bg-[#101322] border border-slate-800/80 px-4 py-3 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums">
              <span className="text-[#9CA3AF]">
                Sequential Prompt Progress:{' '}
                <strong className="text-[#F8FAFC]">
                  {promptSummary.approved}/{promptSummary.total} prompts approved
                </strong>
                {promptSummary.currentSceneNumber
                  ? ` · Current: Scene ${String(promptSummary.currentSceneNumber).padStart(2, '0')}`
                  : ''}
              </span>
              <span className="text-[#9CA3AF]">
                Pending: <strong className="text-amber-300">{promptSummary.pending}</strong>
              </span>
            </div>
            <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden">
              <div
                className="h-full bg-[#8B5CF6] transition-all duration-300"
                style={{ width: `${promptSummary.progressPercent}%` }}
              />
            </div>
          </div>

          {orderedScenes.map((scene, idx) => {
            const pState = getScenePromptState(orderedScenes, idx, regenSceneId);
            const isLocked = pState === 'locked';
            const hasPrompt = hasScenePromptContent(scene);
            return (
            <article
              key={scene.id}
              className={`rounded-xl border p-5 space-y-4 ${
                isLocked
                  ? 'bg-[#101322]/70 border-slate-800/60 opacity-75'
                  : pState === 'approved'
                  ? 'bg-[#15182A]/90 border-emerald-500/35'
                  : 'bg-[#15182A]/90 border-slate-800/80'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-800/70">
                <div className="flex items-center gap-3 min-w-0">
                  {isLocked && <Lock className="w-3.5 h-3.5 text-[#9CA3AF] shrink-0" />}
                  <span className="font-mono text-xs font-semibold text-[#8B5CF6] tabular-nums shrink-0">
                    SCENE {String(scene.sceneNumber).padStart(2, '0')}
                  </span>
                  <span className="font-mono text-xs text-[#9CA3AF] tabular-nums shrink-0">
                    {formatTimecode(scene.startTime)}–{formatTimecode(scene.endTime)}
                  </span>
                  <h2 className="text-sm font-semibold text-[#F8FAFC] truncate">{scene.title}</h2>
                </div>
                <div className="flex items-center gap-2 shrink-0 flex-wrap">
                  {(() => {
                    const hostPresence = resolveSceneHostPresence(scene);
                    return (
                      <>
                        <span
                          className={`px-2 py-0.5 rounded-full border text-[10px] font-medium ${compositionBadgeClass(hostPresence.compositionMode)}`}
                        >
                          {COMPOSITION_LABELS[hostPresence.compositionMode]}
                        </span>
                        <select
                          aria-label={`Scene ${scene.sceneNumber} host presence`}
                          value={hostPresence.isBrollOnly ? 'broll' : 'host_pip'}
                          disabled={regenSceneId !== null || regenerating}
                          onChange={(e) =>
                            void handleSceneHostModeChange(
                              scene,
                              e.target.value === 'broll' ? 'broll' : 'host_pip'
                            )
                          }
                          className="px-2 py-0.5 rounded bg-[#080A12] border border-slate-700/80 text-[10px] text-[#F8FAFC] cursor-pointer disabled:opacity-50"
                        >
                          <option value="host_pip">Host PiP (Default)</option>
                          <option value="broll">Cinematic B-Roll Only</option>
                        </select>
                      </>
                    );
                  })()}
                  <span
                    className={`px-2 py-0.5 rounded-full border text-[10px] font-semibold ${stateBadgeStyle(pState)}`}
                  >
                    {SCENE_PROMPT_STATE_LABELS[pState]}
                  </span>
                  <span
                    className={`text-xs font-medium ${
                      scene.status === 'Ready'
                        ? 'text-emerald-400'
                        : scene.status === 'Uploaded'
                        ? 'text-[#3B82F6]'
                        : 'text-[#9CA3AF]'
                    }`}
                  >
                    {scene.status}
                  </span>
                  {!isLocked && hasPrompt && pState !== 'approved' && (
                    <button
                      type="button"
                      disabled={regenSceneId !== null || regenerating}
                      onClick={() => void handleApproveScenePrompt(scene, idx)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-[11px] font-semibold text-white cursor-pointer disabled:opacity-50"
                    >
                      <CheckCircle2 className="w-3 h-3" />
                      <span>Approve</span>
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={isLocked || regenSceneId !== null || regenerating}
                    onClick={() => void handleRegenerateSingleScene(scene, idx)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#101322] hover:bg-slate-800 border border-slate-700/80 text-[11px] text-[#F8FAFC] cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                    title={
                      isLocked
                        ? `Approve Scene ${String(orderedScenes[idx - 1]?.sceneNumber || idx).padStart(2, '0')} first`
                        : hasPrompt
                        ? 'Regenerate only this scene prompt'
                        : 'Generate prompt for this scene only'
                    }
                  >
                    <RefreshCw
                      className={`w-3 h-3 ${regenSceneId === scene.id ? 'animate-spin' : ''}`}
                    />
                    <span>
                      {regenSceneId === scene.id
                        ? 'Generating...'
                        : hasPrompt
                        ? 'Regenerate'
                        : 'Generate Prompt'}
                    </span>
                  </button>
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[11px] uppercase tracking-wider text-[#9CA3AF]">
                    Narration Reference ({activeProject.reviewSettings.language} · {scene.duration}s)
                  </p>
                  {editingSceneId !== scene.id ? (
                    <button
                      type="button"
                      onClick={() => handleStartEditNarration(scene)}
                      className="inline-flex items-center gap-1 text-[11px] text-[#3B82F6] hover:text-blue-300 cursor-pointer"
                    >
                      <Edit3 className="w-3 h-3" />
                      <span>Edit Narration</span>
                    </button>
                  ) : (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={savingSceneId === scene.id}
                        onClick={() => void handleSaveNarration(scene)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-600/20 border border-emerald-500/40 text-[11px] text-emerald-300 hover:bg-emerald-600/30 cursor-pointer disabled:opacity-50"
                      >
                        <Check className="w-3 h-3" />
                        <span>{savingSceneId === scene.id ? 'Saving...' : 'Save'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingSceneId(null)}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#101322] border border-slate-700 text-[11px] text-[#9CA3AF] hover:text-[#F8FAFC] cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                        <span>Cancel</span>
                      </button>
                    </div>
                  )}
                </div>
                {editingSceneId === scene.id ? (
                  <textarea
                    rows={3}
                    value={editingNarration}
                    onChange={(e) => setEditingNarration(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-lg bg-[#101322] border border-[#3B82F6]/60 text-sm text-[#F8FAFC] leading-relaxed focus:outline-none focus:border-[#3B82F6]"
                  />
                ) : (
                  <p className="text-sm text-[#F8FAFC] leading-relaxed">{scene.narration}</p>
                )}
              </div>

              {(scene.presenterExpression || scene.presenterGesture || scene.musicDirection || scene.audioDirection) && (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 text-xs pt-2 border-t border-slate-800/60">
                  {scene.presenterExpression && (
                    <div>
                      <span className="text-[#8B5CF6] block mb-0.5">Presenter Expression</span>
                      <span className="text-[#F8FAFC]/90">{scene.presenterExpression}</span>
                    </div>
                  )}
                  {scene.presenterGesture && (
                    <div>
                      <span className="text-[#8B5CF6] block mb-0.5">
                        Gesture ({PRESENTER_POSITION_LABELS[scene.presenterPosition || activePipConfig.position]})
                      </span>
                      <span className="text-[#F8FAFC]/90">{scene.presenterGesture}</span>
                    </div>
                  )}
                  {scene.musicDirection && (
                    <div>
                      <span className="text-amber-300 block mb-0.5">Music Direction</span>
                      <span className="text-[#F8FAFC]/90">{scene.musicDirection}</span>
                    </div>
                  )}
                  {scene.audioDirection && (
                    <div>
                      <span className="text-[#3B82F6] block mb-0.5">Audio &amp; Voice Direction</span>
                      <span className="text-[#F8FAFC]/90">{scene.audioDirection}</span>
                    </div>
                  )}
                </div>
              )}

              {(scene.visualDescription ||
                scene.characterAppearance ||
                scene.environment ||
                scene.cameraAngle ||
                scene.cameraMovement ||
                scene.lighting ||
                scene.atmosphere ||
                scene.actionAndAnimation ||
                scene.transition) && (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 text-xs pt-2 border-t border-slate-800/60">
                  <div>
                    <span className="text-[#9CA3AF] block mb-0.5">Visual Description</span>
                    <span className="text-[#F8FAFC]/90">{scene.visualDescription}</span>
                  </div>
                  <div>
                    <span className="text-[#9CA3AF] block mb-0.5">Character Appearance</span>
                    <span className="text-[#F8FAFC]/90">{scene.characterAppearance}</span>
                  </div>
                  <div>
                    <span className="text-[#9CA3AF] block mb-0.5">Environment</span>
                    <span className="text-[#F8FAFC]/90">{scene.environment}</span>
                  </div>
                  <div>
                    <span className="text-[#9CA3AF] block mb-0.5">Camera Angle & Movement</span>
                    <span className="text-[#F8FAFC]/90">
                      {scene.cameraAngle} · {scene.cameraMovement}
                    </span>
                  </div>
                  <div>
                    <span className="text-[#9CA3AF] block mb-0.5">Lighting & Atmosphere</span>
                    <span className="text-[#F8FAFC]/90">
                      {scene.lighting} · {scene.atmosphere}
                    </span>
                  </div>
                  <div>
                    <span className="text-[#9CA3AF] block mb-0.5">Action / Transition</span>
                    <span className="text-[#F8FAFC]/90">
                      {scene.actionAndAnimation} · {scene.transition}
                    </span>
                  </div>
                </div>
              )}
            </article>
            );
          })}
        </div>
      )}

      {(() => {
        const work = hasExistingSceneWork(scenes);
        return (
          <ConfirmReplaceScenesModal
            open={confirmReplaceOpen}
            existingCount={scenes.length}
            promptCount={work.promptCount}
            uploadedCount={work.uploadedCount}
            newTargetCount={targetCount}
            sceneDurationSeconds={clipSec}
            onCancel={() => setConfirmReplaceOpen(false)}
            onConfirm={() => {
              setConfirmReplaceOpen(false);
              void performLocalSplit();
            }}
          />
        );
      })()}
    </div>
  );
}
