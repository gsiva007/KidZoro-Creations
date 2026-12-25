import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  Download,
  Eye,
  FileArchive,
  FileText,
  Image as ImageIcon,
  Lock,
  Pencil,
  RefreshCw,
  Save,
  Sparkles,
  UserCheck,
  X,
} from 'lucide-react';
import { useStudio, type PresenterPhotoSummary } from '../context/StudioContext.tsx';
import { callRegenerateSceneApi } from '../lib/api.ts';
import { videoStorage } from '../lib/storage.ts';
import {
  buildCommonHostTemplatePrompt,
  buildStandaloneScenePromptText,
  copyTextToClipboard,
  downloadApprovedPromptsZip,
  downloadCommonHostTemplateTxt,
  downloadHostScenePromptTxt,
  downloadMainScenePromptTxt,
  downloadSingleScenePromptTxt,
  triggerBlobDownload,
} from '../lib/exporters.ts';
import {
  getPromptWorkflowSummary,
  getScenePromptState,
  hasScenePromptContent,
  isScenePromptApproved,
  SCENE_PROMPT_STATE_LABELS,
  sortScenesSequentially,
  type ScenePromptState,
} from '../../shared/scenePromptWorkflow.ts';
import { buildPreviousSceneContinuitySummary } from '../../shared/visualPromptTemplate.ts';
import { WorkflowStepper } from '../components/WorkflowStepper.tsx';
import { NoProjectPrompt } from '../components/NoProjectPrompt.tsx';
import {
  CHARACTER_TURNAROUND_BOARD,
  COMPOSITION_LABELS,
  formatTimecode,
  PRESENTER_POSITION_LABELS,
  resolveClipDuration,
  resolveSceneHostPresence,
  resolveWorkflowSpec,
  validateGeminiPrompt,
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

async function downloadRefPhoto(photo: PresenterPhotoSummary) {
  const stored = await videoStorage.getMedia(photo.key).catch(() => null);
  let blob: Blob | null = stored?.blob || null;
  if (!blob && photo.assetUrl) {
    const res = await fetch(photo.assetUrl).catch(() => null);
    if (res?.ok) blob = await res.blob();
  }
  if (!blob) return;
  triggerBlobDownload(blob, photo.fileName || 'kidzoro-presenter.png');
}

async function downloadTurnaroundBoard() {
  const res = await fetch(CHARACTER_TURNAROUND_BOARD.url).catch(() => null);
  if (!res?.ok) return;
  const blob = await res.blob();
  triggerBlobDownload(blob, CHARACTER_TURNAROUND_BOARD.fileName);
}

const PROMPT_ACTIVITY_KEY = 'kidzoro_prompt_activity_v1';

interface ScenePromptActivity {
  copied?: boolean;
  downloaded?: boolean;
}

function loadActivityMap(projectId: string): Record<string, ScenePromptActivity> {
  try {
    const raw = localStorage.getItem(`${PROMPT_ACTIVITY_KEY}_${projectId}`);
    return raw ? (JSON.parse(raw) as Record<string, ScenePromptActivity>) : {};
  } catch {
    return {};
  }
}

function saveActivityMap(projectId: string, map: Record<string, ScenePromptActivity>) {
  try {
    localStorage.setItem(`${PROMPT_ACTIVITY_KEY}_${projectId}`, JSON.stringify(map));
  } catch {
    // Ignore quota errors
  }
}

export function PromptStudioPage() {
  const navigate = useNavigate();
  const {
    activeProject,
    scenes,
    presenterPhotos,
    presenterProfile,
    activePipConfig,
    updateProject,
    updateScene,
    pushToast,
  } = useStudio();
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [regenId, setRegenId] = useState<string | null>(null);
  const inFlightRef = useRef<string | null>(null);
  const [sceneErrors, setSceneErrors] = useState<Record<string, string>>({});
  const [previewSceneId, setPreviewSceneId] = useState<string | null>(null);
  const [editingSceneId, setEditingSceneId] = useState<string | null>(null);
  const [editMainPrompt, setEditMainPrompt] = useState('');
  const [editHostPrompt, setEditHostPrompt] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  const [zipping, setZipping] = useState(false);
  const [activity, setActivity] = useState<Record<string, ScenePromptActivity>>({});

  useEffect(() => {
    if (activeProject?.id) {
      setActivity(loadActivityMap(activeProject.id));
    } else {
      setActivity({});
    }
  }, [activeProject?.id]);

  if (!activeProject) {
    return (
      <NoProjectPrompt
        title="No active project selected"
        description="Open a project with approved scenes to copy or download your standalone Gemini video prompts."
      />
    );
  }

  if (!activeProject.scriptApproved && scenes.length === 0) {
    return (
      <div className="space-y-6">
        <WorkflowStepper />
        <div className="rounded-2xl bg-[#15182A] border border-slate-800 p-10 text-center space-y-4">
          <Lock className="w-8 h-8 text-[#8B5CF6] mx-auto" />
          <h1 className="font-display text-xl font-bold text-[#F8FAFC]">
            Prompts Locked Until Script Approval
          </h1>
          <p className="text-sm text-[#9CA3AF] max-w-md mx-auto">
            Approve your complete script in Script Studio to unlock standalone 10-second Gemini
            video prompts.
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

  const markSceneActivity = (sceneId: string, patch: Partial<ScenePromptActivity>) => {
    setActivity((prev) => {
      const next = { ...prev, [sceneId]: { ...(prev[sceneId] || {}), ...patch } };
      saveActivityMap(activeProject.id, next);
      return next;
    });
  };

  const exportOpts = {
    presenterProfile,
    pipConfig: activePipConfig,
    referencePhotoCount: presenterPhotos.length,
  };

  const handleCopyText = async (
    key: string,
    text: string,
    label: string,
    sceneIdToMark?: string
  ) => {
    const ok = await copyTextToClipboard(text);
    if (ok) {
      setCopiedId(key);
      if (sceneIdToMark) markSceneActivity(sceneIdToMark, { copied: true });
      pushToast(`Copied ${label}.`, 'success');
      window.setTimeout(() => setCopiedId(null), 1800);
    }
  };

  const handleDownloadSingleTxt = (scene: Scene, idx: number) => {
    const filename = downloadSingleScenePromptTxt(activeProject, scene, {
      ...exportOpts,
      prevSceneTitle: scenes[idx - 1]?.title,
      nextSceneTitle: scenes[idx + 1]?.title,
    });
    // Explicitly does NOT mark any video clip as uploaded
    markSceneActivity(scene.id, { downloaded: true });
    pushToast(`Downloaded ${filename}`, 'success');
  };

  const workflowSpec = resolveWorkflowSpec(activeProject.reviewSettings.geminiWorkflow);
  const clipSec = resolveClipDuration(
    activeProject.reviewSettings.geminiWorkflow,
    activeProject.reviewSettings.clipDurationSeconds
  );

  const handleDownloadMainTxt = (scene: Scene, idx: number) => {
    const filename = downloadMainScenePromptTxt(activeProject, scene, {
      ...exportOpts,
      prevSceneTitle: scenes[idx - 1]?.title,
      nextSceneTitle: scenes[idx + 1]?.title,
    });
    markSceneActivity(scene.id, { downloaded: true });
    void updateProject(activeProject.id, { promptsDownloadedAt: new Date().toISOString() }).catch(() => undefined);
    pushToast(`Downloaded ${filename}`, 'success');
  };

  const handleDownloadHostTxt = (scene: Scene, idx: number) => {
    const filename = downloadHostScenePromptTxt(activeProject, scene, {
      ...exportOpts,
      prevSceneTitle: scenes[idx - 1]?.title,
      nextSceneTitle: scenes[idx + 1]?.title,
    });
    markSceneActivity(scene.id, { downloaded: true });
    void updateProject(activeProject.id, { promptsDownloadedAt: new Date().toISOString() }).catch(() => undefined);
    pushToast(`Downloaded ${filename}`, 'success');
  };

  const orderedScenes = sortScenesSequentially(scenes);
  const summary = getPromptWorkflowSummary(orderedScenes, regenId);

  const handleOpenEdit = (scene: Scene) => {
    setEditingSceneId(scene.id);
    setEditMainPrompt(scene.cinematicPrompt || scene.videoPrompt || scene.visualDescription || '');
    setEditHostPrompt(scene.presenterPrompt || '');
  };

  const handleSaveEdit = async (scene: Scene) => {
    const trimmedMain = editMainPrompt.trim();
    const trimmedHost = editHostPrompt.trim();
    if (!trimmedMain && !trimmedHost) {
      pushToast('Prompt text cannot be empty.', 'error');
      return;
    }
    setSavingEdit(true);
    try {
      const combinedVideoPrompt = trimmedHost
        ? `${trimmedMain}\n\n${trimmedHost}`.trim()
        : trimmedMain;
      await updateScene({
        ...scene,
        cinematicPrompt: trimmedMain,
        presenterPrompt: trimmedHost,
        videoPrompt: combinedVideoPrompt,
        visualDescription: scene.visualDescription || trimmedMain.slice(0, 1800),
      });
      setEditingSceneId(null);
      pushToast(`Saved edits for Scene ${String(scene.sceneNumber).padStart(2, '0')}.`, 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Unable to save prompt edits.', 'error');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDownloadApprovedZip = async () => {
    if (summary.approved === 0) {
      pushToast('Approve at least one scene prompt before downloading ZIP.', 'info');
      return;
    }
    setZipping(true);
    try {
      const { zipName, approvedCount } = await downloadApprovedPromptsZip(
        activeProject,
        orderedScenes,
        exportOpts
      );
      const nextMap = { ...activity };
      for (const s of orderedScenes) {
        if (isScenePromptApproved(s)) {
          nextMap[s.id] = { ...(nextMap[s.id] || {}), downloaded: true };
        }
      }
      setActivity(nextMap);
      saveActivityMap(activeProject.id, nextMap);
      await updateProject(activeProject.id, {
        promptsDownloadedAt: new Date().toISOString(),
      }).catch(() => undefined);
      pushToast(`Downloaded ${zipName} (${approvedCount} approved prompt${approvedCount === 1 ? '' : 's'}).`, 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Unable to create approved ZIP archive.', 'error');
    } finally {
      setZipping(false);
    }
  };

  const handleDownloadAllRefPhotos = async () => {
    for (const photo of presenterPhotos) {
      await downloadRefPhoto(photo);
      await new Promise((r) => setTimeout(r, 220));
    }
    pushToast(`Downloading ${presenterPhotos.length} KidZoro Host reference images.`, 'info');
  };

  const handleCopyCommonHost = async () => {
    const prompt = buildCommonHostTemplatePrompt(presenterProfile, presenterPhotos.length);
    const ok = await copyTextToClipboard(prompt);
    if (ok) {
      setCopiedId('common_host');
      pushToast('Common Host Prompt copied to clipboard.', 'success');
      window.setTimeout(() => setCopiedId((prev) => (prev === 'common_host' ? null : prev)), 2000);
    }
  };

  const handleGenerateOrRegeneratePrompt = async (
    scene: Scene,
    idx: number,
    mode: 'generate' | 'regenerate'
  ) => {
    // Double-click and concurrent-request protection (strictly one scene call at a time)
    if (inFlightRef.current !== null || regenId !== null) return;

    const currentState = getScenePromptState(orderedScenes, idx, regenId);
    if (currentState === 'locked') {
      pushToast(
        `Approve Scene ${String(orderedScenes[idx - 1]?.sceneNumber || idx).padStart(2, '0')} first to unlock this scene.`,
        'info'
      );
      return;
    }

    inFlightRef.current = scene.id;
    setRegenId(scene.id);
    setSceneErrors((prev) => {
      const next = { ...prev };
      delete next[scene.id];
      return next;
    });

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
        // Require explicit re-approval after regenerating a single scene
        promptMarkedGenerated: false,
      });
      pushToast(
        `${mode === 'generate' ? 'Generated' : 'Regenerated'} Scene ${String(scene.sceneNumber).padStart(2, '0')} prompt via ${res.meta.provider}. Review and approve when ready.`,
        'success'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to generate prompt for this scene.';
      // Keep any previously saved prompt untouched on failure
      setSceneErrors((prev) => ({ ...prev, [scene.id]: msg }));
      pushToast(msg, 'error');
    } finally {
      inFlightRef.current = null;
      setRegenId(null);
    }
  };

  const handleApprovePrompt = async (scene: Scene, idx: number) => {
    const state = getScenePromptState(orderedScenes, idx, regenId);
    if (state === 'locked' || !hasScenePromptContent(scene)) {
      pushToast('Generate or enter a prompt before approving this scene.', 'info');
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
      await updateScene({
        ...scene,
        promptMarkedGenerated: true,
      });
      const nextScene = orderedScenes[idx + 1];
      pushToast(
        nextScene
          ? `Scene ${String(scene.sceneNumber).padStart(2, '0')} approved. Scene ${String(nextScene.sceneNumber).padStart(2, '0')} is now unlocked.`
          : `Scene ${String(scene.sceneNumber).padStart(2, '0')} approved. All scenes complete!`,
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
          ? `Scene ${String(scene.sceneNumber).padStart(2, '0')} set to Cinematic B-Roll Only. Regenerate its prompt to update instructions.`
          : `Scene ${String(scene.sceneNumber).padStart(2, '0')} set to Host PiP Enabled. Regenerate its prompt to restore KidZoro Host PiP instructions.`,
        'info'
      );
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Unable to update scene host setting.', 'error');
    }
  };

  const stateBadgeClass = (state: ScenePromptState): string => {
    if (state === 'approved') return 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300';
    if (state === 'ready') return 'bg-[#3B82F6]/15 border-[#3B82F6]/40 text-blue-200';
    if (state === 'generating') return 'bg-[#8B5CF6]/20 border-[#8B5CF6]/50 text-violet-200';
    if (state === 'pending') return 'bg-amber-500/15 border-amber-500/40 text-amber-200';
    return 'bg-slate-800/80 border-slate-700 text-[#9CA3AF]';
  };

  return (
    <div className="space-y-6">
      <WorkflowStepper />

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#F8FAFC]">
            Gemini Prompt Studio
          </h1>
          <p className="text-xs sm:text-sm text-[#9CA3AF] mt-1">
            Generate and approve one {clipSec}-second scene prompt at a time ({workflowSpec.shortLabel}).
            Each approved scene unlocks the next.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => void handleCopyCommonHost()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#15182A] hover:bg-slate-800 border border-[#EF4444]/40 text-xs font-semibold text-[#F8FAFC] cursor-pointer whitespace-nowrap"
          >
            {copiedId === 'common_host' ? (
              <Check className="w-3.5 h-3.5 text-emerald-400" />
            ) : (
              <UserCheck className="w-3.5 h-3.5 text-[#EF4444]" />
            )}
            <span>{copiedId === 'common_host' ? 'Copied Host Prompt' : 'Copy Host Template'}</span>
          </button>
          <button
            type="button"
            onClick={() =>
              downloadCommonHostTemplateTxt(presenterProfile, presenterPhotos.length, activeProject)
            }
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#15182A] hover:bg-slate-800 border border-slate-700/80 text-xs text-[#F8FAFC] cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Host TXT</span>
          </button>
          <button
            type="button"
            disabled={zipping || summary.approved === 0}
            onClick={() => void handleDownloadApprovedZip()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#3B82F6] hover:bg-blue-500 text-white text-xs font-semibold cursor-pointer whitespace-nowrap disabled:opacity-45 disabled:cursor-not-allowed"
          >
            <FileArchive className="w-3.5 h-3.5" />
            <span>
              {zipping
                ? 'Building ZIP...'
                : `Download Approved ZIP (${summary.approved})`}
            </span>
          </button>
          <button
            type="button"
            onClick={() => navigate('/studio/combine')}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#EF4444] hover:bg-[#DC2626] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
          >
            <span>Combine Video</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Sequential Prompt Progress Summary */}
      <section className="rounded-xl bg-[#101322] border border-slate-800/80 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-4 text-xs tabular-nums">
            <span className="text-[#9CA3AF]">
              Total Scenes: <strong className="text-[#F8FAFC]">{summary.total}</strong>
            </span>
            <span className="text-[#9CA3AF]">
              Approved: <strong className="text-emerald-400">{summary.approved}</strong>
            </span>
            <span className="text-[#9CA3AF]">
              Pending: <strong className="text-amber-300">{summary.pending}</strong>
            </span>
            <span className="text-[#9CA3AF]">
              Current:{' '}
              <strong className="text-[#8B5CF6]">
                {summary.currentSceneNumber
                  ? `Scene ${String(summary.currentSceneNumber).padStart(2, '0')}`
                  : summary.total > 0
                  ? 'All Approved'
                  : '—'}
              </strong>
            </span>
          </div>
          <span className="text-xs font-semibold text-[#F8FAFC] tabular-nums">
            {summary.approved}/{summary.total} prompts approved
          </span>
        </div>

        <div className="h-2 rounded-full bg-slate-800 overflow-hidden">
          <div
            className="h-full bg-[#8B5CF6] transition-all duration-300"
            style={{ width: `${summary.progressPercent}%` }}
          />
        </div>
      </section>

      {activeProject.scenesOutdated && (
        <div className="rounded-xl bg-amber-500/10 border border-amber-500/35 px-4 py-3 flex items-center gap-2.5 text-xs text-amber-100">
          <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0" />
          <span>
            These prompts belong to an older script version (v{activeProject.scenesScriptVersion}).
            Regenerate scenes after approving your latest script to stay in sync.
          </span>
        </div>
      )}

      {/* Character Reference Attachments + Turnaround Brand Board */}
      <section className="rounded-xl bg-[#101322] border border-slate-800/80 p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 text-[#F8FAFC] font-medium">
            {presenterPhotos.length > 0 ? (
              <UserCheck className="w-4 h-4 text-emerald-400 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0" />
            )}
            <span>
              {presenterPhotos.length > 0
                ? `${presenterPhotos.length} KidZoro Host Reference Photos saved locally in this browser — attach them manually in Gemini (not auto-attached)`
                : 'No KidZoro Host reference photos saved yet — configure once in Host Template'}
            </span>
          </div>
          <div className="flex items-center gap-3 flex-wrap">
            <label className="inline-flex items-center gap-2 text-[11px] text-[#F8FAFC] cursor-pointer select-none">
              <input
                type="checkbox"
                checked={activeProject.reviewSettings.includeHostTemplate !== false}
                onChange={(e) => {
                  const enabled = e.target.checked;
                  void updateProject(activeProject.id, {
                    reviewSettings: {
                      ...activeProject.reviewSettings,
                      includeHostTemplate: enabled,
                    },
                  });
                  pushToast(
                    enabled
                      ? 'Global Host Template enabled for newly generated prompts in this project.'
                      : 'Global Host Template disabled for newly generated prompts in this project. Existing prompts unchanged.',
                    'info'
                  );
                }}
                className="w-3.5 h-3.5 accent-[#EF4444]"
              />
              <span>Use Host Template</span>
            </label>
            {presenterPhotos.length > 0 && (
              <button
                type="button"
                onClick={() => void handleDownloadAllRefPhotos()}
                className="inline-flex items-center gap-1 text-[11px] text-[#3B82F6] hover:text-blue-300 cursor-pointer"
              >
                <Download className="w-3 h-3" />
                <span>Download All Ref Photos</span>
              </button>
            )}
            <Link to="/host-template" className="text-[#8B5CF6] hover:text-violet-300 underline text-[11px]">
              Edit Host Template
            </Link>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {/* Individual Saved Ref Photos */}
          <div className="lg:col-span-2 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {presenterPhotos.map((photo) => (
              <div
                key={photo.key}
                className="flex items-center gap-3 p-2 rounded-lg bg-[#15182A] border border-slate-700/80"
              >
                <img
                  src={photo.thumbnailDataUrl}
                  alt={photo.label}
                  className="w-12 h-12 rounded-md object-cover shrink-0"
                />
                <div className="min-w-0 flex-1">
                  <p className="text-xs text-[#F8FAFC] font-medium truncate">{photo.label}</p>
                  <button
                    type="button"
                    onClick={() => void downloadRefPhoto(photo)}
                    className="inline-flex items-center gap-1 text-[11px] text-[#3B82F6] hover:text-blue-300 cursor-pointer mt-0.5"
                  >
                    <Download className="w-3 h-3" />
                    <span>Download Image</span>
                  </button>
                </div>
              </div>
            ))}
          </div>

          {/* Dedicated Character Turnaround / Brand Board */}
          <div className="rounded-lg bg-[#15182A] border border-[#8B5CF6]/35 p-2.5 flex items-center gap-3">
            <img
              src={CHARACTER_TURNAROUND_BOARD.url}
              alt={CHARACTER_TURNAROUND_BOARD.label}
              className="w-24 h-14 rounded object-cover border border-slate-700 shrink-0"
            />
            <div className="min-w-0 flex-1 space-y-1">
              <p className="text-[11px] font-semibold text-violet-200 flex items-center gap-1 truncate">
                <ImageIcon className="w-3 h-3 text-[#8B5CF6] shrink-0" />
                <span>Turnaround Board</span>
              </p>
              <button
                type="button"
                onClick={() => void downloadTurnaroundBoard()}
                className="inline-flex items-center gap-1 text-[11px] text-[#8B5CF6] hover:text-violet-300 cursor-pointer underline"
              >
                <Download className="w-3 h-3" />
                <span>Download Board</span>
              </button>
            </div>
          </div>
        </div>

        <p className="text-[11px] text-[#9CA3AF] leading-relaxed">
          Honest note: Text instructions alone cannot guarantee exact facial identity in Gemini.
          Always attach your approved KidZoro Host reference photos and the Character Turnaround /
          Brand Board when generating presenter Layer B clips. Downloading a prompt never marks its
          video as uploaded.
        </p>
      </section>

      {/* Scene Cards (Sequential One-at-a-Time) */}
      <div className="space-y-4">
        {orderedScenes.map((scene, idx) => {
          const state = getScenePromptState(orderedScenes, idx, regenId);
          const isLocked = state === 'locked';
          const isGenerating = state === 'generating';
          const isApproved = state === 'approved';
          const hasPrompt = hasScenePromptContent(scene);
          const sceneError = sceneErrors[scene.id];
          const act = activity[scene.id] || {};
          const promptPreviewText =
            scene.cinematicPrompt || scene.videoPrompt || scene.visualDescription || '';
          const isUploaded = Boolean(scene.uploadedVideoReference);

          const hostPresence = resolveSceneHostPresence(scene);
          const hostTemplateOn = activeProject.reviewSettings.includeHostTemplate !== false;
          const mainReport = hasPrompt
            ? validateGeminiPrompt(
                promptPreviewText,
                'main',
                activeProject.reviewSettings,
                presenterPhotos.length,
                {
                  hostPipEnabled: !hostPresence.isBrollOnly,
                  hostTemplateEnabled: hostTemplateOn,
                  position: scene.presenterPosition || activePipConfig.position,
                }
              )
            : { valid: true, wordCount: 0, warnings: [] as string[] };
          const hostReport =
            !hasPrompt || hostPresence.isBrollOnly || !hostTemplateOn
              ? { valid: true, wordCount: 0, warnings: [] as string[] }
              : validateGeminiPrompt(
                  scene.presenterPrompt || '',
                  'host',
                  activeProject.reviewSettings,
                  presenterPhotos.length,
                  {
                    hostPipEnabled: true,
                    hostTemplateEnabled: true,
                    position: scene.presenterPosition || activePipConfig.position,
                  }
                );
          const allWarnings = [...mainReport.warnings, ...hostReport.warnings];

          return (
            <article
              key={scene.id}
              className={`rounded-xl border p-5 space-y-4 transition-colors ${
                isLocked
                  ? 'bg-[#101322]/70 border-slate-800/60 opacity-75'
                  : isApproved
                  ? 'bg-[#15182A]/90 border-emerald-500/35'
                  : 'bg-[#15182A]/95 border-[#8B5CF6]/45'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 min-w-0 flex-wrap">
                  {isLocked && <Lock className="w-3.5 h-3.5 text-[#9CA3AF] shrink-0" />}
                  <span className="font-mono text-xs font-semibold text-[#8B5CF6] tabular-nums shrink-0">
                    SCENE {String(scene.sceneNumber).padStart(2, '0')}
                  </span>
                  <span className="font-mono text-xs text-[#9CA3AF] tabular-nums shrink-0">
                    {formatTimecode(scene.startTime)}–{formatTimecode(scene.endTime)}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-full border text-[10px] font-medium shrink-0 ${compositionBadgeClass(hostPresence.compositionMode)}`}
                  >
                    {COMPOSITION_LABELS[hostPresence.compositionMode]}
                  </span>
                  <select
                    aria-label={`Scene ${scene.sceneNumber} host presence`}
                    value={hostPresence.isBrollOnly ? 'broll' : 'host_pip'}
                    disabled={regenId !== null}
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
                  <h2 className="text-sm font-semibold text-[#F8FAFC] truncate">{scene.title}</h2>
                </div>

                <div className="flex items-center gap-1.5 text-[10px] flex-wrap">
                  <span className={`px-2.5 py-0.5 rounded-full border font-semibold ${stateBadgeClass(state)}`}>
                    {SCENE_PROMPT_STATE_LABELS[state]}
                  </span>
                  {act.copied && (
                    <span className="px-2 py-0.5 rounded bg-blue-500/15 border border-blue-500/35 text-blue-200">
                      Copied
                    </span>
                  )}
                  {act.downloaded && (
                    <span className="px-2 py-0.5 rounded bg-cyan-500/15 border border-cyan-500/35 text-cyan-200">
                      TXT Saved
                    </span>
                  )}
                  <span
                    className={`px-2 py-0.5 rounded border ${
                      isUploaded
                        ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                        : 'bg-slate-800/80 border-slate-700 text-[#9CA3AF]'
                    }`}
                  >
                    {isUploaded ? 'Video Uploaded' : 'Waiting for video'}
                  </span>
                </div>
              </div>

              <p className="text-xs text-[#F8FAFC]/90 leading-relaxed">
                <strong className="text-[#8B5CF6]">{activeProject.reviewSettings.language} Narration:</strong>{' '}
                {scene.narration}
              </p>

              {isLocked ? (
                <p className="text-xs text-[#9CA3AF] pt-2 border-t border-slate-800/60">
                  Locked until Scene {String(orderedScenes[idx - 1]?.sceneNumber || idx).padStart(2, '0')} prompt is approved.
                </p>
              ) : (
                <>
                  {sceneError && (
                    <div className="rounded-lg bg-rose-500/10 border border-rose-500/35 px-3.5 py-2.5 text-xs text-rose-200 flex flex-wrap items-center justify-between gap-2">
                      <span>{sceneError}</span>
                      <button
                        type="button"
                        disabled={regenId !== null}
                        onClick={() =>
                          void handleGenerateOrRegeneratePrompt(
                            scene,
                            idx,
                            hasPrompt ? 'regenerate' : 'generate'
                          )
                        }
                        className="px-2.5 py-1 rounded bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/40 text-[11px] font-medium text-rose-100 cursor-pointer disabled:opacity-50"
                      >
                        Retry Scene {String(scene.sceneNumber).padStart(2, '0')}
                      </button>
                    </div>
                  )}

                  {/* Sequential Actions */}
                  <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-800/60">
                    {!hasPrompt ? (
                      <button
                        type="button"
                        disabled={regenId !== null}
                        onClick={() => void handleGenerateOrRegeneratePrompt(scene, idx, 'generate')}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#8B5CF6] hover:bg-[#7C3AED] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                      >
                        {isGenerating ? (
                          <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Sparkles className="w-3.5 h-3.5" />
                        )}
                        <span>{isGenerating ? 'Generating Prompt...' : 'Generate Prompt'}</span>
                      </button>
                    ) : (
                      <>
                        {!isApproved && (
                          <button
                            type="button"
                            disabled={regenId !== null}
                            onClick={() => void handleApprovePrompt(scene, idx)}
                            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Approve Prompt</span>
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() =>
                            void handleCopyText(
                              scene.id,
                              buildStandaloneScenePromptText(activeProject, scene, {
                                ...exportOpts,
                                prevSceneTitle: orderedScenes[idx - 1]?.title,
                                nextSceneTitle: orderedScenes[idx + 1]?.title,
                              }),
                              `Scene ${String(scene.sceneNumber).padStart(2, '0')} prompt`,
                              scene.id
                            )
                          }
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#8B5CF6] hover:bg-[#7C3AED] text-white text-[11px] font-semibold cursor-pointer"
                        >
                          {copiedId === scene.id ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                          <span>{copiedId === scene.id ? 'Copied' : 'Copy Prompt'}</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => handleOpenEdit(scene)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#101322] hover:bg-slate-800 border border-slate-700/80 text-[11px] text-[#F8FAFC] cursor-pointer"
                        >
                          <Pencil className="w-3 h-3 text-[#3B82F6]" />
                          <span>Edit Prompt</span>
                        </button>

                        <button
                          type="button"
                          disabled={regenId !== null}
                          onClick={() => void handleGenerateOrRegeneratePrompt(scene, idx, 'regenerate')}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#101322] hover:bg-slate-800 border border-slate-700/80 text-[11px] text-[#F8FAFC] cursor-pointer disabled:opacity-50"
                        >
                          <RefreshCw className={`w-3 h-3 ${isGenerating ? 'animate-spin' : ''}`} />
                          <span>{isGenerating ? 'Regenerating...' : 'Regenerate Prompt'}</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => setPreviewSceneId(scene.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#101322] hover:bg-slate-800 border border-slate-700/80 text-[11px] text-[#F8FAFC] cursor-pointer"
                        >
                          <Eye className="w-3 h-3 text-[#3B82F6]" />
                          <span>Preview</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => handleDownloadSingleTxt(scene, idx)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#101322] hover:bg-slate-800 border border-slate-700/80 text-[#F8FAFC] text-[11px] font-medium cursor-pointer"
                        >
                          <Download className="w-3 h-3" />
                          <span>Download TXT</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => handleDownloadMainTxt(scene, idx)}
                          className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg bg-[#3B82F6]/15 hover:bg-[#3B82F6]/25 border border-[#3B82F6]/40 text-blue-100 text-[11px] cursor-pointer"
                        >
                          <FileText className="w-3 h-3" />
                          <span>Main</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => handleDownloadHostTxt(scene, idx)}
                          className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg bg-[#8B5CF6]/15 hover:bg-[#8B5CF6]/25 border border-[#8B5CF6]/40 text-violet-100 text-[11px] cursor-pointer"
                        >
                          <FileText className="w-3 h-3" />
                          <span>Host</span>
                        </button>
                      </>
                    )}
                  </div>

                  {allWarnings.length > 0 && (
                    <div className="rounded-lg bg-amber-500/10 border border-amber-500/35 px-3.5 py-2.5 text-[11px] text-amber-100 space-y-1">
                      <p className="font-semibold text-amber-200 flex items-center gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                        <span>{workflowSpec.shortLabel} Compatibility Notice ({allWarnings.length})</span>
                      </p>
                      <ul className="list-disc pl-5 space-y-0.5 text-amber-100/90">
                        {allWarnings.slice(0, 4).map((w, wi) => (
                          <li key={wi}>{w}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {hasPrompt && (
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                      <div className="p-4 rounded-lg bg-[#080A12] border border-[#3B82F6]/35 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-[11px] uppercase tracking-wider text-[#3B82F6] font-semibold">
                            Section B · Main Cinematic Visual (80–85%)
                          </p>
                          <button
                            type="button"
                            onClick={() =>
                              void handleCopyText(
                                `${scene.id}_cin`,
                                promptPreviewText,
                                `Scene ${String(scene.sceneNumber).padStart(2, '0')} Section B prompt`,
                                scene.id
                              )
                            }
                            className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#15182A] hover:bg-slate-800 border border-slate-700 text-[10px] text-blue-200 cursor-pointer shrink-0"
                          >
                            {copiedId === `${scene.id}_cin` ? <Check className="w-2.5 h-2.5" /> : <Copy className="w-2.5 h-2.5" />}
                            <span>{copiedId === `${scene.id}_cin` ? 'Copied' : 'Copy Main'}</span>
                          </button>
                        </div>
                        <p className="text-xs text-[#F8FAFC]/95 leading-relaxed whitespace-pre-wrap">
                          {promptPreviewText}
                        </p>
                      </div>

                      <div className="p-4 rounded-lg bg-[#080A12] border border-[#8B5CF6]/35 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-[11px] uppercase tracking-wider text-[#8B5CF6] font-semibold">
                            {activePipConfig.layoutMode === 'pip_corner'
                              ? `Section C · KidZoro Host PiP (15–20% · ${PRESENTER_POSITION_LABELS[scene.presenterPosition || activePipConfig.position]})`
                              : 'Section C · Left-Side KidZoro Host (Fixed 30%)'}
                          </p>
                          {scene.presenterPrompt && (
                            <button
                              type="button"
                              onClick={() =>
                                void handleCopyText(
                                  `${scene.id}_pip`,
                                  scene.presenterPrompt || '',
                                  `Scene ${String(scene.sceneNumber).padStart(2, '0')} Section C prompt`,
                                  scene.id
                                )
                              }
                              className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#15182A] hover:bg-slate-800 border border-slate-700 text-[10px] text-violet-200 cursor-pointer shrink-0"
                            >
                              {copiedId === `${scene.id}_pip` ? <Check className="w-2.5 h-2.5" /> : <Copy className="w-2.5 h-2.5" />}
                              <span>{copiedId === `${scene.id}_pip` ? 'Copied' : 'Copy Host'}</span>
                            </button>
                          )}
                        </div>
                        <p className="text-xs text-[#F8FAFC]/95 leading-relaxed whitespace-pre-wrap">
                          {scene.presenterPrompt ||
                            (!hostTemplateOn
                              ? 'Global Host Template is disabled for this project.'
                              : hostPresence.isBrollOnly
                              ? 'Explicitly set to Cinematic B-Roll Only (no host PiP).'
                              : 'Regenerate prompt to populate mandatory KidZoro Host PiP instructions.')}
                        </p>
                      </div>
                    </div>
                  )}
                </>
              )}
            </article>
          );
        })}
      </div>

      {/* Standalone Sections A–I Preview Modal */}
      {previewSceneId && (() => {
        const idx = scenes.findIndex((s) => s.id === previewSceneId);
        const scene = idx >= 0 ? scenes[idx] : null;
        if (!scene) return null;
        const txt = buildStandaloneScenePromptText(activeProject, scene, {
          ...exportOpts,
          prevSceneTitle: scenes[idx - 1]?.title,
          nextSceneTitle: scenes[idx + 1]?.title,
        });
        return (
          <div
            className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
            onClick={() => setPreviewSceneId(null)}
          >
            <div
              className="w-full max-w-3xl max-h-[85vh] rounded-2xl bg-[#101322] border border-slate-700/80 shadow-2xl flex flex-col overflow-hidden"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-mono text-[#8B5CF6]">
                    SCENE {String(scene.sceneNumber).padStart(2, '0')} · STANDALONE PROMPT (SECTIONS A–I)
                  </p>
                  <h3 className="text-sm font-semibold text-[#F8FAFC] truncate">{scene.title}</h3>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      void handleCopyText(
                        `modal_${scene.id}`,
                        txt,
                        `Scene ${String(scene.sceneNumber).padStart(2, '0')} standalone prompt`,
                        scene.id
                      )
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#8B5CF6] hover:bg-[#7C3AED] text-white text-xs font-semibold cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copy</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDownloadSingleTxt(scene, idx)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#3B82F6] hover:bg-blue-500 text-white text-xs font-semibold cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>.TXT</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewSceneId(null)}
                    className="p-1.5 rounded-lg text-[#9CA3AF] hover:text-white hover:bg-slate-800 cursor-pointer"
                    aria-label="Close prompt preview"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
              <pre className="p-5 text-xs leading-relaxed text-[#F8FAFC]/95 whitespace-pre-wrap overflow-y-auto flex-1 font-sans">
                {txt}
              </pre>
            </div>
          </div>
        );
      })()}
      {/* Edit Layer A & Layer B Prompt Modal */}
      {editingSceneId && (() => {
        const scene = scenes.find((s) => s.id === editingSceneId);
        if (!scene) return null;
        return (
          <div
            className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
            onClick={() => setEditingSceneId(null)}
          >
            <div
              className="w-full max-w-3xl max-h-[88vh] rounded-2xl bg-[#101322] border border-slate-700/80 shadow-2xl flex flex-col overflow-hidden"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-mono text-[#8B5CF6]">
                    EDIT SCENE {String(scene.sceneNumber).padStart(2, '0')} PROMPTS
                  </p>
                  <h3 className="text-sm font-semibold text-[#F8FAFC]">{scene.title}</h3>
                </div>
                <button
                  type="button"
                  onClick={() => setEditingSceneId(null)}
                  className="p-1.5 rounded-lg text-[#9CA3AF] hover:text-white hover:bg-slate-800 cursor-pointer"
                  aria-label="Close prompt editor"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="p-5 space-y-4 overflow-y-auto flex-1">
                <label className="block space-y-1.5">
                  <span className="text-xs font-semibold text-[#3B82F6]">
                    Layer A · Main Cinematic Prompt (No Presenter)
                  </span>
                  <textarea
                    rows={6}
                    value={editMainPrompt}
                    onChange={(e) => setEditMainPrompt(e.target.value)}
                    className="w-full p-3 rounded-lg bg-[#080A12] border border-slate-700/80 text-xs leading-relaxed text-[#F8FAFC] focus:outline-none focus:border-[#3B82F6]"
                  />
                </label>
                <label className="block space-y-1.5">
                  <span className="text-xs font-semibold text-[#8B5CF6]">
                    Layer B · KidZoro Host Presenter Prompt
                  </span>
                  <textarea
                    rows={7}
                    value={editHostPrompt}
                    onChange={(e) => setEditHostPrompt(e.target.value)}
                    className="w-full p-3 rounded-lg bg-[#080A12] border border-slate-700/80 text-xs leading-relaxed text-[#F8FAFC] focus:outline-none focus:border-[#8B5CF6]"
                  />
                </label>
              </div>
              <div className="px-5 py-3.5 border-t border-slate-800 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditingSceneId(null)}
                  className="px-4 py-2 rounded-lg bg-[#15182A] hover:bg-slate-800 border border-slate-700 text-xs text-[#F8FAFC] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={savingEdit}
                  onClick={() => void handleSaveEdit(scene)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#8B5CF6] hover:bg-[#7C3AED] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{savingEdit ? 'Saving...' : 'Save Prompts'}</span>
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
