import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Film,
  Mic,
  Music,
  RefreshCw,
  Sparkles,
  Trash2,
  UploadCloud,
  UserCheck,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useStudio } from '../context/StudioContext.tsx';
import { generateTtsAudioApi, type TtsVoiceName } from '../lib/api.ts';
import {
  computeFileHash,
  extractVideoMetadata,
  formatBytes,
  formatDuration,
  isSupportedAudioFile,
  videoStorage,
} from '../lib/storage.ts';
import { isSupportedVideoFile } from '../lib/ffmpeg.ts';
import { WorkflowStepper } from '../components/WorkflowStepper.tsx';
import { NoProjectPrompt } from '../components/NoProjectPrompt.tsx';
import {
  COMPOSITION_LABELS,
  formatTimecode,
  PRESENTER_POSITION_LABELS,
  type Scene,
} from '../../shared/types.ts';

const TTS_VOICES: Array<{ id: TtsVoiceName; label: string }> = [
  { id: 'Charon', label: 'Charon · Mature Deep Male' },
  { id: 'Fenrir', label: 'Fenrir · Bold Energetic Male' },
  { id: 'Puck', label: 'Puck · Warm Conversational' },
  { id: 'Kore', label: 'Kore · Expressive Female' },
  { id: 'Zephyr', label: 'Zephyr · Clear Neutral' },
];

