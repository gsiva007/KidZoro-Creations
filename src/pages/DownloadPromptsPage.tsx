import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  FileArchive,
  FileText,
  Image as ImageIcon,
  Lock,
  UserCheck,
} from 'lucide-react';
import { useStudio, type PresenterPhotoSummary } from '../context/StudioContext.tsx';
import { videoStorage } from '../lib/storage.ts';
import {
  buildAllPromptsText,
  buildHostScenePromptFilename,
  buildHostScenePromptText,
  buildMainScenePromptFilename,
  buildMainScenePromptText,
  copyTextToClipboard,
  downloadAllScenePromptsZip,
  downloadApprovedScriptTxt,
  downloadHostScenePromptTxt,
  downloadMainScenePromptTxt,
  downloadPromptsTxt,
  triggerBlobDownload,
} from '../lib/exporters.ts';
import { WorkflowStepper } from '../components/WorkflowStepper.tsx';
import { NoProjectPrompt } from '../components/NoProjectPrompt.tsx';
import {
  CHARACTER_TURNAROUND_BOARD,
  formatTimecode,
  resolveClipDuration,
  resolveWorkflowSpec,
  type Scene,
} from '../../shared/types.ts';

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

export function DownloadPromptsPage() {
  const {
    activeProject,
    scenes,
    presenterPhotos,
    presenterProfile,
    activePipConfig,
    updateProject,
    pushToast,
  } = useStudio();
  const [zipping, setZipping] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  if (!activeProject) {
    return (
      <NoProjectPrompt
        title="No active project selected"
        description="Open a project with generated Gemini prompts to download your standalone Main and Host prompt files."
      />
    );
  }

  const workflow = resolveWorkflowSpec(activeProject.reviewSettings.geminiWorkflow);
  const clipSec = resolveClipDuration(
    activeProject.reviewSettings.geminiWorkflow,
    activeProject.reviewSettings.clipDurationSeconds
  );

  const scriptGenerated = Boolean(
    (activeProject.generatedScript || activeProject.editedScript || '').trim()
  );
  const scriptApproved = Boolean(activeProject.scriptApproved);
  const scenesGenerated = scenes.length > 0;
  const promptsGenerated = scenes.some(
    (s) => Boolean((s.cinematicPrompt || '').trim() || (s.presenterPrompt || '').trim())
  );
  const promptsDownloaded = Boolean(activeProject.promptsDownloadedAt);

  const markDownloaded = async () => {
    const stamp = new Date().toISOString();
    if (!activeProject.promptsDownloadedAt) {
      await updateProject(activeProject.id, { promptsDownloadedAt: stamp }).catch(() => undefined);
    } else {
      await updateProject(activeProject.id, { promptsDownloadedAt: stamp }).catch(() => undefined);
    }
  };

  const exportOpts = {
    presenterProfile,
    pipConfig: activePipConfig,
    referencePhotoCount: presenterPhotos.length,
  };

  const handleDownloadZip = async () => {
    if (scenes.length === 0) return;
    setZipping(true);
    try {
      const zipName = await downloadAllScenePromptsZip(activeProject, scenes, exportOpts);
      await markDownloaded();
      pushToast(`Downloaded ${zipName} (${scenes.length * 2} Main & Host prompt files).`, 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Unable to create ZIP archive.', 'error');
    } finally {
      setZipping(false);
    }
  };

  const handleDownloadCombined = async () => {
    if (scenes.length === 0) return;
    downloadPromptsTxt(activeProject, scenes, exportOpts);
    await markDownloaded();
    pushToast('Downloaded combined UTF-8 prompts TXT.', 'success');
  };

  const handleDownloadScript = async () => {
    const fname = downloadApprovedScriptTxt(activeProject);
    pushToast(`Downloaded ${fname}.`, 'success');
  };

  const handleCopyAll = async () => {
    const ok = await copyTextToClipboard(buildAllPromptsText(activeProject, scenes, exportOpts));
    if (ok) {
      setCopiedKey('all');
      pushToast(`Copied all ${scenes.length} scene prompts.`, 'success');
      window.setTimeout(() => setCopiedKey(null), 1800);
    }
  };

  const handleCopySingle = async (key: string, text: string, label: string) => {
    const ok = await copyTextToClipboard(text);
    if (ok) {
      setCopiedKey(key);
      pushToast(`Copied ${label}.`, 'success');
      window.setTimeout(() => setCopiedKey(null), 1600);
    }
  };

  const handleDownloadMain = async (scene: Scene) => {
    const fname = downloadMainScenePromptTxt(activeProject, scene, exportOpts);
    await markDownloaded();
    pushToast(`Downloaded ${fname}.`, 'success');
  };

  const handleDownloadHost = async (scene: Scene) => {
    const fname = downloadHostScenePromptTxt(activeProject, scene, exportOpts);
    await markDownloaded();
    pushToast(`Downloaded ${fname}.`, 'success');
  };

  return (
    <div className="space-y-6">
      <WorkflowStepper />

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-[#8B5CF6]">
            {activeProject.contentTitle} · {workflow.shortLabel} · {clipSec}s clips ·{' '}
            {activeProject.reviewSettings.aspectRatio}
          </p>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#F8FAFC] mt-1">
            Download Prompts for Gemini
          </h1>
          <p className="text-xs sm:text-sm text-[#9CA3AF] mt-1 max-w-2xl">
            Every file is standalone UTF-8 text ready to paste directly into Gemini. Generate Layer
            A (Main) and Layer B (Host with reference images) separately, then compose them in your
            editor.
          </p>
        </div>

        <Link
          to="/studio/prompts"
          className="px-4 py-2 rounded-lg bg-[#15182A] hover:bg-slate-800 border border-slate-700/80 text-xs font-medium text-[#F8FAFC]"
        >
          Back to Gemini Prompts
        </Link>
      </div>

      {/* Clear 5-Milestone Progress */}
      <section className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        {[
          { label: 'Script Generated', done: scriptGenerated },
          { label: 'Script Approved', done: scriptApproved },
          { label: 'Scenes Generated', done: scenesGenerated },
          { label: 'Prompts Generated', done: promptsGenerated },
          { label: 'Prompts Downloaded', done: promptsDownloaded },
        ].map((item) => (
          <div
            key={item.label}
            className={`rounded-xl border px-3.5 py-3 flex items-center gap-2.5 text-xs ${
              item.done
                ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-200'
                : 'bg-[#101322] border-slate-800 text-[#9CA3AF]'
            }`}
          >
            {item.done ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            ) : (
              <Lock className="w-3.5 h-3.5 opacity-60 shrink-0" />
            )}
            <span className="font-medium leading-tight">{item.label}</span>
          </div>
        ))}
      </section>

      {/* Primary Download Pack Actions */}
      <section className="rounded-2xl bg-[#15182A]/95 border border-slate-800/80 p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <h2 className="font-display text-lg font-semibold text-[#F8FAFC]">
              Complete Prompt Package
            </h2>
            <p className="text-xs text-[#9CA3AF]">
              ZIP includes separate <span className="font-mono text-[#F8FAFC]/80">_Main.txt</span>{' '}
              and <span className="font-mono text-[#F8FAFC]/80">_Host.txt</span> files for all{' '}
              {scenes.length} scene{scenes.length === 1 ? '' : 's'}, plus your approved{' '}
              {activeProject.reviewSettings.language} script and workflow checklist.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              disabled={zipping || scenes.length === 0}
              onClick={() => void handleDownloadZip()}
              className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-white text-xs sm:text-sm font-semibold cursor-pointer disabled:opacity-50"
            >
              <FileArchive className="w-4 h-4" />
              <span>{zipping ? 'Building ZIP...' : 'Download All Prompts (.ZIP)'}</span>
            </button>
            <button
              type="button"
              disabled={scenes.length === 0}
              onClick={() => void handleDownloadCombined()}
              className="inline-flex items-center gap-1.5 px-4 py-3 rounded-xl bg-[#3B82F6] hover:bg-blue-500 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
            >
              <FileText className="w-4 h-4" />
              <span>All Prompts (.TXT)</span>
            </button>
            <button
              type="button"
              disabled={!scriptGenerated}
              onClick={() => void handleDownloadScript()}
              className="inline-flex items-center gap-1.5 px-4 py-3 rounded-xl bg-[#101322] hover:bg-slate-800 border border-slate-700/80 text-[#F8FAFC] text-xs font-medium cursor-pointer disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Script (.TXT)</span>
            </button>
            <button
              type="button"
              disabled={scenes.length === 0}
              onClick={() => void handleCopyAll()}
              className="inline-flex items-center gap-1.5 px-4 py-3 rounded-xl bg-[#101322] hover:bg-slate-800 border border-slate-700/80 text-[#F8FAFC] text-xs font-medium cursor-pointer disabled:opacity-50"
            >
              {copiedKey === 'all' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedKey === 'all' ? 'Copied All' : 'Copy All'}</span>
            </button>
          </div>
        </div>

        <div className="rounded-xl bg-[#101322] border border-slate-800/80 p-3.5 text-[11px] text-[#9CA3AF] leading-relaxed flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
          <div>
            <strong className="text-[#F8FAFC]">{workflow.shortLabel} Limits:</strong>{' '}
            {workflow.limitationsNote} {workflow.supportsNativeAudioNote}
          </div>
        </div>
      </section>

      {/* Saved Host Reference Attachments */}
      <section className="rounded-xl bg-[#101322] border border-slate-800/80 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="inline-flex items-center gap-2 font-medium text-[#F8FAFC]">
            <UserCheck className="w-4 h-4 text-emerald-400" />
            KidZoro Host Reference Photos ({presenterPhotos.length} saved · attach up to{' '}
            {workflow.maxReferenceImages} in {workflow.shortLabel})
          </span>
          <Link to="/settings" className="text-[#8B5CF6] hover:text-violet-300 underline text-[11px]">
            Manage in Settings
          </Link>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
          {presenterPhotos.slice(0, 4).map((photo) => (
            <div
              key={photo.key}
              className="flex items-center gap-2.5 p-2 rounded-lg bg-[#15182A] border border-slate-800"
            >
              <img
                src={photo.thumbnailDataUrl}
                alt={photo.label}
                className="w-10 h-10 rounded object-cover shrink-0"
              />
              <div className="min-w-0 flex-1">
                <p className="text-[11px] text-[#F8FAFC] truncate">{photo.label}</p>
                <button
                  type="button"
                  onClick={() => void downloadRefPhoto(photo)}
                  className="text-[10px] text-[#3B82F6] hover:text-blue-300 cursor-pointer"
                >
                  Download
                </button>
              </div>
            </div>
          ))}
          <div className="flex items-center gap-2.5 p-2 rounded-lg bg-[#15182A] border border-[#8B5CF6]/35">
            <ImageIcon className="w-5 h-5 text-[#8B5CF6] shrink-0" />
            <div className="min-w-0 flex-1">
              <p className="text-[11px] text-violet-200 truncate">Turnaround Board</p>
              <button
                type="button"
                onClick={() => void downloadTurnaroundBoard()}
                className="text-[10px] text-[#8B5CF6] hover:text-violet-300 cursor-pointer"
              >
                Download
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Per-Scene Individual Main & Host Downloads */}
      <section className="space-y-2.5">
        <h2 className="font-display text-base font-semibold text-[#F8FAFC]">
          Individual Scene Prompt Files ({scenes.length})
        </h2>
        {scenes.length === 0 ? (
          <div className="rounded-xl bg-[#15182A]/70 border border-dashed border-slate-700 p-10 text-center text-xs text-[#9CA3AF]">
            No scenes generated yet. Approve your script and generate scenes first.
          </div>
        ) : (
          <div className="space-y-2">
            {scenes.map((scene) => {
              const mainFile = buildMainScenePromptFilename(activeProject, scene);
              const hostFile = buildHostScenePromptFilename(activeProject, scene);
              const mainText = buildMainScenePromptText(activeProject, scene, exportOpts);
              const hostText = buildHostScenePromptText(activeProject, scene, exportOpts);
              return (
                <div
                  key={scene.id}
                  className="rounded-xl bg-[#15182A]/90 border border-slate-800/80 p-4 flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 text-xs">
                      <span className="font-mono font-semibold text-[#8B5CF6] tabular-nums">
                        SCENE {String(scene.sceneNumber).padStart(2, '0')}
                      </span>
                      <span className="font-mono text-[#9CA3AF] tabular-nums">
                        {formatTimecode(scene.startTime)}–{formatTimecode(scene.endTime)} ({scene.duration}s)
                      </span>
                      <span className="text-[#F8FAFC] font-medium truncate">{scene.title}</span>
                    </div>
                    <p className="text-[11px] text-[#9CA3AF] truncate mt-1">
                      {scene.narration}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleCopySingle(`${scene.id}_m`, mainText, mainFile)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#101322] hover:bg-slate-800 border border-slate-700 text-[11px] text-blue-200 cursor-pointer"
                    >
                      {copiedKey === `${scene.id}_m` ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                      <span>Copy Main</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDownloadMain(scene)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#3B82F6]/20 hover:bg-[#3B82F6]/30 border border-[#3B82F6]/45 text-[11px] text-blue-100 cursor-pointer"
                      title={mainFile}
                    >
                      <Download className="w-3 h-3" />
                      <span>Main .TXT</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleCopySingle(`${scene.id}_h`, hostText, hostFile)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#101322] hover:bg-slate-800 border border-slate-700 text-[11px] text-violet-200 cursor-pointer"
                    >
                      {copiedKey === `${scene.id}_h` ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                      <span>Copy Host</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDownloadHost(scene)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#8B5CF6]/20 hover:bg-[#8B5CF6]/30 border border-[#8B5CF6]/45 text-[11px] text-violet-100 cursor-pointer"
                      title={hostFile}
                    >
                      <Download className="w-3 h-3" />
                      <span>Host .TXT</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
