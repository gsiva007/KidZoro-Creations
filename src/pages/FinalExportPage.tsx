import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Film,
  Info,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { useStudio } from '../context/StudioContext.tsx';
import { renderExportMp4Server } from '../lib/api.ts';
import { getExportDimensions } from '../lib/ffmpeg.ts';
import { formatBytes, formatDuration, videoStorage } from '../lib/storage.ts';
import { WorkflowStepper } from '../components/WorkflowStepper.tsx';
import { NoProjectPrompt } from '../components/NoProjectPrompt.tsx';
import { ConfirmModal } from '../components/ConfirmModal.tsx';
import {
  getCompositionDimensions,
  PRESENTER_POSITION_LABELS,
  type AspectRatio,
  type ExportQuality,
  type Scene,
} from '../../shared/types.ts';

interface QcCheckItem {
  label: string;
  detail: string;
  status: 'pass' | 'warn' | 'info';
}

export function FinalExportPage() {
  const {
    activeProject,
    scenes,
    exportsHistory,
    activeAudioConfig,
    activePipConfig,
    systemStatus,
    updateProject,
    addExportRecord,
    markProjectCompleted,
    isProjectCompleted,
    pushToast,
  } = useStudio();

  const [aspectRatio, setAspectRatio] = useState<AspectRatio>('16:9');
  const [frameRate, setFrameRate] = useState<24 | 30 | 60>(30);
  const [quality, setQuality] = useState<ExportQuality>('high');
  const [merging, setMerging] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [confirmComplete, setConfirmComplete] = useState(false);
  const [finalUrl, setFinalUrl] = useState<string | null>(null);
  const [finalBlob, setFinalBlob] = useState<Blob | null>(null);
  const [finalMeta, setFinalMeta] = useState<{
    duration: number;
    resolution: string;
    size: number;
    videoCodec: string;
    audioCodec: string;
    verified: boolean;
  } | null>(null);

  useEffect(() => {
    if (activeProject) {
      setAspectRatio(activeProject.reviewSettings.aspectRatio);
      setFrameRate(activeProject.exportFrameRate);
      setQuality(activeProject.exportQuality || 'high');
    }
  }, [activeProject?.id]);

  useEffect(() => {
    return () => {
      if (finalUrl) URL.revokeObjectURL(finalUrl);
    };
  }, [finalUrl]);

  const orderedClips = useMemo(() => {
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
    byId.forEach((s) => list.push(s));
    return list.filter((s) => Boolean(s.uploadedVideoReference));
  }, [activeProject, scenes]);

  if (!activeProject) {
    return (
      <NoProjectPrompt
        title="No active project selected"
        description="Open a project with uploaded video clips to merge and download your final MP4."
      />
    );
  }

  const totalInputBytes = orderedClips.reduce(
    (sum, s) =>
      sum +
      (s.uploadedVideoReference?.fileSize || 0) +
      (s.presenterClipReference?.fileSize || 0),
    0
  );
  const presenterClipsCount = orderedClips.filter((s) => Boolean(s.presenterClipReference)).length;
  const untrimmedLongClips = orderedClips.filter(
    (s) =>
      s.uploadedVideoReference &&
      s.uploadedVideoReference.duration > 10.5 &&
      s.uploadedVideoReference.trimMode !== 'trim_10s'
  ).length;
  const dims = getExportDimensions(aspectRatio, quality);

  const qcChecks: QcCheckItem[] = [
    {
      label: 'Main Cinematic Visuals',
      detail: `${orderedClips.length} of ${scenes.length} scenes uploaded`,
      status: orderedClips.length > 0 && orderedClips.length === scenes.length ? 'pass' : 'warn',
    },
    {
      label: 'Presenter PiP Clips',
      detail: activePipConfig.enabled
        ? `${presenterClipsCount} of ${orderedClips.length} uploaded clips have a PiP host overlay (${PRESENTER_POSITION_LABELS[activePipConfig.position]} · ${activePipConfig.sizePercent}%)`
        : 'Presenter PiP overlay is currently disabled',
      status:
        !activePipConfig.enabled || presenterClipsCount === orderedClips.length
          ? 'pass'
          : 'warn',
    },
    {
      label: `${activeProject.reviewSettings.language} Narration Audio`,
      detail: activeAudioConfig.narrationRef
        ? `${activeAudioConfig.narrationRef.fileName} (${formatDuration(activeAudioConfig.narrationRef.duration)} · ${Math.round(activeAudioConfig.narrationVolume * 100)}%)`
        : 'No narration audio track attached — clip audio or silence will be used',
      status: activeAudioConfig.narrationRef ? 'pass' : 'warn',
    },
    {
      label: 'Background Music Balance',
      detail: activeAudioConfig.musicRef
        ? `${Math.round(activeAudioConfig.musicVolume * 100)}% volume${activeAudioConfig.musicVolume > 0.25 ? ' (consider lowering to 12–18% so voice stays crisp)' : ' (balanced under voice)'}`
        : 'No background music attached (optional)',
      status:
        activeAudioConfig.musicRef && activeAudioConfig.musicVolume > 0.25 ? 'warn' : 'pass',
    },
    {
      label: 'Scene Duration Alignment',
      detail:
        untrimmedLongClips > 0
          ? `${untrimmedLongClips} clip(s) longer than 10.5s are set to Original duration`
          : 'All uploaded clips are aligned or trimmed to 10s',
      status: untrimmedLongClips > 0 ? 'warn' : 'pass',
    },
    {
      label: 'Aspect Ratio & Output Resolution',
      detail: `${aspectRatio} · ${dims.resolution} @ ${frameRate}fps (H.264 / AAC)`,
      status: 'pass',
    },
    {
      label: 'Lip-Sync Status',
      detail:
        presenterClipsCount > 0
          ? 'Ensure uploaded presenter PiP clips were generated with synced audio/lip-sync externally; FFmpeg composites video layers without altering lip movement.'
          : 'TTS narration WAV provides Tamil audio only and does not automatically generate a lip-synced presenter video.',
      status: 'info',
    },
  ];

  const handleMerge = async () => {
    if (orderedClips.length === 0) {
      pushToast('Upload at least one main cinematic clip before exporting.', 'error');
      return;
    }

    setMerging(true);
    setExportError(null);
    setStatusMessage('Loading main clips, presenter PiP clips, and audio tracks from IndexedDB...');
    try {
      const clips = [];
      for (const s of orderedClips) {
        const ref = s.uploadedVideoReference!;
        const stored = await videoStorage.getMedia(ref.videoId);
        if (!stored) {
          throw new Error(
            `Main clip for Scene ${String(s.sceneNumber).padStart(2, '0')} is missing from local storage. Re-upload it and retry.`
          );
        }

        let presenterBlob: Blob | undefined;
        let presenterFileName: string | undefined;
        let presenterMuted = false;

        if (activePipConfig.enabled && s.presenterClipReference) {
          const presStored = await videoStorage.getMedia(s.presenterClipReference.videoId);
          if (presStored) {
            presenterBlob = presStored.blob;
            presenterFileName =
              s.presenterClipReference.fileName || `presenter_${s.sceneNumber}.mp4`;
            presenterMuted = Boolean(s.presenterClipReference.muted);
          }
        }

        clips.push({
          blob: stored.blob,
          fileName: ref.fileName || `scene_${s.sceneNumber}.mp4`,
          trim10s: ref.trimMode === 'trim_10s',
          muted: Boolean(ref.muted),
          presenterBlob,
          presenterFileName,
          presenterMuted,
        });
      }

      let narrationPayload: { blob: Blob; fileName: string; volume: number } | undefined;
      if (activeAudioConfig.narrationRef) {
        const rec = await videoStorage.getMedia(activeAudioConfig.narrationRef.audioId);
        if (rec) {
          narrationPayload = {
            blob: rec.blob,
            fileName: activeAudioConfig.narrationRef.fileName,
            volume: activeAudioConfig.narrationVolume,
          };
        }
      }

      let musicPayload: { blob: Blob; fileName: string; volume: number } | undefined;
      if (activeAudioConfig.musicRef) {
        const rec = await videoStorage.getMedia(activeAudioConfig.musicRef.audioId);
        if (rec) {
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

      setStatusMessage(
        `Compositing ${dims.resolution} @ ${frameRate}fps${presenterClipsCount > 0 && activePipConfig.enabled ? ' with FFmpeg Presenter PiP overlay' : ''} and verifying with ffprobe...`
      );

      const result = await renderExportMp4Server({
        clips,
        narration: narrationPayload,
        music: musicPayload,
        aspectRatio,
        quality,
        frameRate,
        fadeInSec: activeAudioConfig.fadeInSec,
        fadeOutSec: activeAudioConfig.fadeOutSec,
        muteClipAudio: activeAudioConfig.muteClipAudio,
        pip: activePipConfig,
      });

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
        sceneCount: orderedClips.length,
        storageProvider: 'indexeddb',
        fileReference: exportKey,
        status: 'completed',
      });

      if (finalUrl) URL.revokeObjectURL(finalUrl);
      const nextUrl = URL.createObjectURL(result.blob);
      setFinalUrl(nextUrl);
      setFinalBlob(result.blob);
      setFinalMeta({
        duration: result.duration,
        resolution: result.resolution,
        size: result.blob.size,
        videoCodec: result.videoCodec,
        audioCodec: result.audioCodec,
        verified: result.verified,
      });
      setStatusMessage(null);
      pushToast('Final MP4 rendered, verified with ffprobe, and ready to download!', 'success');
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Server MP4 export failed.';
      setExportError(message);
      setStatusMessage(null);
      await addExportRecord({
        projectId: activeProject.id,
        format: 'mp4',
        aspectRatio,
        resolution: dims.resolution,
        quality,
        duration: 0,
        frameRate,
        fileSize: 0,
        sceneCount: orderedClips.length,
        storageProvider: 'indexeddb',
        fileReference: '',
        status: 'failed',
      }).catch(() => undefined);
      pushToast('Export failed — project remains In Progress.', 'error');
    } finally {
      setMerging(false);
    }
  };

  const handleDownload = () => {
    if (!finalBlob || !finalUrl) return;
    const slug = activeProject.projectName.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 50);
    const a = document.createElement('a');
    a.href = finalUrl;
    a.download = `${slug || 'kidzoro'}-${aspectRatio.replace(':', 'x')}-${quality}.mp4`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  return (
    <div className="space-y-6">
      <WorkflowStepper />

      <div>
        <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#F8FAFC]">Final Export</h1>
        <p className="text-xs sm:text-sm text-[#9CA3AF] mt-1 tabular-nums">
          {orderedClips.length} main clips · {presenterClipsCount} PiP overlays (
          {formatBytes(totalInputBytes)}) ·
          {activeAudioConfig.narrationRef ? ' + Narration' : ''}
          {activeAudioConfig.musicRef ? ' + Background Music' : ''} · Native FFmpeg (H.264 / AAC)
        </p>
      </div>

      {!systemStatus.ffmpegAvailable && (
        <div className="rounded-xl bg-amber-500/10 border border-amber-500/35 px-4 py-3 flex items-start gap-2.5 text-xs text-amber-100">
          <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
          <span>Server FFmpeg binary is currently unavailable. Restart the server before exporting.</span>
        </div>
      )}

      {exportError && (
        <div className="rounded-xl bg-rose-500/10 border border-rose-500/35 px-4 py-3.5 flex flex-wrap items-start justify-between gap-3 text-xs text-rose-100">
          <div className="flex items-start gap-2.5 flex-1">
            <AlertTriangle className="w-4 h-4 text-rose-300 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">MP4 Export Failed — Project kept In Progress</p>
              <p className="mt-0.5 text-rose-200/90 leading-relaxed">{exportError}</p>
            </div>
          </div>
          <button
            type="button"
            disabled={merging}
            onClick={() => void handleMerge()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-rose-100 font-medium cursor-pointer shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Retry Export</span>
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-6">
          <div className="rounded-2xl bg-[#101322] border border-slate-800/80 p-6 space-y-5">
            <div className="aspect-video rounded-xl overflow-hidden bg-[#080A12] border border-slate-800 flex items-center justify-center">
              {finalUrl ? (
                <video src={finalUrl} controls className="w-full h-full object-contain" />
              ) : (
                <div className="text-center text-[#9CA3AF] space-y-2 p-6">
                  <Film className="w-9 h-9 mx-auto opacity-50" />
                  <p className="text-xs">Your verified MP4 preview will appear here after rendering.</p>
                </div>
              )}
            </div>

            {merging && statusMessage && (
              <div className="flex items-center gap-3 text-xs text-[#F8FAFC] bg-[#15182A] border border-[#8B5CF6]/35 rounded-xl px-4 py-3">
                <RefreshCw className="w-4 h-4 text-[#8B5CF6] animate-spin shrink-0" />
                <span>{statusMessage}</span>
              </div>
            )}

            {finalMeta && (
              <div className="flex flex-wrap items-center justify-between gap-4 pt-3 border-t border-slate-800/70">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 text-xs text-emerald-400 font-medium">
                    <CheckCircle2 className="w-4 h-4" />
                    <span>ffprobe Verified MP4</span>
                  </div>
                  <p className="text-xs text-[#9CA3AF] tabular-nums">
                    {finalMeta.resolution} · {finalMeta.videoCodec.toUpperCase()} /{' '}
                    {finalMeta.audioCodec.toUpperCase()} · {formatDuration(finalMeta.duration)} ·{' '}
                    {formatBytes(finalMeta.size)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleDownload}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-semibold cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                  <span>Download Final MP4</span>
                </button>
              </div>
            )}
          </div>

          {/* Pre-Export Quality Control Checklist */}
          <section className="rounded-2xl bg-[#101322] border border-slate-800/80 p-5 space-y-3">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-[#8B5CF6]" />
              <h2 className="font-display text-sm font-semibold text-[#F8FAFC]">
                Pre-Export Quality Control Checklist
              </h2>
            </div>
            <ul className="space-y-2">
              {qcChecks.map((item) => (
                <li
                  key={item.label}
                  className="flex items-start gap-2.5 p-2.5 rounded-lg bg-[#15182A]/80 border border-slate-800/70 text-xs"
                >
                  {item.status === 'pass' ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                  ) : item.status === 'warn' ? (
                    <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
                  ) : (
                    <Info className="w-4 h-4 text-[#3B82F6] shrink-0 mt-0.5" />
                  )}
                  <div className="min-w-0">
                    <p className="font-medium text-[#F8FAFC]">{item.label}</p>
                    <p className="text-[11px] text-[#9CA3AF] leading-relaxed mt-0.5">{item.detail}</p>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        </div>

        <aside className="rounded-2xl bg-[#15182A]/90 border border-slate-800/80 p-6 space-y-5 h-fit">
          <h2 className="font-display text-lg font-semibold text-[#F8FAFC]">Export Settings</h2>

          <div className="rounded-lg bg-[#101322] border border-[#8B5CF6]/30 px-3 py-2.5 text-xs space-y-1">
            <p className="text-[11px] text-[#9CA3AF]">FFmpeg Video Composition</p>
            <p className="font-medium text-[#F8FAFC] tabular-nums">
              {!activePipConfig.enabled
                ? 'Full-Frame (Host Disabled)'
                : aspectRatio === '16:9' && activePipConfig.layoutMode !== 'pip_corner'
                ? (() => {
                    const d = getCompositionDimensions('16:9', quality);
                    return `Fixed 30:70 Split-Screen (Host ${d.leftHostWidth}×${d.height} · Visual ${d.rightVisualWidth}×${d.height})`;
                  })()
                : `${PRESENTER_POSITION_LABELS[activePipConfig.position]} · ${activePipConfig.sizePercent}%${activePipConfig.borderEnabled ? ' · Bordered' : ''}`}
            </p>
          </div>

          <label className="block space-y-1.5">
            <span className="text-xs text-[#9CA3AF]">Aspect Ratio</span>
            <select
              value={aspectRatio}
              onChange={(e) => setAspectRatio(e.target.value as AspectRatio)}
              className="w-full px-3 py-2.5 rounded-lg bg-[#101322] border border-slate-700/80 text-sm text-[#F8FAFC]"
            >
              <option value="16:9">16:9 Landscape (YouTube · 30:70 Split-Screen)</option>
              <option value="9:16">9:16 Vertical (Shorts / Reels)</option>
              <option value="1:1">1:1 Square (Feed)</option>
            </select>
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs text-[#9CA3AF]">Output Quality</span>
            <select
              value={quality}
              onChange={(e) => setQuality(e.target.value as ExportQuality)}
              className="w-full px-3 py-2.5 rounded-lg bg-[#101322] border border-slate-700/80 text-sm text-[#F8FAFC]"
            >
              <option value="high">
                High (1080p · {getExportDimensions(aspectRatio, 'high').resolution})
              </option>
              <option value="standard">
                Standard (720p · {getExportDimensions(aspectRatio, 'standard').resolution})
              </option>
            </select>
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs text-[#9CA3AF]">Frame Rate</span>
            <select
              value={frameRate}
              onChange={(e) => setFrameRate(Number(e.target.value) as 24 | 30 | 60)}
              className="w-full px-3 py-2.5 rounded-lg bg-[#101322] border border-slate-700/80 text-sm text-[#F8FAFC]"
            >
              <option value={24}>24 fps (Cinematic)</option>
              <option value={30}>30 fps (Standard)</option>
              <option value={60}>60 fps (Smooth)</option>
            </select>
          </label>

          <button
            type="button"
            disabled={merging || orderedClips.length === 0 || !systemStatus.ffmpegAvailable}
            onClick={() => void handleMerge()}
            className="w-full inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-white text-sm font-semibold cursor-pointer disabled:opacity-50"
          >
            <Sparkles className="w-4 h-4" />
            <span>{merging ? 'Rendering & Verifying...' : 'Merge & Export MP4'}</span>
          </button>

          {activeProject.completedExportCount > 0 && (
            <div className="pt-4 border-t border-slate-800/70 space-y-2.5">
              {isProjectCompleted(activeProject.id) ? (
                <div className="flex items-center gap-2 text-xs text-emerald-400">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>Marked completed &amp; excluded from future recommendations.</span>
                </div>
              ) : (
                <>
                  <p className="text-[11px] text-[#9CA3AF] leading-relaxed">
                    Satisfied with your verified MP4? Confirm completion to move{' '}
                    <strong className="text-[#F8FAFC]">{activeProject.contentTitle}</strong> into
                    Completed Reviews and exclude it from future discovery.
                  </p>
                  <button
                    type="button"
                    onClick={() => setConfirmComplete(true)}
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/40 text-emerald-300 text-xs font-semibold cursor-pointer"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>Confirm &amp; Mark Completed</span>
                  </button>
                </>
              )}
            </div>
          )}

          {exportsHistory.length > 0 && (
            <div className="pt-4 border-t border-slate-800/70 space-y-2">
              <p className="text-xs font-medium text-[#9CA3AF]">Export History</p>
              <ul className="space-y-1.5 text-[11px] text-[#9CA3AF] tabular-nums">
                {exportsHistory.slice(0, 5).map((rec) => (
                  <li key={rec.id} className="flex justify-between gap-2">
                    <span className={rec.status === 'failed' ? 'text-rose-400' : ''}>
                      {rec.resolution} · {rec.quality} · {rec.status}
                    </span>
                    <span>{rec.status === 'failed' ? '—' : formatBytes(rec.fileSize)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </aside>
      </div>

      <ConfirmModal
        open={confirmComplete}
        title="Confirm Review Completed"
        description={`Mark "${activeProject.contentTitle}" as Completed? It will be added to Completed Reviews and excluded from all future Top 20 recommendations across categories until you explicitly restore it.`}
        confirmLabel="Mark Completed"
        onCancel={() => setConfirmComplete(false)}
        onConfirm={() => {
          setConfirmComplete(false);
          void markProjectCompleted(activeProject.id);
        }}
      />
    </div>
  );
}
