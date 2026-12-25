import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Film,
  GripVertical,
  Mic,
  Music,
  Play,
  Scissors,
  Sparkles,
  UserCheck,
  Volume2,
  VolumeX,
  ZoomIn,
} from 'lucide-react';
import { useStudio } from '../context/StudioContext.tsx';
import { formatDuration, videoStorage } from '../lib/storage.ts';
import { WorkflowStepper } from '../components/WorkflowStepper.tsx';
import { NoProjectPrompt } from '../components/NoProjectPrompt.tsx';
import {
  COMPOSITION_LABELS,
  formatTimecode,
  PRESENTER_POSITION_LABELS,
  type PresenterPosition,
  type Scene,
} from '../../shared/types.ts';

const CORNER_OPTIONS: Array<{ id: PresenterPosition; label: string }> = [
  { id: 'top_right', label: 'Top-Right' },
  { id: 'top_left', label: 'Top-Left' },
  { id: 'bottom_right', label: 'Bottom-Right' },
  { id: 'bottom_left', label: 'Bottom-Left' },
];

function pipPositionClass(pos: PresenterPosition): string {
  if (pos === 'top_left') return 'top-3 left-3';
  if (pos === 'bottom_right') return 'bottom-3 right-3';
  if (pos === 'bottom_left') return 'bottom-3 left-3';
  return 'top-3 right-3';
}

