import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  History,
  Lock,
  MessageSquareText,
  RotateCcw,
  Save,
  Sparkles,
  Wand2,
} from 'lucide-react';
import { useStudio } from '../context/StudioContext.tsx';
import {
  callModifyScriptApi,
  callScriptApi,
  type ScriptAction,
} from '../lib/api.ts';
import { WorkflowStepper } from '../components/WorkflowStepper.tsx';
import { NoProjectPrompt } from '../components/NoProjectPrompt.tsx';
import { ConfirmReplaceScenesModal } from '../components/ConfirmReplaceScenesModal.tsx';
import { hasExistingSceneWork, splitScriptLocally } from '../../shared/sceneSplitter.ts';
import { logStudioEvent } from '../../shared/logger.ts';
import {
  getExpectedSceneCount,
  resolveClipDuration,
  type AIResultMeta,
  type ScriptLanguage,
  type ScriptStyle,
} from '../../shared/types.ts';

const SCRIPT_STYLE_OPTIONS: ScriptStyle[] = [
  'Entertaining explanation',
  'Detailed analysis',
  'Humorous review',
  'Cinematic narration',
  'Emotional storytelling',
  'Honest and balanced review',
  'Engaging storytelling',
  'Professional review',
  'Entertaining and humorous',
];

const QUICK_INSTRUCTIONS = [
  'Make the introduction more engaging and attention-grabbing',
  'Add subtle humour naturally without overdoing it',
  'Add more suspense and tension to the storytelling',
  'Explain the main characters and plot premise more clearly',
  'Use slightly more commonly used English entertainment terms',
  'Use fewer English terms and keep the spoken Tamil even more natural',
];