export function VideoUploadPage() {
  const navigate = useNavigate();
  const {
    activeProject,
    scenes,
    thumbnails,
    activeAudioConfig,
    activePipConfig,
    preferences,
    uploadProjectAudio,
    saveGeneratedNarrationBlob,
    removeProjectAudio,
    updateProjectAudioConfig,
    updateScene,
    refreshThumbnailsForProject,
    pushToast,
  } = useStudio();

  const [uploadingId, setUploadingId] = useState<string | null>(null);
  const [uploadingPresenterId, setUploadingPresenterId] = useState<string | null>(null);
  const [uploadingAudio, setUploadingAudio] = useState<'narration' | 'music' | null>(null);
  const [generatingTts, setGeneratingTts] = useState(false);
  const [ttsVoice, setTtsVoice] = useState<TtsVoiceName>('Charon');
  const [ttsError, setTtsError] = useState<string | null>(null);
  const [ttsInfo, setTtsInfo] = useState<string | null>(null);
  const [previewUrls, setPreviewUrls] = useState<Record<string, string>>({});
  const [presenterPreviewUrls, setPresenterPreviewUrls] = useState<Record<string, string>>({});
  const [narrationUrl, setNarrationUrl] = useState<string | null>(null);
  const [musicUrl, setMusicUrl] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      Object.values(previewUrls).forEach((url) => URL.revokeObjectURL(url));
    };
  }, [previewUrls]);

  useEffect(() => {
    return () => {
      Object.values(presenterPreviewUrls).forEach((url) => URL.revokeObjectURL(url));
    };
  }, [presenterPreviewUrls]);

  useEffect(() => {
    let revoke: string | null = null;
    let cancelled = false;
    const load = async () => {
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
    void load();
    return () => {
      cancelled = true;
      if (revoke) URL.revokeObjectURL(revoke);
    };
  }, [activeAudioConfig.narrationRef?.audioId]);

  useEffect(() => {
    let revoke: string | null = null;
    let cancelled = false;
    const load = async () => {
      const id = activeAudioConfig.musicRef?.audioId;
      if (!id) {
        setMusicUrl(null);
        return;
      }
      const rec = await videoStorage.getMedia(id).catch(() => null);
      if (cancelled || !rec) {
        setMusicUrl(null);
        return;
      }
      revoke = URL.createObjectURL(rec.blob);
      setMusicUrl(revoke);
    };
    void load();
    return () => {
      cancelled = true;
      if (revoke) URL.revokeObjectURL(revoke);
    };
  }, [activeAudioConfig.musicRef?.audioId]);

  if (!activeProject) {
    return (
      <NoProjectPrompt
        title="No active project selected"
        description="Open a project to upload your cinematic clips, presenter PiP clips, and Tamil narration audio."
      />
    );
  }

  const handleAudioUpload = async (track: 'narration' | 'music', file: File | undefined) => {
    if (!file) return;
    if (!isSupportedAudioFile(file)) {
      pushToast('Please upload an MP3, WAV, M4A, AAC, or OGG audio file.', 'error');
      return;
    }
    setUploadingAudio(track);
    try {
      await uploadProjectAudio(activeProject.id, track, file);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Unable to save audio file.', 'error');
    } finally {
      setUploadingAudio(null);
    }
  };

  const handleGenerateTts = async () => {
    const scriptText = (
      activeProject.approvedScript ||
      activeProject.editedScript ||
      activeProject.generatedScript ||
      ''
    ).trim();
    if (!scriptText) {
      pushToast('Generate or write a review script first before synthesizing voice.', 'error');
      return;
    }
    setGeneratingTts(true);
    setTtsError(null);
    setTtsInfo(null);
    try {
      const res = await generateTtsAudioApi({
        text: scriptText,
        language: activeProject.reviewSettings.language,
        voice: ttsVoice,
        style: preferences.defaultVoiceStyle || 'Mature, medium-deep native Tamil male voice',
      });
      const slug = activeProject.contentTitle
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .slice(0, 32);
      const fileName = `${slug || 'kidzoro'}-${res.languageCode}-${res.voice.toLowerCase()}.wav`;
      await saveGeneratedNarrationBlob(activeProject.id, res.blob, fileName);
      setTtsInfo(`Generated via ${res.model} (${res.voice} · ${res.languageCode}) — saved as ${fileName}`);
      pushToast(`${activeProject.reviewSettings.language} voice-over generated and saved!`, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Voice generation failed.';
      setTtsError(msg);
      pushToast(msg, 'error');
    } finally {
      setGeneratingTts(false);
    }
  };

  const handleFileChange = async (scene: Scene, file: File | undefined) => {
    if (!file) return;
    if (!isSupportedVideoFile(file)) {
      pushToast('Please upload an MP4, WebM, or MOV video file.', 'error');
      return;
    }

    setUploadingId(scene.id);
    try {
      const [meta, fileHash] = await Promise.all([
        extractVideoMetadata(file),
        computeFileHash(file),
      ]);

      const key = `${activeProject.id}_${scene.id}`;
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
          trimMode: meta.duration > 10.5 ? 'trim_10s' : 'original',
          muted: false,
          track: 'cinematic',
        },
        status: 'Uploaded',
      });

      await refreshThumbnailsForProject(activeProject.id);
      const nextUrl = URL.createObjectURL(file);
      setPreviewUrls((prev) => {
        if (prev[scene.id]) URL.revokeObjectURL(prev[scene.id]);
        return { ...prev, [scene.id]: nextUrl };
      });
      pushToast(`Uploaded main visual for Scene ${String(scene.sceneNumber).padStart(2, '0')}.`, 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Unable to save video clip.', 'error');
    } finally {
      setUploadingId(null);
    }
  };

  const handlePresenterFileChange = async (scene: Scene, file: File | undefined) => {
    if (!file) return;
    if (!isSupportedVideoFile(file)) {
      pushToast('Please upload an MP4, WebM, or MOV video file for Presenter PiP.', 'error');
      return;
    }

    setUploadingPresenterId(scene.id);
    try {
      const [meta, fileHash] = await Promise.all([
        extractVideoMetadata(file),
        computeFileHash(file),
      ]);

      const key = `${activeProject.id}_${scene.id}_presenter`;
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
        presenterClipReference: {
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
          trimMode: meta.duration > 10.5 ? 'trim_10s' : 'original',
          muted: false,
          track: 'presenter',
        },
      });

      await refreshThumbnailsForProject(activeProject.id);
      const nextUrl = URL.createObjectURL(file);
      setPresenterPreviewUrls((prev) => {
        if (prev[scene.id]) URL.revokeObjectURL(prev[scene.id]);
        return { ...prev, [scene.id]: nextUrl };
      });
      pushToast(`Uploaded Presenter PiP for Scene ${String(scene.sceneNumber).padStart(2, '0')}.`, 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Unable to save presenter clip.', 'error');
    } finally {
      setUploadingPresenterId(null);
    }
  };

  const handleToggleReady = async (scene: Scene) => {
    if (!scene.uploadedVideoReference) return;
    await updateScene({
      ...scene,
      status: scene.status === 'Ready' ? 'Uploaded' : 'Ready',
    });
  };

  const handleToggleTrim = async (scene: Scene) => {
    if (!scene.uploadedVideoReference) return;
    const nextTrim =
      scene.uploadedVideoReference.trimMode === 'trim_10s' ? 'original' : 'trim_10s';
    await updateScene({
      ...scene,
      uploadedVideoReference: {
        ...scene.uploadedVideoReference,
        trimMode: nextTrim,
      },
    });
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
  };

  const handleTogglePresenterMute = async (scene: Scene) => {
    if (!scene.presenterClipReference) return;
    await updateScene({
      ...scene,
      presenterClipReference: {
        ...scene.presenterClipReference,
        muted: !scene.presenterClipReference.muted,
      },
    });
  };

  const handleRemoveClip = async (scene: Scene) => {
    if (scene.uploadedVideoReference?.videoId) {
      await videoStorage.deleteMedia(scene.uploadedVideoReference.videoId).catch(() => undefined);
    }
    if (previewUrls[scene.id]) {
      URL.revokeObjectURL(previewUrls[scene.id]);
      setPreviewUrls((prev) => {
        const next = { ...prev };
        delete next[scene.id];
        return next;
      });
    }
    await updateScene({
      ...scene,
      uploadedVideoReference: null,
      status: 'Waiting for upload',
    });
    pushToast(`Removed main clip from Scene ${String(scene.sceneNumber).padStart(2, '0')}.`, 'info');
  };

  const handleRemovePresenterClip = async (scene: Scene) => {
    if (scene.presenterClipReference?.videoId) {
      await videoStorage.deleteMedia(scene.presenterClipReference.videoId).catch(() => undefined);
    }
    if (presenterPreviewUrls[scene.id]) {
      URL.revokeObjectURL(presenterPreviewUrls[scene.id]);
      setPresenterPreviewUrls((prev) => {
        const next = { ...prev };
        delete next[scene.id];
        return next;
      });
    }
    await updateScene({
      ...scene,
      presenterClipReference: null,
    });
    pushToast(`Removed presenter PiP clip from Scene ${String(scene.sceneNumber).padStart(2, '0')}.`, 'info');
  };

  const uploadedCount = scenes.filter((s) => Boolean(s.uploadedVideoReference)).length;
  const presenterCount = scenes.filter((s) => Boolean(s.presenterClipReference)).length;
  const scriptAvailable = Boolean(
    (activeProject.approvedScript || activeProject.editedScript || activeProject.generatedScript || '').trim()
  );

  return (
    <div className="space-y-6">
      <WorkflowStepper />

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#F8FAFC]">
            Video &amp; Audio Uploads
          </h1>
          <p className="text-xs sm:text-sm text-[#9CA3AF] mt-1 tabular-nums">
            {uploadedCount}/{scenes.length} main visuals · {presenterCount}/{scenes.length} presenter
            PiP clips ({PRESENTER_POSITION_LABELS[activePipConfig.position]} · {activePipConfig.sizePercent}%)
          </p>
        </div>

        <button
          type="button"
          onClick={() => navigate('/studio/timeline')}
          className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg bg-[#8B5CF6] hover:bg-[#7C3AED] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
        >
          <span>Open Timeline</span>
          <ArrowRight className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Audio Tracks Panel: Narration (with real Gemini TTS) & Background Music */}
      <section className="rounded-2xl bg-[#15182A]/90 border border-slate-800/80 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-semibold text-[#F8FAFC]">
              Audio Tracks &amp; Native Tamil Voice Generation
            </h2>
            <p className="text-xs text-[#9CA3AF] mt-0.5">
              Generate real {activeProject.reviewSettings.language} narration WAV or upload your own
              recording. Background music defaults low ({Math.round(activeAudioConfig.musicVolume * 100)}%) so voice stays crisp.
            </p>
          </div>
          <label className="inline-flex items-center gap-2 text-xs text-[#F8FAFC] cursor-pointer">
            <input
              type="checkbox"
              checked={activeAudioConfig.muteClipAudio}
              onChange={(e) =>
                updateProjectAudioConfig(activeProject.id, { muteClipAudio: e.target.checked })
              }
              className="rounded border-slate-600 bg-[#101322] text-[#8B5CF6]"
            />
            <span>Mute all video clip audio</span>
          </label>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Narration Upload + Gemini TTS */}
          <div className="rounded-xl bg-[#101322] border border-slate-800/80 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#F8FAFC]">
                <Mic className="w-4 h-4 text-[#8B5CF6]" />
                Narration Voice-Over ({activeProject.reviewSettings.language})
              </span>
              {activeAudioConfig.narrationRef && (
                <button
                  type="button"
                  onClick={() => void removeProjectAudio(activeProject.id, 'narration')}
                  className="text-[#9CA3AF] hover:text-rose-400 p-1 cursor-pointer"
                  aria-label="Remove narration audio"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {/* Gemini TTS Generator Box */}
            <div className="rounded-lg bg-[#15182A] border border-[#8B5CF6]/30 p-3 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-violet-200">
                  <Sparkles className="w-3.5 h-3.5 text-[#8B5CF6]" />
                  Generate {activeProject.reviewSettings.language} Voice (Gemini TTS)
                </span>
                <select
                  value={ttsVoice}
                  onChange={(e) => setTtsVoice(e.target.value as TtsVoiceName)}
                  disabled={generatingTts}
                  className="px-2 py-1 rounded bg-[#101322] border border-slate-700 text-[11px] text-[#F8FAFC]"
                >
                  {TTS_VOICES.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.label}
                    </option>
                  ))}
                </select>
              </div>
              <button
                type="button"
                disabled={generatingTts || !scriptAvailable}
                onClick={() => void handleGenerateTts()}
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-[#8B5CF6] hover:bg-[#7C3AED] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                {generatingTts ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    <span>Synthesizing {activeProject.reviewSettings.language} WAV...</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Generate Full {activeProject.reviewSettings.language} Voice-Over</span>
                  </>
                )}
              </button>
              {ttsInfo && <p className="text-[11px] text-emerald-300 leading-snug">{ttsInfo}</p>}
              {ttsError && (
                <p className="text-[11px] text-rose-300 leading-snug flex items-start gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>{ttsError}</span>
                </p>
              )}
              <p className="text-[10px] text-[#9CA3AF] leading-relaxed">
                Honest note: Gemini TTS creates the real narration WAV audio track. It does not
                automatically animate lip-sync on a silent video — for realistic lip-sync, generate
                your presenter PiP clip with an audio-synced tool before uploading below.
              </p>
            </div>

            {activeAudioConfig.narrationRef ? (
              <div className="space-y-2.5 pt-1">
                <div className="text-[11px] text-[#9CA3AF] flex items-center justify-between tabular-nums">
                  <span className="truncate max-w-[180px] text-[#F8FAFC]">
                    {activeAudioConfig.narrationRef.fileName}
                  </span>
                  <span>
                    {formatDuration(activeAudioConfig.narrationRef.duration)} ·{' '}
                    {formatBytes(activeAudioConfig.narrationRef.fileSize)}
                  </span>
                </div>
                {narrationUrl && <audio src={narrationUrl} controls className="w-full h-9" />}
                <div className="flex items-center justify-between gap-3">
                  <span className="text-[11px] text-[#9CA3AF]">Volume</span>
                  <input
                    type="range"
                    min={0}
                    max={1.5}
                    step={0.05}
                    value={activeAudioConfig.narrationVolume}
                    onChange={(e) =>
                      updateProjectAudioConfig(activeProject.id, {
                        narrationVolume: Number(e.target.value),
                      })
                    }
                    className="flex-1 accent-[#8B5CF6]"
                  />
                  <span className="text-[11px] font-mono text-[#F8FAFC] w-10 text-right tabular-nums">
                    {Math.round(activeAudioConfig.narrationVolume * 100)}%
                  </span>
                </div>
                <label className="inline-flex text-[11px] text-[#8B5CF6] hover:text-violet-300 cursor-pointer underline">
                  Replace file
                  <input
                    type="file"
                    accept="audio/*,.mp3,.wav,.m4a,.aac,.ogg"
                    disabled={uploadingAudio !== null}
                    onChange={(e) => {
                      void handleAudioUpload('narration', e.target.files?.[0]);
                      e.target.value = '';
                    }}
                    className="sr-only"
                  />
                </label>
              </div>
            ) : (
              <label className="flex flex-col items-center justify-center gap-1.5 py-4 px-3 rounded-lg border border-dashed border-slate-700 hover:border-[#8B5CF6] cursor-pointer text-center">
                <UploadCloud className="w-4 h-4 text-[#8B5CF6]" />
                <span className="text-xs text-[#F8FAFC]">
                  {uploadingAudio === 'narration'
                    ? 'Saving audio...'
                    : 'Or upload your own Narration (MP3, WAV, M4A)'}
                </span>
                <input
                  type="file"
                  accept="audio/*,.mp3,.wav,.m4a,.aac,.ogg"
                  disabled={uploadingAudio !== null}
                  onChange={(e) => {
                    void handleAudioUpload('narration', e.target.files?.[0]);
                    e.target.value = '';
                  }}
                  className="sr-only"
                />
              </label>
            )}
          </div>

          {/* Background Music Upload */}
          <div className="rounded-xl bg-[#101322] border border-slate-800/80 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#F8FAFC]">
                <Music className="w-4 h-4 text-[#3B82F6]" />
                Background Music (Auto-Loops)
              </span>
              {activeAudioConfig.musicRef && (
                <button
                  type="button"
                  onClick={() => void removeProjectAudio(activeProject.id, 'music')}
                  className="text-[#9CA3AF] hover:text-rose-400 p-1 cursor-pointer"
                  aria-label="Remove background music"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {activeAudioConfig.musicRef ? (
              <div className="space-y-2.5">
                <div className="text-[11px] text-[#9CA3AF] flex items-center justify-between tabular-nums">
                  <span className="truncate max-w-[180px] text-[#F8FAFC]">
                    {activeAudioConfig.musicRef.fileName}
                  </span>
                  <span>
                    {formatDuration(activeAudioConfig.musicRef.duration)} ·{' '}
                    {formatBytes(activeAudioConfig.musicRef.fileSize)}
                  </span>
                </div>
                {musicUrl && <audio src={musicUrl} controls className="w-full h-9" />}
                <div className="flex items-center justify-between gap-3">
                  <span className="text-[11px] text-[#9CA3AF]">Volume</span>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.02}
                    value={activeAudioConfig.musicVolume}
                    onChange={(e) =>
                      updateProjectAudioConfig(activeProject.id, {
                        musicVolume: Number(e.target.value),
                      })
                    }
                    className="flex-1 accent-[#3B82F6]"
                  />
                  <span className="text-[11px] font-mono text-[#F8FAFC] w-10 text-right tabular-nums">
                    {Math.round(activeAudioConfig.musicVolume * 100)}%
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-3 text-[11px]">
                  <label className="flex items-center justify-between gap-2 text-[#9CA3AF]">
                    <span>Fade In (s)</span>
                    <input
                      type="number"
                      min={0}
                      max={8}
                      step={0.5}
                      value={activeAudioConfig.fadeInSec}
                      onChange={(e) =>
                        updateProjectAudioConfig(activeProject.id, {
                          fadeInSec: Math.max(0, Math.min(8, Number(e.target.value) || 0)),
                        })
                      }
                      className="w-16 px-2 py-1 rounded bg-[#15182A] border border-slate-700 text-[#F8FAFC] tabular-nums"
                    />
                  </label>
                  <label className="flex items-center justify-between gap-2 text-[#9CA3AF]">
                    <span>Fade Out (s)</span>
                    <input
                      type="number"
                      min={0}
                      max={8}
                      step={0.5}
                      value={activeAudioConfig.fadeOutSec}
                      onChange={(e) =>
                        updateProjectAudioConfig(activeProject.id, {
                          fadeOutSec: Math.max(0, Math.min(8, Number(e.target.value) || 0)),
                        })
                      }
                      className="w-16 px-2 py-1 rounded bg-[#15182A] border border-slate-700 text-[#F8FAFC] tabular-nums"
                    />
                  </label>
                </div>
                <label className="inline-flex text-[11px] text-[#3B82F6] hover:text-blue-300 cursor-pointer underline">
                  Replace file
                  <input
                    type="file"
                    accept="audio/*,.mp3,.wav,.m4a,.aac,.ogg"
                    disabled={uploadingAudio !== null}
                    onChange={(e) => {
                      void handleAudioUpload('music', e.target.files?.[0]);
                      e.target.value = '';
                    }}
                    className="sr-only"
                  />
                </label>
              </div>
            ) : (
              <label className="flex flex-col items-center justify-center gap-1.5 py-10 px-3 rounded-lg border border-dashed border-slate-700 hover:border-[#3B82F6] cursor-pointer text-center">
                <UploadCloud className="w-5 h-5 text-[#3B82F6]" />
                <span className="text-xs text-[#F8FAFC]">
                  {uploadingAudio === 'music'
                    ? 'Saving audio...'
                    : 'Upload Background Music (MP3, WAV, M4A)'}
                </span>
                <span className="text-[11px] text-[#9CA3AF]">
                  Recommended volume: 12–18% under Tamil narration
                </span>
                <input
                  type="file"
                  accept="audio/*,.mp3,.wav,.m4a,.aac,.ogg"
                  disabled={uploadingAudio !== null}
                  onChange={(e) => {
                    void handleAudioUpload('music', e.target.files?.[0]);
                    e.target.value = '';
                  }}
                  className="sr-only"
                />
              </label>
            )}
          </div>
        </div>
      </section>

      {/* Dual-Layer Scene Video Clips */}
      {scenes.length === 0 ? (
        <div className="rounded-xl bg-[#15182A] border border-slate-800 p-10 text-center space-y-3">
          <p className="text-sm text-[#F8FAFC]">No scenes found yet.</p>
          <button
            type="button"
            onClick={() => navigate('/studio/script')}
            className="px-4 py-2 rounded-lg bg-[#8B5CF6] text-xs font-medium text-white cursor-pointer"
          >
            Go to Script Studio
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4">
          {scenes.map((scene) => {
            const ref = scene.uploadedVideoReference;
            const presRef = scene.presenterClipReference;
            const thumb = ref?.videoId ? thumbnails[ref.videoId] : undefined;
            const presThumb = presRef?.videoId ? thumbnails[presRef.videoId] : undefined;
            const isUploading = uploadingId === scene.id;
            const isUploadingPres = uploadingPresenterId === scene.id;

            return (
              <article
                key={scene.id}
                className="rounded-xl bg-[#15182A]/90 border border-slate-800/80 p-4 space-y-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="font-mono text-xs text-[#8B5CF6] tabular-nums">
                      SCENE {String(scene.sceneNumber).padStart(2, '0')} ·{' '}
                      {formatTimecode(scene.startTime)}–{formatTimecode(scene.endTime)}
                      {scene.compositionMode ? ` · ${COMPOSITION_LABELS[scene.compositionMode]}` : ''}
                    </p>
                    <h2 className="text-sm font-semibold text-[#F8FAFC] mt-0.5">{scene.title}</h2>
                    <p className="text-[11px] text-[#9CA3AF] line-clamp-1 mt-0.5">{scene.narration}</p>
                  </div>
                  <div className="flex items-center gap-2 text-[11px] font-medium whitespace-nowrap">
                    <span className={ref ? 'text-blue-300' : 'text-[#9CA3AF]'}>
                      Main: {ref ? 'Uploaded' : 'Pending'}
                    </span>
                    <span className="text-slate-700">·</span>
                    <span className={presRef ? 'text-violet-300' : 'text-[#9CA3AF]'}>
                      PiP: {presRef ? 'Uploaded' : 'Optional'}
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {/* Layer A: Main Cinematic Clip (80-85%) */}
                  <div className="rounded-xl bg-[#101322] border border-[#3B82F6]/30 p-3.5 space-y-2.5">
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="inline-flex items-center gap-1.5 font-semibold text-blue-200">
                        <Film className="w-3.5 h-3.5 text-[#3B82F6]" />
                        Layer A · Main Cinematic Visual (80–85%)
                      </span>
                      {ref && (
                        <button
                          type="button"
                          onClick={() => void handleRemoveClip(scene)}
                          className="text-[#9CA3AF] hover:text-rose-400 cursor-pointer"
                          title="Remove main clip"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>

                    {ref ? (
                      <div className="space-y-2">
                        <div className="relative aspect-video rounded-lg overflow-hidden bg-[#080A12] border border-slate-800">
                          {previewUrls[scene.id] ? (
                            <video src={previewUrls[scene.id]} controls className="w-full h-full object-contain" />
                          ) : thumb ? (
                            <img src={thumb} alt={`Scene ${scene.sceneNumber} main`} className="w-full h-full object-cover" />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center text-[#9CA3AF]">
                              <Film className="w-7 h-7" />
                            </div>
                          )}
                        </div>
                        <div className="flex items-center justify-between text-[10px] text-[#9CA3AF] tabular-nums">
                          <span className="truncate max-w-[160px]">{ref.fileName}</span>
                          <span>
                            {formatDuration(ref.duration)} · {ref.width}×{ref.height}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <button
                            type="button"
                            onClick={() => void handleToggleReady(scene)}
                            className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[10px] font-medium border cursor-pointer ${
                              scene.status === 'Ready'
                                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                                : 'bg-[#15182A] border-slate-700 text-[#F8FAFC]'
                            }`}
                          >
                            <CheckCircle2 className="w-3 h-3" />
                            <span>{scene.status === 'Ready' ? 'Ready' : 'Mark Ready'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleToggleTrim(scene)}
                            className="px-2 py-1 rounded bg-[#15182A] border border-slate-700 text-[10px] text-[#9CA3AF] hover:text-[#F8FAFC] cursor-pointer"
                          >
                            {ref.trimMode === 'trim_10s' ? 'Trim 10s' : 'Original'}
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleToggleMute(scene)}
                            className={`p-1 rounded border cursor-pointer ${
                              ref.muted
                                ? 'bg-rose-500/15 border-rose-500/40 text-rose-300'
                                : 'bg-[#15182A] border-slate-700 text-[#9CA3AF]'
                            }`}
                            title={ref.muted ? 'Unmute main clip' : 'Mute main clip'}
                          >
                            {ref.muted ? <VolumeX className="w-3 h-3" /> : <Volume2 className="w-3 h-3" />}
                          </button>
                        </div>
                      </div>
                    ) : (
                      <label className="flex flex-col items-center justify-center gap-1.5 py-7 px-3 rounded-lg border border-dashed border-slate-700 hover:border-[#3B82F6] bg-[#0B0D18] cursor-pointer text-center">
                        <UploadCloud className="w-5 h-5 text-[#3B82F6]" />
                        <span className="text-xs text-[#F8FAFC]">
                          {isUploading ? 'Processing...' : 'Upload Main Clip (MP4, WebM, MOV)'}
                        </span>
                        <input
                          type="file"
                          accept="video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov"
                          disabled={isUploading}
                          onChange={(e) => {
                            void handleFileChange(scene, e.target.files?.[0]);
                            e.target.value = '';
                          }}
                          className="sr-only"
                        />
                      </label>
                    )}
                  </div>

                  {/* Layer B: Presenter PiP Clip (15-20% corner) */}
                  <div className="rounded-xl bg-[#101322] border border-[#8B5CF6]/30 p-3.5 space-y-2.5">
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="inline-flex items-center gap-1.5 font-semibold text-violet-200">
                        <UserCheck className="w-3.5 h-3.5 text-[#8B5CF6]" />
                        Layer B · Presenter PiP ({PRESENTER_POSITION_LABELS[activePipConfig.position]})
                      </span>
                      {presRef && (
                        <button
                          type="button"
                          onClick={() => void handleRemovePresenterClip(scene)}
                          className="text-[#9CA3AF] hover:text-rose-400 cursor-pointer"
                          title="Remove presenter PiP clip"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>

                    {presRef ? (
                      <div className="space-y-2">
                        <div className="relative aspect-video rounded-lg overflow-hidden bg-[#080A12] border border-slate-800">
                          {presenterPreviewUrls[scene.id] ? (
                            <video src={presenterPreviewUrls[scene.id]} controls className="w-full h-full object-contain" />
                          ) : presThumb ? (
                            <img src={presThumb} alt={`Scene ${scene.sceneNumber} presenter`} className="w-full h-full object-cover" />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center text-[#9CA3AF]">
                              <UserCheck className="w-7 h-7" />
                            </div>
                          )}
                        </div>
                        <div className="flex items-center justify-between text-[10px] text-[#9CA3AF] tabular-nums">
                          <span className="truncate max-w-[160px]">{presRef.fileName}</span>
                          <span>
                            {formatDuration(presRef.duration)} · {presRef.width}×{presRef.height}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void handleTogglePresenterMute(scene)}
                            className={`inline-flex items-center gap-1 px-2 py-1 rounded border text-[10px] cursor-pointer ${
                              presRef.muted
                                ? 'bg-rose-500/15 border-rose-500/40 text-rose-300'
                                : 'bg-[#15182A] border-slate-700 text-[#F8FAFC]'
                            }`}
                          >
                            {presRef.muted ? <VolumeX className="w-3 h-3" /> : <Volume2 className="w-3 h-3" />}
                            <span>{presRef.muted ? 'PiP Muted' : 'PiP Audio On'}</span>
                          </button>
                          <label className="text-[10px] text-[#8B5CF6] hover:text-violet-300 underline cursor-pointer ml-1">
                            Replace
                            <input
                              type="file"
                              accept="video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov"
                              disabled={isUploadingPres}
                              onChange={(e) => {
                                void handlePresenterFileChange(scene, e.target.files?.[0]);
                                e.target.value = '';
                              }}
                              className="sr-only"
                            />
                          </label>
                        </div>
                      </div>
                    ) : (
                      <label className="flex flex-col items-center justify-center gap-1.5 py-7 px-3 rounded-lg border border-dashed border-slate-700 hover:border-[#8B5CF6] bg-[#0B0D18] cursor-pointer text-center">
                        <UploadCloud className="w-5 h-5 text-[#8B5CF6]" />
                        <span className="text-xs text-[#F8FAFC]">
                          {isUploadingPres ? 'Processing...' : 'Upload Presenter PiP (MP4, WebM, MOV)'}
                        </span>
                        <span className="text-[10px] text-[#9CA3AF]">
                          Composited automatically in FFmpeg corner overlay
                        </span>
                        <input
                          type="file"
                          accept="video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov"
                          disabled={isUploadingPres}
                          onChange={(e) => {
                            void handlePresenterFileChange(scene, e.target.files?.[0]);
                            e.target.value = '';
                          }}
                          className="sr-only"
                        />
                      </label>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