export function TimelineEditorPage() {
  const navigate = useNavigate();
  const {
    activeProject,
    scenes,
    thumbnails,
    activeAudioConfig,
    activePipConfig,
    updateProjectPipConfig,
    reorderTimeline,
    updateScene,
    pushToast,
  } = useStudio();

  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [selectedSceneId, setSelectedSceneId] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [presenterPreviewUrl, setPresenterPreviewUrl] = useState<string | null>(null);
  const [narrationUrl, setNarrationUrl] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const orderedScenes = useMemo(() => {
    if (!activeProject) return [];
    const byId = new Map(scenes.map((s) => [s.id, s]));
    const result: Scene[] = [];
    for (const id of activeProject.timelineOrder || []) {
      const s = byId.get(id);
      if (s) {
        result.push(s);
        byId.delete(id);
      }
    }
    byId.forEach((s) => result.push(s));
    return result;
  }, [activeProject, scenes]);

  const activeScene = orderedScenes.find((s) => s.id === selectedSceneId) || orderedScenes[0] || null;

  useEffect(() => {
    let urlToRevoke: string | null = null;
    let cancelled = false;
    const loadClip = async () => {
      if (!activeScene?.uploadedVideoReference?.videoId) {
        setPreviewUrl(null);
        return;
      }
      const record = await videoStorage.getMedia(activeScene.uploadedVideoReference.videoId);
      if (cancelled || !record) {
        setPreviewUrl(null);
        return;
      }
      urlToRevoke = URL.createObjectURL(record.blob);
      setPreviewUrl(urlToRevoke);
    };
    void loadClip();
    return () => {
      cancelled = true;
      if (urlToRevoke) URL.revokeObjectURL(urlToRevoke);
    };
  }, [activeScene?.id, activeScene?.uploadedVideoReference?.videoId]);

  useEffect(() => {
    let urlToRevoke: string | null = null;
    let cancelled = false;
    const loadPresenterClip = async () => {
      if (!activeScene?.presenterClipReference?.videoId) {
        setPresenterPreviewUrl(null);
        return;
      }
      const record = await videoStorage.getMedia(activeScene.presenterClipReference.videoId);
      if (cancelled || !record) {
        setPresenterPreviewUrl(null);
        return;
      }
      urlToRevoke = URL.createObjectURL(record.blob);
      setPresenterPreviewUrl(urlToRevoke);
    };
    void loadPresenterClip();
    return () => {
      cancelled = true;
      if (urlToRevoke) URL.revokeObjectURL(urlToRevoke);
    };
  }, [activeScene?.id, activeScene?.presenterClipReference?.videoId]);

  useEffect(() => {
    let revoke: string | null = null;
    let cancelled = false;
    const loadNarration = async () => {
      const id = activeAudioConfig.narrationRef?.audioId;
      if (!id) {
        setNarrationUrl(null);
        return;
      }
      const rec = await videoStorage.getMedia(id).catch(() => null);
      if (cancelled || !rec) {
        setNarrationUrl(null);
        return;
      }
      revoke = URL.createObjectURL(rec.blob);
      setNarrationUrl(revoke);
    };
    void loadNarration();
    return () => {
      cancelled = true;
      if (revoke) URL.revokeObjectURL(revoke);
    };
  }, [activeAudioConfig.narrationRef?.audioId]);

  if (!activeProject) {
    return (
      <NoProjectPrompt
        title="No active project selected"
        description="Open a project to arrange your uploaded scenes, configure Presenter PiP overlay, and preview tracks."
      />
    );
  }

  const moveItem = async (fromIdx: number, toIdx: number) => {
    if (toIdx < 0 || toIdx >= orderedScenes.length || fromIdx === toIdx) return;
    const next = [...orderedScenes];
    const [moved] = next.splice(fromIdx, 1);
    next.splice(toIdx, 0, moved);
    await reorderTimeline(
      activeProject.id,
      next.map((s) => s.id)
    );
    pushToast('Timeline order updated.', 'info');
  };

  const toggleTrim = async (scene: Scene) => {
    if (!scene.uploadedVideoReference) return;
    const trimMode = scene.uploadedVideoReference.trimMode === 'trim_10s' ? 'original' : 'trim_10s';
    await updateScene({
      ...scene,
      uploadedVideoReference: { ...scene.uploadedVideoReference, trimMode },
    });
  };

  const toggleMute = async (scene: Scene) => {
    if (!scene.uploadedVideoReference) return;
    await updateScene({
      ...scene,
      uploadedVideoReference: {
        ...scene.uploadedVideoReference,
        muted: !scene.uploadedVideoReference.muted,
      },
    });
  };

  const missingCount = orderedScenes.filter((s) => !s.uploadedVideoReference).length;
  const pipCount = orderedScenes.filter((s) => Boolean(s.presenterClipReference)).length;
  const totalUploadedDuration = orderedScenes.reduce((sum, s) => {
    const ref = s.uploadedVideoReference;
    if (!ref) return sum;
    return sum + (ref.trimMode === 'trim_10s' ? Math.min(10, ref.duration) : ref.duration);
  }, 0);

  const unitWidth = Math.round(96 * zoom);

  return (
    <div className="space-y-6">
      <WorkflowStepper />

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#F8FAFC]">
            Multi-Track Timeline Editor
          </h1>
          <p className="text-xs sm:text-sm text-[#9CA3AF] mt-1 tabular-nums">
            {orderedScenes.length - missingCount}/{orderedScenes.length} main visuals · {pipCount}/
            {orderedScenes.length} PiP clips · Total {formatDuration(totalUploadedDuration)}
          </p>
        </div>

        <div className="flex items-center gap-3 flex-wrap">
          <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-[#15182A] border border-slate-700/80">
            <ZoomIn className="w-3.5 h-3.5 text-[#9CA3AF]" />
            <input
              type="range"
              min={0.7}
              max={1.8}
              step={0.1}
              value={zoom}
              onChange={(e) => setZoom(Number(e.target.value))}
              className="w-20 accent-[#8B5CF6]"
              aria-label="Timeline zoom"
            />
          </div>
          <button
            type="button"
            onClick={() => navigate('/studio/export')}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg bg-[#8B5CF6] hover:bg-[#7C3AED] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
          >
            <span>Proceed to Export</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {missingCount > 0 && (
        <div className="rounded-xl bg-amber-500/10 border border-amber-500/35 px-4 py-3 flex items-center gap-2.5 text-xs text-amber-100">
          <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0" />
          <span>
            {missingCount} scene(s) are missing a Main Cinematic clip. Only uploaded main scenes
            will be merged in Final Export.
          </span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Preview Monitor with Live 4-Corner Rounded PiP Overlay */}
        <div className="lg:col-span-2 rounded-2xl bg-[#101322] border border-slate-800/80 p-5 space-y-4">
          <div className="relative aspect-video rounded-xl overflow-hidden bg-[#080A12] border border-slate-800 flex items-center justify-center">
            {activePipConfig.enabled && activePipConfig.layoutMode !== 'pip_corner' ? (
              <div className="w-full h-full flex">
                {/* Fixed LEFT 30% KidZoro Host Panel */}
                <div className="w-[30%] h-full bg-[#101322] border-r border-[#8B5CF6]/50 relative overflow-hidden flex items-center justify-center shrink-0">
                  {presenterPreviewUrl ? (
                    <video
                      key={presenterPreviewUrl}
                      src={presenterPreviewUrl}
                      autoPlay
                      loop
                      muted
                      playsInline
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="text-center px-2 space-y-1 text-violet-200/80">
                      <UserCheck className="w-6 h-6 mx-auto text-[#8B5CF6]" />
                      <p className="text-[10px] font-semibold leading-tight">KidZoro Host</p>
                      <p className="text-[9px] text-[#9CA3AF] tabular-nums">LEFT · 30% Fixed</p>
                    </div>
                  )}
                  <span className="absolute top-2 left-2 px-1.5 py-0.5 rounded bg-black/70 text-[9px] font-semibold text-violet-200 tabular-nums pointer-events-none">
                    HOST 30%
                  </span>
                </div>

                {/* Fixed RIGHT 70% Cinematic Story Visual Panel */}
                <div className="w-[70%] h-full bg-[#080A12] relative overflow-hidden flex items-center justify-center">
                  {previewUrl ? (
                    <video
                      key={previewUrl}
                      src={previewUrl}
                      controls
                      muted={activeAudioConfig.muteClipAudio || activeScene?.uploadedVideoReference?.muted}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="text-center text-[#9CA3AF] space-y-2 p-6">
                      <Film className="w-8 h-8 mx-auto opacity-60" />
                      <p className="text-xs">
                        {activeScene
                          ? `Scene ${String(activeScene.sceneNumber).padStart(2, '0')} is waiting for RIGHT 70% Cinematic Visual clip`
                          : 'No scenes available'}
                      </p>
                    </div>
                  )}
                  <span className="absolute top-2 right-2 px-1.5 py-0.5 rounded bg-black/70 text-[9px] font-semibold text-blue-200 tabular-nums pointer-events-none">
                    CINEMATIC 70%
                  </span>
                </div>
              </div>
            ) : (
              <>
                {previewUrl ? (
                  <video
                    key={previewUrl}
                    src={previewUrl}
                    controls
                    muted={activeAudioConfig.muteClipAudio || activeScene?.uploadedVideoReference?.muted}
                    className="w-full h-full object-contain"
                  />
                ) : (
                  <div className="text-center text-[#9CA3AF] space-y-2 p-6">
                    <Film className="w-8 h-8 mx-auto opacity-60" />
                    <p className="text-xs">
                      {activeScene
                        ? `Scene ${String(activeScene.sceneNumber).padStart(2, '0')} is waiting for Main Cinematic clip`
                        : 'No scenes available'}
                    </p>
                  </div>
                )}

                {/* Legacy Corner Presenter PiP Preview */}
                {activePipConfig.enabled && (presenterPreviewUrl || previewUrl) && (
                  <div
                    style={{ width: `${activePipConfig.sizePercent}%` }}
                    className={`absolute ${pipPositionClass(activePipConfig.position)} aspect-square overflow-hidden bg-[#080A12]/90 shadow-2xl pointer-events-none ${
                      activePipConfig.roundedCorners ? 'rounded-2xl' : 'rounded-none'
                    } ${
                      activePipConfig.borderEnabled ? 'border-2 border-[#8B5CF6]' : 'border border-transparent'
                    }`}
                  >
                    {presenterPreviewUrl ? (
                      <video
                        key={presenterPreviewUrl}
                        src={presenterPreviewUrl}
                        autoPlay
                        loop
                        muted
                        playsInline
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="w-full h-full flex flex-col items-center justify-center text-center px-1.5 text-violet-200/80 bg-[#15182A]/85">
                        <UserCheck className="w-5 h-5 text-[#8B5CF6] mb-1" />
                        <span className="text-[9px] font-medium leading-tight">
                          PiP ({activePipConfig.sizePercent}%)
                        </span>
                        <span className="text-[8px] text-[#9CA3AF]">No clip yet</span>
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
          </div>

          {/* Interactive 4-Corner Presenter PiP Controls */}
          <div className="rounded-xl bg-[#15182A] border border-[#8B5CF6]/30 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 flex-wrap">
              <label className="inline-flex items-center gap-2 text-xs font-medium text-[#F8FAFC] cursor-pointer">
                <input
                  type="checkbox"
                  checked={activePipConfig.enabled}
                  onChange={(e) =>
                    updateProjectPipConfig(activeProject.id, { enabled: e.target.checked })
                  }
                  className="accent-[#8B5CF6]"
                />
                <span>Presenter PiP</span>
              </label>

              <div className="flex items-center rounded-lg overflow-hidden border border-slate-700 bg-[#101322] flex-wrap">
                {CORNER_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={!activePipConfig.enabled}
                    onClick={() => updateProjectPipConfig(activeProject.id, { position: opt.id })}
                    className={`px-2 py-1 text-[10px] font-medium cursor-pointer disabled:opacity-40 whitespace-nowrap ${
                      activePipConfig.position === opt.id
                        ? 'bg-[#8B5CF6] text-white'
                        : 'text-[#9CA3AF] hover:text-[#F8FAFC]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              <label className="inline-flex items-center gap-2 text-[11px] text-[#9CA3AF] tabular-nums">
                <span>Size {activePipConfig.sizePercent}%</span>
                <input
                  type="range"
                  min={15}
                  max={30}
                  step={1}
                  disabled={!activePipConfig.enabled}
                  value={activePipConfig.sizePercent}
                  onChange={(e) =>
                    updateProjectPipConfig(activeProject.id, {
                      sizePercent: Number(e.target.value),
                    })
                  }
                  className="w-20 accent-[#8B5CF6]"
                />
              </label>
            </div>

            <div className="flex items-center gap-3 text-[11px] text-[#9CA3AF]">
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={activePipConfig.roundedCorners}
                  disabled={!activePipConfig.enabled}
                  onChange={(e) =>
                    updateProjectPipConfig(activeProject.id, { roundedCorners: e.target.checked })
                  }
                  className="accent-[#8B5CF6]"
                />
                <span>Rounded</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={activePipConfig.borderEnabled}
                  disabled={!activePipConfig.enabled}
                  onChange={(e) =>
                    updateProjectPipConfig(activeProject.id, { borderEnabled: e.target.checked })
                  }
                  className="accent-[#8B5CF6]"
                />
                <span>Border</span>
              </label>
            </div>
          </div>

          {activeScene && (
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1 flex-1 min-w-[200px]">
                <p className="font-mono text-xs text-[#8B5CF6] tabular-nums">
                  SCENE {String(activeScene.sceneNumber).padStart(2, '0')} ·{' '}
                  {formatTimecode(activeScene.startTime)}–{formatTimecode(activeScene.endTime)}
                  {activeScene.compositionMode
                    ? ` · ${COMPOSITION_LABELS[activeScene.compositionMode]}`
                    : ''}{' '}
                  · {activeScene.title}
                </p>
                <p className="text-xs sm:text-sm text-[#F8FAFC]/90 leading-relaxed">
                  {activeScene.narration}
                </p>
              </div>

              {activeScene.uploadedVideoReference && (
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => void toggleTrim(activeScene)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#15182A] border border-slate-700 text-[11px] text-[#F8FAFC] cursor-pointer"
                  >
                    <Scissors className="w-3 h-3" />
                    <span>
                      {activeScene.uploadedVideoReference.trimMode === 'trim_10s'
                        ? 'Trim 10s'
                        : 'Original'}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void toggleMute(activeScene)}
                    className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-[11px] cursor-pointer ${
                      activeScene.uploadedVideoReference.muted
                        ? 'bg-rose-500/15 border-rose-500/40 text-rose-300'
                        : 'bg-[#15182A] border-slate-700 text-[#F8FAFC]'
                    }`}
                  >
                    {activeScene.uploadedVideoReference.muted ? (
                      <>
                        <VolumeX className="w-3 h-3" />
                        <span>Muted</span>
                      </>
                    ) : (
                      <>
                        <Volume2 className="w-3 h-3" />
                        <span>Audio On</span>
                      </>
                    )}
                  </button>
                </div>
              )}
            </div>
          )}

          {narrationUrl && (
            <div className="pt-3 border-t border-slate-800/70 space-y-1.5">
              <p className="text-[11px] text-[#9CA3AF] flex items-center gap-1.5">
                <Mic className="w-3.5 h-3.5 text-[#8B5CF6]" />
                Linked Narration Preview ({activeAudioConfig.narrationRef?.fileName})
              </p>
              <audio ref={audioRef} src={narrationUrl} controls className="w-full h-9" />
            </div>
          )}
        </div>

        {/* Ordered Sequence */}
        <div className="rounded-2xl bg-[#15182A]/90 border border-slate-800/80 p-4 space-y-2 max-h-[600px] overflow-y-auto">
          <p className="text-xs font-medium text-[#9CA3AF] px-1 pb-2 border-b border-slate-800/70">
            Drag or use arrows to reorder sequence
          </p>

          {orderedScenes.map((scene, idx) => {
            const ref = scene.uploadedVideoReference;
            const presRef = scene.presenterClipReference;
            const thumb = ref?.videoId ? thumbnails[ref.videoId] : undefined;
            const isSelected = activeScene?.id === scene.id;

            return (
              <div
                key={scene.id}
                draggable
                onDragStart={() => setDragIndex(idx)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={() => {
                  if (dragIndex !== null && dragIndex !== idx) {
                    void moveItem(dragIndex, idx);
                  }
                  setDragIndex(null);
                }}
                onClick={() => setSelectedSceneId(scene.id)}
                className={`flex items-center gap-3 p-2.5 rounded-xl border transition-colors cursor-pointer ${
                  isSelected
                    ? 'bg-[#8B5CF6]/15 border-[#8B5CF6]'
                    : 'bg-[#101322] border-slate-800/80 hover:border-slate-600'
                }`}
              >
                <GripVertical className="w-4 h-4 text-[#9CA3AF]/60 shrink-0" />
                <div className="w-14 h-9 rounded-md overflow-hidden bg-[#080A12] shrink-0 flex items-center justify-center relative">
                  {thumb ? (
                    <img src={thumb} alt="" className="w-full h-full object-cover" />
                  ) : (
                    <Play className="w-3.5 h-3.5 text-[#9CA3AF]/40" />
                  )}
                  {presRef && (
                    <span className="absolute top-0.5 right-0.5 w-2 h-2 rounded-full bg-[#8B5CF6] border border-white/60" />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-medium text-[#F8FAFC] truncate">
                    {String(scene.sceneNumber).padStart(2, '0')} · {scene.title}
                  </p>
                  <p className="text-[10px] text-[#9CA3AF] truncate">
                    <span className={ref ? 'text-blue-300' : ''}>
                      {ref ? 'Main OK' : 'No Main'}
                    </span>
                    {' · '}
                    <span className={presRef ? 'text-violet-300' : ''}>
                      {presRef ? 'PiP OK' : 'No PiP'}
                    </span>
                  </p>
                </div>
                <div className="flex flex-col gap-0.5 shrink-0">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      void moveItem(idx, idx - 1);
                    }}
                    disabled={idx === 0}
                    className="p-0.5 text-[#9CA3AF] hover:text-[#F8FAFC] disabled:opacity-30 cursor-pointer"
                    aria-label="Move scene up"
                  >
                    <ArrowUp className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      void moveItem(idx, idx + 1);
                    }}
                    disabled={idx === orderedScenes.length - 1}
                    className="p-0.5 text-[#9CA3AF] hover:text-[#F8FAFC] disabled:opacity-30 cursor-pointer"
                    aria-label="Move scene down"
                  >
                    <ArrowDown className="w-3 h-3" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* 5-Track Visual Lanes */}
      <section className="rounded-2xl bg-[#101322] border border-slate-800/80 p-4 space-y-3 overflow-x-auto">
        <div className="min-w-max space-y-2.5">
          {/* Track 1: Main Cinematic (80-85%) */}
          <div className="flex items-center gap-3">
            <div className="w-44 shrink-0 flex items-center gap-1.5 text-[11px] font-medium text-blue-200">
              <Film className="w-3.5 h-3.5 text-[#3B82F6]" />
              <span>Main Cinematic (80–85%)</span>
            </div>
            <div className="flex items-center gap-1.5">
              {orderedScenes.map((scene) => (
                <button
                  key={scene.id}
                  type="button"
                  onClick={() => setSelectedSceneId(scene.id)}
                  style={{ width: unitWidth }}
                  className={`h-9 px-2 rounded-md border text-[10px] truncate text-left cursor-pointer transition-colors ${
                    scene.uploadedVideoReference
                      ? 'bg-[#3B82F6]/25 border-[#3B82F6]/70 text-white'
                      : 'bg-[#3B82F6]/10 border-dashed border-[#3B82F6]/35 text-blue-300/70'
                  }`}
                >
                  #{String(scene.sceneNumber).padStart(2, '0')} {scene.title}
                </button>
              ))}
            </div>
          </div>

          {/* Track 2: Presenter PiP Overlay */}
          <div className="flex items-center gap-3">
            <div className="w-44 shrink-0 flex items-center gap-1.5 text-[11px] font-medium text-violet-200">
              <UserCheck className="w-3.5 h-3.5 text-[#8B5CF6]" />
              <span className="truncate">
                PiP ({PRESENTER_POSITION_LABELS[activePipConfig.position].replace(' Corner', '')})
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              {orderedScenes.map((scene) => (
                <button
                  key={scene.id}
                  type="button"
                  onClick={() => setSelectedSceneId(scene.id)}
                  style={{ width: unitWidth }}
                  className={`h-8 px-2 rounded-md border text-[10px] truncate text-left cursor-pointer transition-colors ${
                    scene.presenterClipReference
                      ? 'bg-[#8B5CF6]/30 border-[#8B5CF6]/70 text-white'
                      : 'bg-[#15182A]/50 border-dashed border-slate-700 text-[#9CA3AF]/60'
                  }`}
                >
                  {scene.presenterClipReference
                    ? `PiP #${String(scene.sceneNumber).padStart(2, '0')}`
                    : '—'}
                </button>
              ))}
            </div>
          </div>

          {/* Track 3: Narration Audio */}
          <div className="flex items-center gap-3">
            <div className="w-44 shrink-0 flex items-center gap-1.5 text-[11px] font-medium text-emerald-200">
              <Mic className="w-3.5 h-3.5 text-emerald-400" />
              <span>{activeProject.reviewSettings.language} Narration</span>
            </div>
            <div
              style={{ width: Math.max(unitWidth, orderedScenes.length * (unitWidth + 6) - 6) }}
              className={`h-8 px-3 rounded-md border flex items-center text-[10px] ${
                activeAudioConfig.narrationRef
                  ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-200'
                  : 'bg-[#15182A]/50 border-dashed border-slate-700 text-[#9CA3AF]'
              }`}
            >
              {activeAudioConfig.narrationRef
                ? `${activeAudioConfig.narrationRef.fileName} (${formatDuration(activeAudioConfig.narrationRef.duration)} · ${Math.round(activeAudioConfig.narrationVolume * 100)}%)`
                : 'No narration audio — generate Tamil TTS or upload in Video & Audio Uploads'}
            </div>
          </div>

          {/* Track 4: Background Music */}
          <div className="flex items-center gap-3">
            <div className="w-44 shrink-0 flex items-center gap-1.5 text-[11px] font-medium text-amber-200">
              <Music className="w-3.5 h-3.5 text-amber-400" />
              <span>Background Music</span>
            </div>
            <div
              style={{ width: Math.max(unitWidth, orderedScenes.length * (unitWidth + 6) - 6) }}
              className={`h-8 px-3 rounded-md border flex items-center text-[10px] ${
                activeAudioConfig.musicRef
                  ? 'bg-amber-500/20 border-amber-500/50 text-amber-200'
                  : 'bg-[#15182A]/50 border-dashed border-slate-700 text-[#9CA3AF]'
              }`}
            >
              {activeAudioConfig.musicRef
                ? `${activeAudioConfig.musicRef.fileName} (Auto-loop · ${Math.round(activeAudioConfig.musicVolume * 100)}% · Fade ${activeAudioConfig.fadeInSec}s/${activeAudioConfig.fadeOutSec}s)`
                : 'No background music uploaded — optional'}
            </div>
          </div>

          {/* Track 5: Scene Transitions */}
          <div className="flex items-center gap-3">
            <div className="w-44 shrink-0 flex items-center gap-1.5 text-[11px] font-medium text-cyan-200">
              <Sparkles className="w-3.5 h-3.5 text-cyan-400" />
              <span>Scene Transitions</span>
            </div>
            <div className="flex items-center gap-1.5">
              {orderedScenes.map((scene) => (
                <div
                  key={scene.id}
                  style={{ width: unitWidth }}
                  title={scene.transition}
                  className="h-7 px-2 rounded-md border border-cyan-500/30 bg-cyan-500/10 text-[9px] text-cyan-100 flex items-center truncate"
                >
                  {scene.transition || 'Smooth cut'}
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