export function ScriptEditorPage() {
  const navigate = useNavigate();
  const {
    activeProject,
    scenes,
    updateProject,
    addScriptRevision,
    approveScript,
    restoreScriptRevision,
    replaceScenes,
    pushToast,
  } = useStudio();

  const [draft, setDraft] = useState('');
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [showModifyPanel, setShowModifyPanel] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [confirmReplaceOpen, setConfirmReplaceOpen] = useState(false);
  const [instruction, setInstruction] = useState('');
  const [lastSummary, setLastSummary] = useState<string | null>(null);
  const [lastMeta, setLastMeta] = useState<AIResultMeta | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (activeProject) {
      setDraft(activeProject.editedScript || activeProject.generatedScript || '');
    }
  }, [activeProject?.id, activeProject?.currentVersion]);

  if (!activeProject) {
    return (
      <NoProjectPrompt
        title="No active project selected"
        description="Start a new creation or open a project to generate and approve your review script."
      />
    );
  }

  const wordCount = draft.trim() ? draft.trim().split(/\s+/).filter(Boolean).length : 0;
  const wpm =
    activeProject.reviewSettings.language === 'Tamil'
      ? 115
      : activeProject.reviewSettings.language === 'Tanglish'
      ? 130
      : 140;
  const estSeconds = Math.round((wordCount / wpm) * 60);
  const clipSec = resolveClipDuration(
    activeProject.reviewSettings.geminiWorkflow,
    activeProject.reviewSettings.clipDurationSeconds
  );
  const targetScenes = getExpectedSceneCount(activeProject.reviewSettings.duration, clipSec);

  const isDirty = draft.trim() !== (activeProject.editedScript || '').trim();
  const isApprovedCurrent = activeProject.scriptApproved && !isDirty && draft.trim().length > 0;

  const runScriptAction = async (action: ScriptAction, label: string) => {
    setBusyAction(action);
    setErrorMsg(null);
    setLastSummary(null);
    try {
      const res = await callScriptApi({
        media: activeProject.contentMetadata,
        settings: activeProject.reviewSettings,
        action,
        currentScript: draft.trim() || undefined,
      });
      setDraft(res.script);
      setLastMeta(res.meta);
      await addScriptRevision(activeProject.id, res.script, label, {
        provider: res.meta.provider,
        model: res.meta.model,
        setAsGenerated: action === 'generate' || action === 'regenerate',
      });
      pushToast(
        `${label} via ${res.meta.provider}${res.meta.fallbackUsed ? ' (fallback)' : ''}.`,
        'success'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to generate script.';
      setErrorMsg(msg);
      pushToast(msg, 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleConversationalModify = async (customText?: string) => {
    const query = (customText ?? instruction).trim();
    if (!query) return;
    if (!draft.trim()) {
      pushToast('Generate or write a script first before modifying it.', 'error');
      return;
    }
    setBusyAction('modify');
    setErrorMsg(null);
    try {
      const res = await callModifyScriptApi({
        media: activeProject.contentMetadata,
        settings: activeProject.reviewSettings,
        currentScript: draft,
        instruction: query,
      });
      setDraft(res.script);
      setLastSummary(res.summary);
      setLastMeta(res.meta);
      setInstruction('');
      await addScriptRevision(activeProject.id, res.script, 'Conversational AI Revision', {
        instruction: query,
        provider: res.meta.provider,
        model: res.meta.model,
      });
      pushToast('Script updated. Review changes and approve when ready.', 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to modify script.';
      setErrorMsg(msg);
      pushToast(msg, 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveManual = async () => {
    if (!draft.trim()) return;
    setBusyAction('save');
    try {
      await addScriptRevision(activeProject.id, draft.trim(), 'Manual Edit');
      pushToast('Draft saved as a new revision.', 'success');
    } finally {
      setBusyAction(null);
    }
  };

  const handleApprove = async () => {
    if (!draft.trim()) {
      pushToast('Write or generate a script before approving.', 'error');
      return;
    }
    setBusyAction('approve');
    try {
      await approveScript(activeProject.id, draft.trim());
      logStudioEvent('SUCCESS', 'SCRIPT_APPROVED', {
        projectId: activeProject.id,
        language: activeProject.reviewSettings.language,
        wordCount: draft.trim().split(/\s+/).filter(Boolean).length,
        status: 'ok',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const performLocalSceneSplit = async () => {
    setBusyAction('scenes');
    setErrorMsg(null);
    try {
      const result = splitScriptLocally({
        script: activeProject.approvedScript || draft.trim(),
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
      navigate('/studio/scenes');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to create scenes locally.';
      setErrorMsg(msg);
      pushToast(msg, 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleGenerateScenes = async () => {
    if (!isApprovedCurrent) {
      pushToast('Explicitly approve the current script before creating scenes.', 'error');
      return;
    }
    if (scenes.length > 0) {
      setConfirmReplaceOpen(true);
      return;
    }
    await performLocalSceneSplit();
  };

  const revisions = [...(activeProject.scriptRevisions || [])].reverse();

  return (
    <div className="space-y-6">
      <WorkflowStepper />

      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-[#8B5CF6]">
            {activeProject.contentTitle} · {activeProject.reviewSettings.language} ·{' '}
            {activeProject.reviewSettings.duration} min ({targetScenes} scenes)
          </p>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#F8FAFC] mt-1">
            Script Studio
          </h1>
          <p className="text-xs text-[#9CA3AF] mt-1 tabular-nums">
            {wordCount} words · ~{estSeconds}s read time · Version v{activeProject.currentVersion}
            {isApprovedCurrent && (
              <span className="ml-2 text-emerald-400 font-medium">
                Approved (v{activeProject.approvedVersion})
              </span>
            )}
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => setShowHistory((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#15182A] hover:bg-slate-800 border border-slate-700/80 text-xs text-[#F8FAFC] cursor-pointer whitespace-nowrap"
          >
            <History className="w-3.5 h-3.5" />
            <span>History ({revisions.length})</span>
          </button>

          {!draft.trim() ? (
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => void runScriptAction('generate', 'Initial AI Draft')}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#8B5CF6] hover:bg-[#7C3AED] text-white text-xs font-semibold cursor-pointer disabled:opacity-60 whitespace-nowrap"
            >
              <Sparkles className="w-4 h-4" />
              <span>{busyAction === 'generate' ? 'Generating...' : 'Generate Script'}</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => void runScriptAction('regenerate', 'Regenerated AI Draft')}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#15182A] hover:bg-slate-800 border border-slate-700/80 text-xs text-[#F8FAFC] cursor-pointer disabled:opacity-60 whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>{busyAction === 'regenerate' ? 'Regenerating...' : 'Regenerate Script'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Inline Language & Style Controls */}
      <div className="flex flex-wrap items-center gap-3 rounded-xl bg-[#15182A]/80 border border-slate-800/80 px-4 py-3">
        <label className="flex items-center gap-2 text-xs text-[#9CA3AF]">
          <span>Language</span>
          <select
            value={activeProject.reviewSettings.language}
            onChange={(e) => {
              const language = e.target.value as ScriptLanguage;
              void updateProject(activeProject.id, {
                reviewSettings: { ...activeProject.reviewSettings, language },
              });
              pushToast(`Script language switched to ${language}.`, 'info');
            }}
            className="px-2.5 py-1.5 rounded-lg bg-[#101322] border border-slate-700/80 text-xs text-[#F8FAFC] focus:outline-none focus:border-[#8B5CF6]"
          >
            <option value="Tamil">Tamil</option>
            <option value="English">English</option>
            <option value="Tanglish">Tanglish</option>
          </select>
        </label>

        <label className="flex items-center gap-2 text-xs text-[#9CA3AF]">
          <span>Style</span>
          <select
            value={activeProject.reviewSettings.scriptStyle}
            onChange={(e) => {
              const scriptStyle = e.target.value as ScriptStyle;
              void updateProject(activeProject.id, {
                reviewSettings: { ...activeProject.reviewSettings, scriptStyle },
              });
              pushToast(`Script style updated to ${scriptStyle}.`, 'info');
            }}
            className="px-2.5 py-1.5 rounded-lg bg-[#101322] border border-slate-700/80 text-xs text-[#F8FAFC] focus:outline-none focus:border-[#8B5CF6]"
          >
            {SCRIPT_STYLE_OPTIONS.map((style) => (
              <option key={style} value={style}>
                {style}
              </option>
            ))}
          </select>
        </label>

        <span className="text-[11px] text-[#9CA3AF] ml-auto tabular-nums">
          {activeProject.reviewSettings.duration} min · {clipSec}s scenes ({targetScenes} total) ·{' '}
          {activeProject.reviewSettings.aspectRatio}
        </span>
      </div>

      {/* Outdated scenes warning */}
      {activeProject.scenesOutdated && scenes.length > 0 && (
        <div className="rounded-xl bg-amber-500/10 border border-amber-500/35 px-4 py-3 flex items-start gap-3">
          <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
          <div className="text-xs text-amber-100 leading-relaxed">
            Your script changed after scene prompts were created for v
            {activeProject.scenesScriptVersion}. Re-approve your script and regenerate scene prompts
            to keep narration and video prompts in sync.
          </div>
        </div>
      )}

      {errorMsg && (
        <div className="rounded-xl bg-rose-500/10 border border-rose-500/35 px-4 py-3 text-xs text-rose-200 leading-relaxed space-y-1.5">
          <p>{errorMsg}</p>
          {/429|quota|rate|limit|credit|billing/i.test(errorMsg) && (
            <p className="text-rose-100/80">
              AI provider quota or billing limit reached. Your draft is preserved — retry later, write/paste your script manually below, or switch provider in Settings.
            </p>
          )}
        </div>
      )}

      {lastSummary && (
        <div className="rounded-xl bg-[#3B82F6]/10 border border-[#3B82F6]/35 px-4 py-3 text-xs text-blue-100 flex flex-wrap items-center justify-between gap-2">
          <span>{lastSummary}</span>
          {lastMeta && (
            <span className="text-[11px] text-blue-300">
              {lastMeta.provider} · {lastMeta.model}
              {lastMeta.fallbackUsed ? ' (fallback used)' : ''}
            </span>
          )}
        </div>
      )}

      {/* Main Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Distraction-Free Editor */}
        <div className="lg:col-span-2 space-y-4">
          <div className="rounded-2xl bg-[#101322] border border-slate-800/80 overflow-hidden">
            <div className="px-5 py-3 border-b border-slate-800/70 flex items-center justify-between gap-3">
              <span className="text-xs text-[#9CA3AF]">
                {isApprovedCurrent
                  ? 'Locked approved voice-over script (editing unlocks and creates a new revision)'
                  : 'Voice-over script editor — pure spoken narration'}
              </span>
              {isDirty && (
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => void handleSaveManual()}
                  className="inline-flex items-center gap-1 text-xs text-[#3B82F6] hover:text-blue-300 cursor-pointer whitespace-nowrap"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>Save Draft</span>
                </button>
              )}
            </div>
            <textarea
              rows={18}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="Click Generate Script to create your voice-over narration, or start writing directly here..."
              className="w-full p-6 bg-transparent text-[15px] leading-8 text-[#F8FAFC] placeholder:text-[#9CA3AF]/45 focus:outline-none resize-y min-h-[420px]"
            />
          </div>

          {/* Primary Two Actions: Modify Script / Approve Script + Gate to Scene Prompts */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex items-center gap-3 flex-wrap">
              <button
                type="button"
                disabled={!draft.trim() || busyAction !== null}
                onClick={() => setShowModifyPanel((v) => !v)}
                className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-[#15182A] hover:bg-slate-800 border border-slate-700/80 text-sm font-medium text-[#F8FAFC] transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
              >
                <MessageSquareText className="w-4 h-4 text-[#3B82F6]" />
                <span>Modify Script</span>
              </button>

              <button
                type="button"
                disabled={!draft.trim() || busyAction !== null}
                onClick={() => void handleApprove()}
                className={`inline-flex items-center gap-2 px-5 py-3 rounded-xl text-sm font-semibold transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap ${
                  isApprovedCurrent
                    ? 'bg-emerald-600/20 border border-emerald-500/40 text-emerald-300'
                    : 'bg-[#8B5CF6] hover:bg-[#7C3AED] text-white'
                }`}
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>
                  {busyAction === 'approve'
                    ? 'Approving...'
                    : isApprovedCurrent
                    ? 'Script Approved'
                    : 'Approve Script'}
                </span>
              </button>
            </div>

            <button
              type="button"
              disabled={!isApprovedCurrent || busyAction !== null}
              onClick={() => void handleGenerateScenes()}
              title={
                !isApprovedCurrent
                  ? `Approve the script first before creating ${clipSec}-second scenes`
                  : 'Split approved script locally into scenes without using AI API quota'
              }
              className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-[#3B82F6] hover:bg-blue-500 text-white text-sm font-semibold transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
            >
              {!isApprovedCurrent && <Lock className="w-4 h-4" />}
              <span>
                {busyAction === 'scenes'
                  ? `Creating ${targetScenes} Scenes...`
                  : 'Create Scenes'}
              </span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>

          <div className="rounded-xl bg-[#101322] border border-slate-800/80 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#9CA3AF]">
            <span className="tabular-nums">
              Duration: <strong className="text-[#F8FAFC]">{activeProject.reviewSettings.duration} min</strong>
              {' · '}
              Scene length: <strong className="text-[#F8FAFC]">{clipSec}s</strong>
              {' · '}
              Calculated scenes: <strong className="text-[#F8FAFC]">{targetScenes}</strong>
            </span>
            <span className="text-emerald-400 font-medium">
              Local split · does not consume AI API quota
            </span>
          </div>
        </div>

        {/* Right Side Panel: Conversational Modification & History */}
        <aside className="space-y-4">
          {showModifyPanel && (
            <div className="rounded-2xl bg-[#15182A]/95 border border-[#3B82F6]/35 p-5 space-y-4">
              <div className="flex items-center gap-2">
                <Wand2 className="w-4 h-4 text-[#3B82F6]" />
                <h2 className="text-sm font-semibold text-[#F8FAFC]">
                  Conversational Script Editor
                </h2>
              </div>
              <p className="text-xs text-[#9CA3AF] leading-relaxed">
                Describe exactly what to change. Unrelated paragraphs will be preserved.
              </p>

              <div className="space-y-1.5">
                {QUICK_INSTRUCTIONS.map((chip) => (
                  <button
                    key={chip}
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => void handleConversationalModify(chip)}
                    className="w-full text-left px-3 py-2 rounded-lg bg-[#101322] hover:bg-slate-800/80 border border-slate-800/80 text-[11px] text-[#F8FAFC]/90 transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {chip}
                  </button>
                ))}
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleConversationalModify();
                }}
                className="space-y-2.5"
              >
                <textarea
                  rows={3}
                  value={instruction}
                  onChange={(e) => setInstruction(e.target.value)}
                  placeholder="e.g., Make the second paragraph funnier and more natural in Tanglish..."
                  className="w-full px-3 py-2.5 rounded-lg bg-[#101322] border border-slate-700/80 text-xs text-[#F8FAFC] placeholder:text-[#9CA3AF]/50 focus:outline-none focus:border-[#3B82F6]"
                />
                <button
                  type="submit"
                  disabled={busyAction !== null || !instruction.trim()}
                  className="w-full py-2.5 rounded-lg bg-[#3B82F6] hover:bg-blue-500 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  {busyAction === 'modify' ? 'Applying Changes...' : 'Apply Instruction'}
                </button>
              </form>
            </div>
          )}

          {showHistory && (
            <div className="rounded-2xl bg-[#15182A]/95 border border-slate-800/80 p-5 space-y-3 max-h-[480px] overflow-y-auto">
              <h2 className="text-sm font-semibold text-[#F8FAFC]">Revision History</h2>
              {revisions.length === 0 ? (
                <p className="text-xs text-[#9CA3AF]">No saved revisions yet.</p>
              ) : (
                <div className="space-y-2.5">
                  {revisions.map((rev) => (
                    <div
                      key={rev.version}
                      className="p-3 rounded-lg bg-[#101322] border border-slate-800/80 space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-[#F8FAFC] tabular-nums">
                          v{rev.version} · {rev.label}
                        </span>
                        {rev.version === activeProject.approvedVersion && (
                          <span className="text-[10px] text-emerald-400">Approved</span>
                        )}
                      </div>
                      {rev.instruction && (
                        <p className="text-[11px] text-[#3B82F6] line-clamp-2">
                          “{rev.instruction}”
                        </p>
                      )}
                      <div className="flex items-center justify-between text-[11px] text-[#9CA3AF]">
                        <span>{new Date(rev.createdAt).toLocaleTimeString()}</span>
                        {rev.version !== activeProject.currentVersion && (
                          <button
                            type="button"
                            onClick={() => void restoreScriptRevision(activeProject.id, rev.version)}
                            className="text-[#8B5CF6] hover:text-violet-300 cursor-pointer"
                          >
                            Restore
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {!showModifyPanel && !showHistory && (
            <div className="rounded-2xl bg-[#101322] border border-slate-800/80 p-5 space-y-3">
              <h2 className="text-sm font-semibold text-[#F8FAFC]">Approval Gate</h2>
              <p className="text-xs text-[#9CA3AF] leading-relaxed">
                KidZoro never generates {clipSec}-second scene prompts until you explicitly approve
                the complete script. Use <strong className="text-[#F8FAFC]">Modify Script</strong>{' '}
                for conversational tweaks, then click{' '}
                <strong className="text-[#F8FAFC]">Approve Script</strong> to lock the version.
              </p>
              {activeProject.lastProviderUsed && (
                <p className="text-[11px] text-[#9CA3AF] pt-2 border-t border-slate-800/70">
                  Last generated by{' '}
                  <span className="text-[#F8FAFC]">{activeProject.lastProviderUsed}</span>
                  {activeProject.lastModelUsed ? ` (${activeProject.lastModelUsed})` : ''}
                </p>
              )}
            </div>
          )}
        </aside>
      </div>

      {(() => {
        const work = hasExistingSceneWork(scenes);
        return (
          <ConfirmReplaceScenesModal
            open={confirmReplaceOpen}
            existingCount={scenes.length}
            promptCount={work.promptCount}
            uploadedCount={work.uploadedCount}
            newTargetCount={targetScenes}
            sceneDurationSeconds={clipSec}
            onCancel={() => setConfirmReplaceOpen(false)}
            onConfirm={() => {
              setConfirmReplaceOpen(false);
              void performLocalSceneSplit();
            }}
          />
        );
      })()}
    </div>
  );
}
