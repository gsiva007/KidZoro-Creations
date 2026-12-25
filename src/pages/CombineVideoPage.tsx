import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Download,
  Film,
  Lock,
  Music,
  RefreshCw,
  Trash2,
  UploadCloud,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useStudio } from '../context/StudioContext.tsx';
import { renderExportMp4Server } from '../lib/api.ts';
import { getExportDimensions, isSupportedVideoFile } from '../lib/ffmpeg.ts';
import {
  computeFileHash,
  extractVideoMetadata,
  formatBytes,
  formatDuration,
  isSupportedAudioFile,
  videoStorage,
} from '../lib/storage.ts';
import { WorkflowStepper } from '../components/WorkflowStepper.tsx';
import { NoProjectPrompt } from '../components/NoProjectPrompt.tsx';
import { getPromptWorkflowSummary } from '../../shared/scenePromptWorkflow.ts';
import { logStudioEvent } from '../../shared/logger.ts';
import {
  formatTimecode,
  getCompositionDimensions,
  type AspectRatio,
  type ExportQuality,
  type Scene,
} from '../../shared/types.ts';

const MAX_VIDEO_UPLOAD_BYTES = 200 * 1024 * 1024; // 200 MB (matches server multer limit)
const MAX_MUSIC_UPLOAD_BYTES = 50 * 1024 * 1024; // 50 MB

export function CombineVideoPage() {
  const navigate = useNavigate();
  const {
    activeProject,
    scenes,
    exportsHistory,
    thumbnails,
    activeAudioConfig,
    activePipConfig,
    systemStatus,
    updateProject,
    updateScene,
    uploadProjectAudio,
    removeProjectAudio,
    updateProjectAudioConfig,
    addExportRecord,
    refreshThumbnailsForProject,
    pushToast,
  } = useStudio();

  const [uploadingId, setUploadingId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);
  const [previewUrls, setPreviewUrls] = useState<Record<string, string>>({});
  const [uploadingMusic, setUploadingMusic] = useState(false);
  const [musicUrl, setMusicUrl] = useState<string | null>(null);

  const [aspectRatio, setAspectRatio] = useState<AspectRatio>('16:9');
  const [quality, setQuality] = useState<ExportQuality>('high');
  const [frameRate, setFrameRate] = useState<24 | 30 | 60>(30);

  const [combining, setCombining] = useState(false);
  const inFlightMergeRef = useRef(false);
  const [progressStage, setProgressStage] = useState<string | null>(null);
  const [progressPct, setProgressPct] = useState(0);
  const [exportError, setExportError] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [musicError, setMusicError] = useState<string | null>(null);
  const [needsRemerge, setNeedsRemerge] = useState(false);

  const [finalUrl, setFinalUrl] = useState<string | null>(null);
  const [finalBlob, setFinalBlob] = useState<Blob | null>(null);
  const [finalMeta, setFinalMeta] = useState<{
    duration: number;
    resolution: string;
    size: number;
    videoCodec: string;
    audioCodec: string;
  } | null>(null);

  useEffect(() => {
    if (activeProject) {
      setAspectRatio(activeProject.reviewSettings.aspectRatio || '16:9');
      setQuality(activeProject.exportQuality || 'high');
      setFrameRate(activeProject.exportFrameRate || 30);
      setNeedsRemerge(false);
    }
  }, [activeProject?.id]);

  // Restore saved clip video previews from IndexedDB after refresh
  useEffect(() => {
    let cancelled = false;
    const created: string[] = [];
    const loadPreviews = async () => {
      const next: Record<string, string> = {};
      for (const s of scenes) {
        const ref = s.uploadedVideoReference;
        if (!ref?.videoId) continue;
        const stored = await videoStorage.getMedia(ref.videoId).catch(() => null);
        if (stored?.blob && !cancelled) {
          const url = URL.createObjectURL(stored.blob);
          created.push(url);
          next[s.id] = url;
        }
      }
      if (!cancelled) {
        setPreviewUrls((prev) => {
          Object.values(prev).forEach((u) => URL.revokeObjectURL(u));
          return next;
        });
      } else {
        created.forEach((u) => URL.revokeObjectURL(u));
      }
    };
    void loadPreviews();
    return () => {
      cancelled = true;
      created.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [activeProject?.id, scenes.map((s) => s.uploadedVideoReference?.videoId || '').join('|')]);

  // Restore background music preview
  useEffect(() => {
    let cancelled = false;
    let revoke: string | null = null;
    const load = async () => {
      const id = activeAudioConfig.musicRef?.audioId;
      if (!id) {
        setMusicUrl(null);
        return;
      }
      const stored = await videoStorage.getMedia(id).catch(() => null);
      if (!cancelled && stored?.blob) {
        revoke = URL.createObjectURL(stored.blob);
        setMusicUrl(revoke);
      } else if (!cancelled) {
        setMusicUrl(null);
      }
    };
    void load();
    return () => {
      cancelled = true;
      if (revoke) URL.revokeObjectURL(revoke);
    };
  }, [activeAudioConfig.musicRef?.audioId]);

  // Restore last completed MP4 preview from IndexedDB across page refresh
  useEffect(() => {
    let cancelled = false;
    let revoke: string | null = null;
    const latestOk = exportsHistory.find((r) => r.status === 'completed' && r.fileReference);
    if (!latestOk) {
      setFinalUrl(null);
      setFinalBlob(null);
      setFinalMeta(null);
      return;
    }
    const loadLatest = async () => {
      const stored = await videoStorage.getMedia(latestOk.fileReference).catch(() => null);
      if (!cancelled && stored?.blob) {
        revoke = URL.createObjectURL(stored.blob);
        setFinalUrl(revoke);
        setFinalBlob(stored.blob);
        setFinalMeta({
          duration: latestOk.duration,
          resolution: latestOk.resolution,
          size: stored.blob.size,
          videoCodec: 'h264',
          audioCodec: 'aac',
        });
      }
    };
    void loadLatest();
    return () => {
      cancelled = true;
      if (revoke) URL.revokeObjectURL(revoke);
    };
  }, [activeProject?.id, exportsHistory.find((r) => r.status === 'completed')?.id]);

  // Scene ordering respects timelineOrder if customized
  const orderedScenes = useMemo(() => {
    if (!activeProject) return [];
    const byId = new Map(scenes.map((s) => [s.id, s]));
    const list: Scene[] = [];
    for (const id of activeProject.timelineOrder || []) {
      const s = byId.get(id);
      if (s) {
        list.push(s);
        byId.delete(id);
      }
    }
    const remaining = Array.from(byId.values()).sort((a, b) => a.sceneNumber - b.sceneNumber);
    return [...list, ...remaining];
  }, [activeProject, scenes]);

  if (!activeProject) {
    return (
      <NoProjectPrompt
        title="No active project selected"
        description="Open or create a project to upload your generated Gemini clips and combine them into one MP4."
      />
    );
  }

  const promptSummary = getPromptWorkflowSummary(orderedScenes);
  const allPromptsApproved =
    orderedScenes.length > 0 && promptSummary.approved === promptSummary.total;
  const remainingPromptsCount = Math.max(0, promptSummary.total - promptSummary.approved);

  const uploadedScenes = orderedScenes.filter((s) => Boolean(s.uploadedVideoReference));
  const missingScenes = orderedScenes.filter((s) => !s.uploadedVideoReference);
  const allUploaded = orderedScenes.length > 0 && missingScenes.length === 0;
  const dims = getExportDimensions(aspectRatio, quality);

  // Stage 8 Access Control: Video Combiner requires all scene prompts to be approved first
  if (orderedScenes.length > 0 && !allPromptsApproved) {
    return (
      <div className="space-y-6">
        <WorkflowStepper />
        <section className="rounded-2xl bg-[#101322] border border-amber-500/35 p-8 sm:p-10 text-center space-y-4 max-w-2xl mx-auto">
          <div className="w-12 h-12 rounded-2xl bg-amber-500/15 border border-amber-500/35 flex items-center justify-center mx-auto">
            <Lock className="w-6 h-6 text-amber-300" />
          </div>
          <h1 className="font-display text-xl sm:text-2xl font-bold text-[#F8FAFC]">
            Approve All Scene Prompts First
          </h1>
          <p className="text-sm text-[#9CA3AF] leading-relaxed">
            Video Combiner unlocks after every scene prompt is reviewed and approved in Prompt
            Studio.{' '}
            <strong className="text-amber-300 tabular-nums">
              {remainingPromptsCount} prompt{remainingPromptsCount === 1 ? '' : 's'} remaining
            </strong>{' '}
            ({promptSummary.approved} of {promptSummary.total} approved).
          </p>
          <p className="text-xs text-[#9CA3AF]">
            Missing prompts are never auto-generated when opening this page.
          </p>
          <div className="pt-2">
            <Link
              to="/studio/prompts"
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-white text-sm font-semibold"
            >
              <span>Go to Prompt Studio</span>
            </Link>
          </div>
        </section>
      </div>
    );
  }

  const handleUploadClip = async (scene: Scene, file: File | undefined) => {
    if (!file) return;
    setUploadError(null);
    if (!isSupportedVideoFile(file)) {
      const msg = `Unsupported video format for "${file.name}". Please upload an MP4, WebM, or MOV video clip.`;
      setUploadError(msg);
      pushToast(msg, 'error');
      return;
    }
    if (file.size <= 0) {
      const msg = `Selected file "${file.name}" is empty (0 bytes).`;
      setUploadError(msg);
      pushToast(msg, 'error');
      return;
    }
    if (file.size > MAX_VIDEO_UPLOAD_BYTES) {
      const msg = `Video "${file.name}" is too large (${formatBytes(file.size)}). Maximum allowed size is ${formatBytes(MAX_VIDEO_UPLOAD_BYTES)} per clip.`;
      setUploadError(msg);
      pushToast(msg, 'error');
      return;
    }

    setUploadingId(scene.id);
    try {
      const [meta, fileHash] = await Promise.all([
        extractVideoMetadata(file),
        computeFileHash(file),
      ]);

      const key = `${activeProject.id}_${scene.id}`;
      const isReplace = Boolean(scene.uploadedVideoReference);
      await videoStorage.saveMedia({
        key,
        projectId: activeProject.id,
        sceneId: scene.id,
        kind: 'clip',
        fileName: file.name,
        mimeType: file.type || 'video/mp4',
        fileSize: file.size,
        duration: meta.duration,
        width: meta.width,
        height: meta.height,
        fileHash,
        thumbnailDataUrl: meta.thumbnailDataUrl,
        blob: file,
        createdAt: new Date().toISOString(),
      });

      await updateScene({
        ...scene,
        uploadedVideoReference: {
          videoId: key,
          fileName: file.name,
          fileSize: file.size,
          mimeType: file.type || 'video/mp4',
          duration: meta.duration,
          width: meta.width,
          height: meta.height,
          fileHash,
          storageProvider: 'indexeddb',
          localStorageReference: key,
          uploadedAt: new Date().toISOString(),
          trimMode: 'original',
          muted: false,
          track: 'cinematic',
        },
        status: 'Ready',
      });

      if (finalUrl) setNeedsRemerge(true);
      await refreshThumbnailsForProject(activeProject.id);
      logStudioEvent('SUCCESS', 'VIDEO_UPLOADED', {
        projectId: activeProject.id,
        sceneNumber: scene.sceneNumber,
        fileSize: file.size,
        videoDurationSec: meta.duration,
        resolution: `${meta.width}x${meta.height}`,
        replaced: isReplace,
        status: 'ok',
      });
      pushToast(
        `${isReplace ? 'Replaced' : 'Saved'} Scene ${String(scene.sceneNumber).padStart(2, '0')} (${file.name}).`,
        'success'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to save video clip.';
      setUploadError(msg);
      pushToast(msg, 'error');
    } finally {
      setUploadingId(null);
    }
  };

  const handleRemoveClip = async (scene: Scene) => {
    const prevRef = scene.uploadedVideoReference;
    if (prevRef?.videoId) {
      await videoStorage.deleteMedia(prevRef.videoId).catch(() => undefined);
    }
    await updateScene({
      ...scene,
      uploadedVideoReference: null,
      status: 'Waiting for upload',
    });
    if (finalUrl) setNeedsRemerge(true);
    logStudioEvent('INFO', 'VIDEO_REMOVED', {
      projectId: activeProject.id,
      sceneNumber: scene.sceneNumber,
      fileSize: prevRef?.fileSize,
      videoDurationSec: prevRef?.duration,
      status: 'ok',
    });
    pushToast(`Removed clip from Scene ${String(scene.sceneNumber).padStart(2, '0')}.`, 'info');
  };

  const handleToggleMute = async (scene: Scene) => {
    if (!scene.uploadedVideoReference) return;
    await updateScene({
      ...scene,
      uploadedVideoReference: {
        ...scene.uploadedVideoReference,
        muted: !scene.uploadedVideoReference.muted,
      },
    });
    if (finalUrl) setNeedsRemerge(true);
  };

  const handleMove = async (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= orderedScenes.length) return;
    const movedScene = orderedScenes[index];
    const nextOrder = orderedScenes.map((s) => s.id);
    const [moved] = nextOrder.splice(index, 1);
    nextOrder.splice(target, 0, moved);
    await updateProject(activeProject.id, { timelineOrder: nextOrder });
    if (finalUrl) setNeedsRemerge(true);
    logStudioEvent('INFO', 'VIDEO_REORDERED', {
      projectId: activeProject.id,
      sceneNumber: movedScene?.sceneNumber,
      count: orderedScenes.length,
      fromPosition: index + 1,
      toPosition: target + 1,
      status: 'ok',
    });
  };

  const handleMusicUpload = async (file: File | undefined) => {
    if (!file) return;
    setMusicError(null);
    if (!isSupportedAudioFile(file)) {
      const msg = 'Unsupported audio format. Please upload an MP3, WAV, M4A, AAC, or OGG file.';
      setMusicError(msg);
      pushToast(msg, 'error');
      return;
    }
    if (file.size <= 0) {
      const msg = 'Selected background music file is empty (0 bytes).';
      setMusicError(msg);
      pushToast(msg, 'error');
      return;
    }
    if (file.size > MAX_MUSIC_UPLOAD_BYTES) {
      const msg = `Music file is too large (${formatBytes(file.size)}). Maximum allowed size is ${formatBytes(MAX_MUSIC_UPLOAD_BYTES)}.`;
      setMusicError(msg);
      pushToast(msg, 'error');
      return;
    }
    setUploadingMusic(true);
    try {
      await uploadProjectAudio(activeProject.id, 'music', file);
      if (finalUrl) setNeedsRemerge(true);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to save background music.';
      setMusicError(msg);
      pushToast(msg, 'error');
    } finally {
      setUploadingMusic(false);
    }
  };

  const handleCombine = async () => {
    if (inFlightMergeRef.current || combining) return;
    if (!allPromptsApproved) {
      const msg = 'All scene prompts must be approved before combining videos.';
      setExportError(msg);
      pushToast(msg, 'error');
      return;
    }
    if (!allUploaded) {
      const missingList = missingScenes
        .map((m) => `S${String(m.sceneNumber).padStart(2, '0')}`)
        .join(', ');
      const msg = `Upload a clip for every scene before combining. Missing: ${missingList}.`;
      setExportError(msg);
      pushToast(msg, 'error');
      return;
    }

    inFlightMergeRef.current = true;
    const startedAt = Date.now();
    setCombining(true);
    setExportError(null);
    setProgressPct(8);
    setProgressStage('Reading uploaded clips from local browser storage...');
    logStudioEvent('INFO', 'VIDEO_MERGE_STARTED', {
      projectId: activeProject.id,
      count: orderedScenes.length,
      aspectRatio,
      hasMusic: Boolean(activeAudioConfig.musicRef),
      status: 'pending',
    });

    try {
      const clips = [];
      for (let i = 0; i < orderedScenes.length; i++) {
        const s = orderedScenes[i];
        const ref = s.uploadedVideoReference!;
        const stored = await videoStorage.getMedia(ref.videoId);
        if (!stored?.blob || stored.blob.size <= 0) {
          throw new Error(
            `Clip for Scene ${String(s.sceneNumber).padStart(2, '0')} is missing from local storage. Please re-upload it.`
          );
        }
        clips.push({
          blob: stored.blob,
          fileName: ref.fileName || `scene_${String(s.sceneNumber).padStart(2, '0')}.mp4`,
          trim10s: false,
          muted: Boolean(ref.muted),
        });
      }

      let musicPayload: { blob: Blob; fileName: string; volume: number } | undefined;
      if (activeAudioConfig.musicRef) {
        const rec = await videoStorage.getMedia(activeAudioConfig.musicRef.audioId);
        if (rec?.blob) {
          musicPayload = {
            blob: rec.blob,
            fileName: activeAudioConfig.musicRef.fileName,
            volume: activeAudioConfig.musicVolume,
          };
        }
      }

      await updateProject(activeProject.id, {
        exportFrameRate: frameRate,
        exportQuality: quality,
        reviewSettings: { ...activeProject.reviewSettings, aspectRatio },
      });

      setProgressPct(18);
      setProgressStage(`Uploading ${clips.length} clip(s) to server FFmpeg...`);

      const result = await renderExportMp4Server({
        projectId: activeProject.id,
        expectedSceneCount: orderedScenes.length,
        allPromptsApproved,
        onUploadProgress: (pct) => {
          if (pct < 100) {
            setProgressPct(18 + Math.round(pct * 0.32));
            setProgressStage(`Uploading ${clips.length} clip(s) to server (${pct}%)...`);
          } else {
            setProgressPct(55);
            setProgressStage(
              `Normalizing ${clips.length} clip(s) to ${dims.resolution} @ ${frameRate}fps (H.264 / AAC) and combining...`
            );
          }
        },
        clips,
        music: musicPayload,
        aspectRatio,
        quality,
        frameRate,
        fadeInSec: activeAudioConfig.fadeInSec,
        fadeOutSec: activeAudioConfig.fadeOutSec,
        muteClipAudio: false,
        pip: activePipConfig,
      });

      setProgressPct(88);
      setProgressStage('Saving verified MP4 to local library...');

      const exportKey = `${activeProject.id}_export_${Date.now()}`;
      await videoStorage.saveMedia({
        key: exportKey,
        projectId: activeProject.id,
        kind: 'export',
        fileName: `${activeProject.projectName.replace(/[^a-z0-9]+/gi, '_')}.mp4`,
        mimeType: 'video/mp4',
        fileSize: result.blob.size,
        duration: result.duration,
        width: result.width,
        height: result.height,
        fileHash: exportKey,
        thumbnailDataUrl: '',
        blob: result.blob,
        createdAt: new Date().toISOString(),
      });

      await addExportRecord({
        projectId: activeProject.id,
        format: 'mp4',
        aspectRatio,
        resolution: result.resolution,
        quality,
        duration: result.duration,
        frameRate,
        fileSize: result.blob.size,
        sceneCount: orderedScenes.length,
        storageProvider: 'indexeddb',
        fileReference: exportKey,
        status: 'completed',
      });

      if (finalUrl) URL.revokeObjectURL(finalUrl);
      setFinalUrl(URL.createObjectURL(result.blob));
      setFinalBlob(result.blob);
      setFinalMeta({
        duration: result.duration,
        resolution: result.resolution,
        size: result.blob.size,
        videoCodec: result.videoCodec,
        audioCodec: result.audioCodec,
      });
      setNeedsRemerge(false);
      setProgressPct(100);
      setProgressStage(null);
      logStudioEvent('SUCCESS', 'VIDEO_MERGED', {
        projectId: activeProject.id,
        count: orderedScenes.length,
        fileSize: result.blob.size,
        videoDurationSec: result.duration,
        resolution: result.resolution,
        durationMs: Date.now() - startedAt,
        status: 'ok',
      });
      pushToast('Final MP4 combined, verified with ffprobe, and ready to download!', 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to combine video clips.';
      setExportError(msg);
      setProgressStage(null);
      setProgressPct(0);
      logStudioEvent('ERROR', 'VIDEO_MERGE_FAILED', {
        projectId: activeProject.id,
        durationMs: Date.now() - startedAt,
        status: 'failed',
        message: msg,
      });
      pushToast('Combine failed — all uploaded clips remain saved safely.', 'error');
    } finally {
      inFlightMergeRef.current = false;
      setCombining(false);
    }
  };

  const handleDownloadFinal = () => {
    if (!finalBlob || !finalUrl) return;
    const slug = activeProject.contentTitle
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 48);
    const a = document.createElement('a');
    a.href = finalUrl;
    a.download = `KidZoro_${slug || 'Final'}_${aspectRatio.replace(':', 'x')}.mp4`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    logStudioEvent('SUCCESS', 'FINAL_VIDEO_DOWNLOADED', {
      projectId: activeProject.id,
      fileSize: finalBlob.size,
      videoDurationSec: finalMeta?.duration,
      resolution: finalMeta?.resolution,
      status: 'ok',
    });
  };

  return (
    <div className="space-y-6">
      <WorkflowStepper />

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#F8FAFC]">
            Combine Video
          </h1>
          <p className="text-xs sm:text-sm text-[#9CA3AF] mt-1 tabular-nums">
            {uploadedScenes.length} of {orderedScenes.length} scenes uploaded
            {missingScenes.length > 0
              ? ` · Missing: ${missingScenes.map((m) => `S${String(m.sceneNumber).padStart(2, '0')}`).join(', ')}`
              : orderedScenes.length > 0
              ? ' · All scenes ready to combine'
              : ''}
          </p>
        </div>

        <button
          type="button"
          disabled={combining || !allUploaded || !allPromptsApproved || !systemStatus.ffmpegAvailable}
          onClick={() => void handleCombine()}
          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#EF4444] hover:bg-[#DC2626] text-white text-xs sm:text-sm font-semibold cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap"
        >
          {combining ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Film className="w-4 h-4" />}
          <span>{combining ? 'Combining Clips...' : finalUrl ? 'Re-Combine Videos' : 'Combine Videos'}</span>
        </button>
      </div>

      {uploadError && (
        <div role="alert" className="rounded-xl bg-rose-500/10 border border-rose-500/35 px-4 py-3 flex items-start gap-2.5 text-xs text-rose-100">
          <AlertTriangle className="w-4 h-4 text-rose-300 shrink-0 mt-0.5" />
          <span className="flex-1">{uploadError}</span>
          <button
            type="button"
            onClick={() => setUploadError(null)}
            className="text-rose-200 hover:text-white underline cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {!systemStatus.ffmpegAvailable && (
        <div className="rounded-xl bg-amber-500/10 border border-amber-500/35 px-4 py-3 flex items-start gap-2.5 text-xs text-amber-100">
          <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
          <span>Server FFmpeg is unavailable right now. Please restart the server to enable MP4 export.</span>
        </div>
      )}

      {exportError && (
        <div className="rounded-xl bg-rose-500/10 border border-rose-500/35 px-4 py-3.5 flex flex-wrap items-center justify-between gap-3 text-xs text-rose-100">
          <div className="flex items-start gap-2.5 flex-1">
            <AlertTriangle className="w-4 h-4 text-rose-300 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">Video Combine Failed — Uploaded Clips Are Safe</p>
              <p className="text-rose-200/90 mt-0.5">{exportError}</p>
            </div>
          </div>
          <button
            type="button"
            disabled={combining}
            onClick={() => void handleCombine()}
            className="px-3 py-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 font-medium cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {/* Progress & Final MP4 Preview Section */}
      {(combining || finalUrl) && (
        <section className="rounded-2xl bg-[#101322] border border-slate-800/80 p-5 sm:p-6 space-y-4">
          {combining && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between text-xs text-[#F8FAFC]">
                <span className="inline-flex items-center gap-2">
                  <RefreshCw className="w-3.5 h-3.5 text-[#3B82F6] animate-spin" />
                  {progressStage || 'Processing clips...'}
                </span>
                <span className="font-mono tabular-nums text-[#9CA3AF]">{progressPct}%</span>
              </div>
              <div className="h-2 rounded-full bg-[#080A12] overflow-hidden border border-slate-800">
                <div
                  className="h-full bg-gradient-to-r from-[#3B82F6] to-[#EF4444] transition-all duration-500"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            </div>
          )}

          {finalUrl && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <h2 className="font-display text-base font-semibold text-[#F8FAFC] flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                    <span>Preview Final Video</span>
                  </h2>
                  {needsRemerge && (
                    <p className="text-[11px] text-amber-300">
                      Clips or music changed since your last export. Click &ldquo;Re-Combine Videos&rdquo; to update the final MP4.
                    </p>
                  )}
                  {finalMeta && (
                    <p className="text-xs text-[#9CA3AF] tabular-nums">
                      {finalMeta.resolution} · {finalMeta.videoCodec.toUpperCase()} /{' '}
                      {finalMeta.audioCodec.toUpperCase()} · {formatDuration(finalMeta.duration)} ·{' '}
                      {formatBytes(finalMeta.size)}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={handleDownloadFinal}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs sm:text-sm font-semibold cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                  <span>Download Final MP4</span>
                </button>
              </div>
              <div className="aspect-video rounded-xl overflow-hidden bg-[#080A12] border border-slate-800">
                <video src={finalUrl} controls className="w-full h-full object-contain" />
              </div>
            </div>
          )}
        </section>
      )}

      {/* Output & Optional Background Music Bar */}
      {aspectRatio === '16:9' && activePipConfig.enabled && activePipConfig.layoutMode !== 'pip_corner' && (() => {
        const dims = getCompositionDimensions('16:9', quality);
        return (
          <div className="rounded-xl bg-[#101322] border border-slate-800/80 p-3 flex flex-col sm:flex-row sm:items-center gap-3">
            <div className="w-full sm:w-52 shrink-0 aspect-video rounded-lg overflow-hidden border border-slate-700/80 flex bg-[#080A12]">
              <div className="w-[30%] h-full bg-[#8B5CF6]/20 border-r border-[#8B5CF6]/50 flex flex-col items-center justify-center text-center px-1">
                <span className="text-[9px] font-semibold text-violet-200 leading-tight">HOST</span>
                <span className="text-[8px] text-violet-300/80 tabular-nums">30%</span>
              </div>
              <div className="w-[70%] h-full bg-[#3B82F6]/15 flex flex-col items-center justify-center text-center px-1">
                <span className="text-[9px] font-semibold text-blue-200 leading-tight">CINEMATIC VISUAL</span>
                <span className="text-[8px] text-blue-300/80 tabular-nums">70%</span>
              </div>
            </div>
            <div className="space-y-0.5 text-xs">
              <p className="font-semibold text-[#F8FAFC]">Fixed 30:70 Split-Screen Layout (16:9 Landscape)</p>
              <p className="text-[11px] text-[#9CA3AF] tabular-nums">
                LEFT Host: {dims.leftHostWidth}×{dims.height} (30%) · RIGHT Visual: {dims.rightVisualWidth}×{dims.height} (70%) · Combined via server-side FFmpeg hstack (SAR 1:1)
              </p>
            </div>
          </div>
        );
      })()}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2 rounded-xl bg-[#101322] border border-slate-800/80 p-4 grid grid-cols-1 sm:grid-cols-3 gap-3">
          <label className="block space-y-1">
            <span className="text-[11px] text-[#9CA3AF]">Output Aspect Ratio</span>
            <select
              value={aspectRatio}
              onChange={(e) => setAspectRatio(e.target.value as AspectRatio)}
              className="w-full px-3 py-2 rounded-lg bg-[#080A12] border border-slate-700/80 text-xs text-[#F8FAFC]"
            >
              <option value="16:9">16:9 Landscape ({getExportDimensions('16:9', quality).resolution})</option>
              <option value="9:16">9:16 Portrait ({getExportDimensions('9:16', quality).resolution})</option>
              <option value="1:1">1:1 Square ({getExportDimensions('1:1', quality).resolution})</option>
            </select>
          </label>
          <label className="block space-y-1">
            <span className="text-[11px] text-[#9CA3AF]">Quality</span>
            <select
              value={quality}
              onChange={(e) => setQuality(e.target.value as ExportQuality)}
              className="w-full px-3 py-2 rounded-lg bg-[#080A12] border border-slate-700/80 text-xs text-[#F8FAFC]"
            >
              <option value="high">High (1080p MP4)</option>
              <option value="standard">Standard (720p MP4)</option>
            </select>
          </label>
          <label className="block space-y-1">
            <span className="text-[11px] text-[#9CA3AF]">Frame Rate</span>
            <select
              value={frameRate}
              onChange={(e) => setFrameRate(Number(e.target.value) as 24 | 30 | 60)}
              className="w-full px-3 py-2 rounded-lg bg-[#080A12] border border-slate-700/80 text-xs text-[#F8FAFC]"
            >
              <option value={24}>24 fps</option>
              <option value={30}>30 fps</option>
              <option value={60}>60 fps</option>
            </select>
          </label>
        </div>

        {/* Optional Background Music */}
        <div className="rounded-xl bg-[#101322] border border-slate-800/80 p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#F8FAFC]">
              <Music className="w-3.5 h-3.5 text-[#3B82F6]" />
              Background Music (Optional)
            </span>
            {activeAudioConfig.musicRef && (
              <div className="flex items-center gap-2">
                <label className="text-[11px] text-[#3B82F6] hover:text-blue-300 cursor-pointer">
                  <span>{uploadingMusic ? '...' : 'Replace'}</span>
                  <input
                    type="file"
                    accept="audio/*,.mp3,.wav,.m4a,.aac,.ogg"
                    disabled={uploadingMusic}
                    onChange={(e) => {
                      void handleMusicUpload(e.target.files?.[0]);
                      e.target.value = '';
                    }}
                    className="sr-only"
                  />
                </label>
                <button
                  type="button"
                  onClick={() => {
                    void removeProjectAudio(activeProject.id, 'music');
                    if (finalUrl) setNeedsRemerge(true);
                  }}
                  className="text-[#9CA3AF] hover:text-rose-400 cursor-pointer"
                  aria-label="Remove background music"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>
          {musicError && (
            <p role="alert" className="text-[11px] text-rose-300">
              {musicError}
            </p>
          )}
          {activeAudioConfig.musicRef ? (
            <div className="space-y-2">
              <p className="text-[11px] text-[#9CA3AF] truncate">{activeAudioConfig.musicRef.fileName}</p>
              {musicUrl && <audio src={musicUrl} controls className="w-full h-8" />}
              <div className="flex items-center gap-2 text-[11px]">
                <span className="text-[#9CA3AF]">Vol</span>
                <input
                  type="range"
                  min={0}
                  max={0.8}
                  step={0.02}
                  value={activeAudioConfig.musicVolume}
                  onChange={(e) => {
                    updateProjectAudioConfig(activeProject.id, {
                      musicVolume: Number(e.target.value),
                    });
                    if (finalUrl) setNeedsRemerge(true);
                  }}
                  className="flex-1 accent-[#3B82F6]"
                />
                <span className="font-mono text-[#F8FAFC] w-9 text-right tabular-nums">
                  {Math.round(activeAudioConfig.musicVolume * 100)}%
                </span>
              </div>
              <p className="text-[10px] text-[#9CA3AF]">
                Original scene audio stays at 100% and music fades gently underneath.
              </p>
            </div>
          ) : (
            <label className="flex items-center justify-center gap-2 py-2.5 px-3 rounded-lg border border-dashed border-slate-700 hover:border-[#3B82F6] bg-[#080A12] text-xs text-[#9CA3AF] hover:text-[#F8FAFC] cursor-pointer">
              <UploadCloud className="w-3.5 h-3.5 text-[#3B82F6]" />
              <span>{uploadingMusic ? 'Saving...' : 'Upload Music (MP3, WAV, M4A, OGG)'}</span>
              <input
                type="file"
                accept="audio/*,.mp3,.wav,.m4a,.aac,.ogg"
                disabled={uploadingMusic}
                onChange={(e) => {
                  void handleMusicUpload(e.target.files?.[0]);
                  e.target.value = '';
                }}
                className="sr-only"
              />
            </label>
          )}
        </div>
      </div>

      {/* Missing-scene gate banner */}
      {orderedScenes.length > 0 && !allUploaded && (
        <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 px-4 py-2.5 flex items-center gap-2 text-xs text-amber-200">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>
            {missingScenes.length} scene{missingScenes.length === 1 ? '' : 's'} missing a video clip (
            {missingScenes.map((m) => `S${String(m.sceneNumber).padStart(2, '0')}`).join(', ')}).
            Upload all required scenes to unlock merging — missing clips are never silently skipped.
          </span>
        </div>
      )}

      {/* Scene Upload Slots */}
      {orderedScenes.length === 0 ? (
        <div className="rounded-2xl bg-[#101322] border border-slate-800 p-10 text-center space-y-3">
          <p className="text-sm text-[#F8FAFC]">No scenes generated yet.</p>
          <button
            type="button"
            onClick={() => navigate('/studio/script')}
            className="px-4 py-2 rounded-lg bg-[#3B82F6] hover:bg-blue-600 text-xs font-semibold text-white cursor-pointer"
          >
            Go to Script Studio
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {orderedScenes.map((scene, idx) => {
            const ref = scene.uploadedVideoReference;
            const thumb = ref?.videoId ? thumbnails[ref.videoId] : undefined;
            const isUploading = uploadingId === scene.id;
            const isDragOver = dragOverId === scene.id;

            return (
              <article
                key={scene.id}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragOverId(scene.id);
                }}
                onDragLeave={() => setDragOverId(null)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragOverId(null);
                  const dropped = e.dataTransfer.files?.[0];
                  void handleUploadClip(scene, dropped);
                }}
                className={`rounded-xl border p-4 space-y-3 transition-colors ${
                  isDragOver
                    ? 'bg-[#3B82F6]/10 border-[#3B82F6]'
                    : ref
                    ? 'bg-[#101322] border-emerald-500/35'
                    : 'bg-[#101322] border-slate-800/80'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-semibold text-[#3B82F6] tabular-nums">
                        Scene {String(scene.sceneNumber).padStart(2, '0')}
                      </span>
                      <span className="text-[11px] text-[#9CA3AF] tabular-nums">
                        {formatTimecode(scene.startTime)}–{formatTimecode(scene.endTime)}
                      </span>
                      {ref ? (
                        <span className="inline-flex items-center gap-1 text-[10px] font-medium text-emerald-300">
                          <CheckCircle2 className="w-3 h-3" />
                          Uploaded
                        </span>
                      ) : (
                        <span className="text-[10px] font-medium text-amber-300">Missing</span>
                      )}
                    </div>
                    <h3 className="text-xs sm:text-sm font-medium text-[#F8FAFC] truncate mt-0.5">
                      {scene.title}
                    </h3>
                  </div>

                  {/* Reorder buttons */}
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => void handleMove(idx, -1)}
                      className="p-1 rounded bg-[#15182A] hover:bg-slate-800 border border-slate-700 text-[#9CA3AF] hover:text-[#F8FAFC] disabled:opacity-30 cursor-pointer"
                      title="Move earlier"
                      aria-label={`Move Scene ${scene.sceneNumber} earlier`}
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === orderedScenes.length - 1}
                      onClick={() => void handleMove(idx, 1)}
                      className="p-1 rounded bg-[#15182A] hover:bg-slate-800 border border-slate-700 text-[#9CA3AF] hover:text-[#F8FAFC] disabled:opacity-30 cursor-pointer"
                      title="Move later"
                      aria-label={`Move Scene ${scene.sceneNumber} later`}
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {scene.narration && (
                  <p className="text-[11px] text-[#9CA3AF] leading-relaxed bg-[#080A12] border border-slate-800/70 rounded-lg px-2.5 py-2 line-clamp-3">
                    {scene.narration}
                  </p>
                )}

                {ref ? (
                  <div className="space-y-2.5">
                    <div className="aspect-video rounded-lg overflow-hidden bg-[#080A12] border border-slate-800">
                      {previewUrls[scene.id] ? (
                        <video
                          src={previewUrls[scene.id]}
                          controls
                          preload="metadata"
                          className="w-full h-full object-contain"
                        />
                      ) : thumb ? (
                        <img
                          src={thumb}
                          alt={`Scene ${scene.sceneNumber} clip`}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-[#9CA3AF]">
                          <Film className="w-7 h-7" />
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#9CA3AF] tabular-nums">
                      <span className="truncate max-w-[180px] text-[#F8FAFC]">{ref.fileName}</span>
                      <span>
                        {formatDuration(ref.duration)} · {ref.width}×{ref.height} ·{' '}
                        {formatBytes(ref.fileSize)}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-slate-800/80">
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void handleToggleMute(scene)}
                          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md border text-[11px] cursor-pointer ${
                            ref.muted
                              ? 'bg-rose-500/15 border-rose-500/40 text-rose-300'
                              : 'bg-[#15182A] border-slate-700 text-[#F8FAFC]'
                          }`}
                        >
                          {ref.muted ? (
                            <VolumeX className="w-3 h-3" />
                          ) : (
                            <Volume2 className="w-3 h-3" />
                          )}
                          <span>{ref.muted ? 'Muted' : 'Audio On'}</span>
                        </button>
                        <label className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#15182A] hover:bg-slate-800 border border-slate-700 text-[11px] text-[#F8FAFC] cursor-pointer">
                          <RefreshCw
                            className={`w-3 h-3 ${isUploading ? 'animate-spin' : ''}`}
                          />
                          <span>Replace</span>
                          <input
                            type="file"
                            accept="video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov"
                            disabled={isUploading}
                            onChange={(e) => {
                              void handleUploadClip(scene, e.target.files?.[0]);
                              e.target.value = '';
                            }}
                            className="sr-only"
                          />
                        </label>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleRemoveClip(scene)}
                        className="p-1.5 rounded-md text-[#9CA3AF] hover:text-rose-400 cursor-pointer"
                        title="Remove clip"
                        aria-label={`Remove clip for Scene ${scene.sceneNumber}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ) : (
                  <label className="flex flex-col items-center justify-center gap-1.5 py-8 px-4 rounded-lg border border-dashed border-slate-700 hover:border-[#3B82F6] bg-[#080A12] cursor-pointer text-center transition-colors">
                    <UploadCloud className="w-6 h-6 text-[#3B82F6]" />
                    <span className="text-xs font-medium text-[#F8FAFC]">
                      {isUploading ? 'Saving clip...' : 'Upload Scene Clip (Drag & Drop or Click)'}
                    </span>
                    <span className="text-[11px] text-[#9CA3AF]">MP4, WebM, or MOV</span>
                    <input
                      type="file"
                      accept="video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov"
                      disabled={isUploading}
                      onChange={(e) => {
                        void handleUploadClip(scene, e.target.files?.[0]);
                        e.target.value = '';
                      }}
                      className="sr-only"
                    />
                  </label>
                )}
              </article>
            );
          })}
        </div>
      )}

      {orderedScenes.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-4 pt-3 border-t border-slate-800/80">
          <p className="text-xs text-[#9CA3AF]">
            Uploaded clips are stored locally in IndexedDB and preserved across page refreshes.
            FFmpeg preserves original aspect ratio with padding (never stretches faces).
          </p>
          <button
            type="button"
            disabled={combining || !allUploaded || !allPromptsApproved || !systemStatus.ffmpegAvailable}
            onClick={() => void handleCombine()}
            className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-[#EF4444] hover:bg-[#DC2626] text-white text-sm font-semibold cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <Film className="w-4 h-4" />
            <span>{combining ? 'Combining Videos...' : finalUrl ? 'Re-Combine Videos' : 'Combine Videos'}</span>
          </button>
        </div>
      )}
    </div>
  );
}
