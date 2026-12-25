import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AlertTriangle, ArrowRight, Save, UserCheck } from 'lucide-react';
import { useStudio } from '../context/StudioContext.tsx';
import { WorkflowStepper } from '../components/WorkflowStepper.tsx';
import { NoProjectPrompt } from '../components/NoProjectPrompt.tsx';
import {
  CATEGORY_META,
  GEMINI_WORKFLOWS,
  getExpectedSceneCount,
  PRESENTER_POSITION_LABELS,
  resolveClipDuration,
  resolveWorkflowSpec,
  type AspectRatio,
  type GeminiWorkflowId,
  type NarrationStyle,
  type ReviewSettings,
  type ScriptLanguage,
  type ScriptStyle,
  type VideoDuration,
} from '../../shared/types.ts';

const SCRIPT_STYLES: ScriptStyle[] = [
  'Entertaining explanation',
  'Honest and balanced review',
  'Cinematic narration',
  'Emotional storytelling',
  'Humorous review',
  'Detailed analysis',
  'Engaging storytelling',
  'Professional review',
  'Entertaining and humorous',
];

const NARRATION_STYLES: NarrationStyle[] = [
  'Energetic',
  'Natural conversational',
  'Dramatic',
  'Professional',
  'Storytelling',
];

const LANGUAGES: ScriptLanguage[] = ['English', 'Tamil', 'Tanglish'];

const ASPECT_RATIOS: Array<{ id: AspectRatio; label: string; dims: string }> = [
  { id: '9:16', label: '9:16 Vertical', dims: 'Shorts / Reels (1080×1920)' },
  { id: '16:9', label: '16:9 Landscape', dims: 'YouTube (1920×1080)' },
  { id: '1:1', label: '1:1 Square', dims: 'Feed Post (1080×1080)' },
];

export function ReviewConfigPage() {
  const navigate = useNavigate();
  const { activeProject, presenterProfile, presenterPhotos, activePipConfig, updateProject, pushToast } = useStudio();

  const [projectName, setProjectName] = useState('');
  const [settings, setSettings] = useState<ReviewSettings | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (activeProject) {
      setProjectName(activeProject.projectName);
      setSettings(activeProject.reviewSettings);
    }
  }, [activeProject]);

  if (!activeProject || !settings) {
    return (
      <NoProjectPrompt
        title="No active project selected"
        description="Start a new creation or open a project from My Projects to configure your review."
      />
    );
  }

  const updateField = <K extends keyof ReviewSettings>(key: K, value: ReviewSettings[K]) => {
    setSettings((prev) => (prev ? { ...prev, [key]: value } : prev));
  };

  const handleSave = async (proceed: boolean) => {
    if (!settings) return;
    setSaving(true);
    try {
      await updateProject(activeProject.id, {
        projectName: projectName.trim() || activeProject.projectName,
        reviewSettings: settings,
      });
      pushToast('Review configuration saved.', 'success');
      if (proceed) navigate('/studio/script');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Failed to save configuration.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const activeWorkflow = resolveWorkflowSpec(settings.geminiWorkflow);
  const clipDuration = resolveClipDuration(settings.geminiWorkflow, settings.clipDurationSeconds);
  const expectedScenes = getExpectedSceneCount(settings.duration, clipDuration);

  const handleSelectWorkflow = (wf: GeminiWorkflowId) => {
    const spec = GEMINI_WORKFLOWS[wf];
    const nextClip = spec.supportedDurations.includes(clipDuration)
      ? clipDuration
      : spec.defaultDuration;
    setSettings((prev) =>
      prev ? { ...prev, geminiWorkflow: wf, clipDurationSeconds: nextClip } : prev
    );
  };

  return (
    <div className="space-y-6">
      <WorkflowStepper />

      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-[#8B5CF6]">
            {CATEGORY_META[activeProject.category].label} · {activeProject.contentTitle}
          </p>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#F8FAFC] mt-1">
            Review Configuration
          </h1>
          <p className="text-sm text-[#9CA3AF] mt-1">
            Pre-filled from your permanent Settings defaults. Any change here applies only to this
            project and never alters your saved defaults.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-6 rounded-2xl bg-[#15182A]/90 border border-slate-800/80 p-6">
          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-[#9CA3AF]">Project Name</span>
            <input
              type="text"
              value={projectName}
              onChange={(e) => setProjectName(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#101322] border border-slate-700/80 text-sm text-[#F8FAFC] focus:outline-none focus:border-[#8B5CF6]"
            />
          </label>

          {/* Target Gemini Video Workflow & Supported Clip Duration */}
          <div className="space-y-3">
            <span className="text-xs font-medium text-[#9CA3AF]">Target Gemini Video Workflow</span>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {(['veo_3_1', 'veo_2', 'custom_10s'] as GeminiWorkflowId[]).map((wfId) => {
                const wf = GEMINI_WORKFLOWS[wfId];
                const isSelected = activeWorkflow.id === wfId;
                return (
                  <button
                    key={wfId}
                    type="button"
                    onClick={() => handleSelectWorkflow(wfId)}
                    className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-[#8B5CF6]/15 border-[#8B5CF6] text-[#F8FAFC]'
                        : 'bg-[#101322] border-slate-800 text-[#9CA3AF] hover:border-slate-600'
                    }`}
                  >
                    <p className="text-xs font-semibold">{wf.shortLabel}</p>
                    <p className="text-[11px] opacity-80 mt-0.5">
                      {wf.supportedDurations.join(' / ')}s · max {wf.maxReferenceImages} refs
                    </p>
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <span className="text-xs text-[#9CA3AF] mr-1">Clip Duration:</span>
              {activeWorkflow.supportedDurations.map((sec) => (
                <button
                  key={sec}
                  type="button"
                  onClick={() => updateField('clipDurationSeconds', sec)}
                  className={`px-3 py-1.5 rounded-lg border text-xs font-medium cursor-pointer transition-colors tabular-nums ${
                    clipDuration === sec
                      ? 'bg-[#3B82F6]/20 border-[#3B82F6] text-blue-100'
                      : 'bg-[#101322] border-slate-800 text-[#9CA3AF] hover:border-slate-600'
                  }`}
                >
                  {sec} seconds
                </button>
              ))}
            </div>
            <p className="text-[11px] text-[#9CA3AF] leading-relaxed">
              {activeWorkflow.limitationsNote}
              {!activeWorkflow.supportedAspectRatios.includes(settings.aspectRatio) && (
                <span className="block text-amber-300 mt-1">
                  Warning: {activeWorkflow.shortLabel} natively supports{' '}
                  {activeWorkflow.supportedAspectRatios.join(' / ')} only (not {settings.aspectRatio}).
                </span>
              )}
              {activeWorkflow.referenceImageDurationHint &&
                presenterPhotos.length > 0 &&
                clipDuration !== activeWorkflow.referenceImageDurationHint && (
                  <span className="block text-amber-300 mt-1">
                    Note: {activeWorkflow.shortLabel} reference-image workflows typically require{' '}
                    {activeWorkflow.referenceImageDurationHint}s clips.
                  </span>
                )}
            </p>
          </div>

          {/* Duration */}
          <div className="space-y-2">
            <span className="text-xs font-medium text-[#9CA3AF]">Video Duration</span>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {([1, 2, 2.5, 3] as VideoDuration[]).map((dur) => (
                <button
                  key={dur}
                  type="button"
                  onClick={() => updateField('duration', dur)}
                  className={`p-3.5 rounded-xl border text-left transition-colors cursor-pointer ${
                    settings.duration === dur
                      ? 'bg-[#8B5CF6]/15 border-[#8B5CF6] text-[#F8FAFC]'
                      : 'bg-[#101322] border-slate-800 text-[#9CA3AF] hover:border-slate-600'
                  }`}
                >
                  <p className="text-sm font-semibold tabular-nums">{dur} Minutes</p>
                  <p className="text-[11px] opacity-80 mt-0.5 tabular-nums">
                    {getExpectedSceneCount(dur, clipDuration)} scenes × {clipDuration}s
                  </p>
                </button>
              ))}
            </div>
          </div>

          {/* Aspect Ratio */}
          <div className="space-y-2">
            <span className="text-xs font-medium text-[#9CA3AF]">Aspect Ratio</span>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {ASPECT_RATIOS.map((ar) => (
                <button
                  key={ar.id}
                  type="button"
                  onClick={() => updateField('aspectRatio', ar.id)}
                  className={`p-3.5 rounded-xl border text-left transition-colors cursor-pointer ${
                    settings.aspectRatio === ar.id
                      ? 'bg-[#3B82F6]/15 border-[#3B82F6] text-[#F8FAFC]'
                      : 'bg-[#101322] border-slate-800 text-[#9CA3AF] hover:border-slate-600'
                  }`}
                >
                  <p className="text-sm font-semibold">{ar.label}</p>
                  <p className="text-[11px] opacity-80 mt-0.5">{ar.dims}</p>
                </button>
              ))}
            </div>
          </div>

          {/* Language, Script Style, Narration Style */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-[#9CA3AF]">Language</span>
              <select
                value={settings.language}
                onChange={(e) => updateField('language', e.target.value as ScriptLanguage)}
                className="w-full px-3 py-2.5 rounded-lg bg-[#101322] border border-slate-700/80 text-sm text-[#F8FAFC] focus:outline-none focus:border-[#8B5CF6]"
              >
                {LANGUAGES.map((l) => (
                  <option key={l} value={l}>
                    {l === 'Tanglish' ? 'Tanglish (Tamil-English)' : l}
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-[#9CA3AF]">Script Style</span>
              <select
                value={settings.scriptStyle}
                onChange={(e) => updateField('scriptStyle', e.target.value as ScriptStyle)}
                className="w-full px-3 py-2.5 rounded-lg bg-[#101322] border border-slate-700/80 text-sm text-[#F8FAFC] focus:outline-none focus:border-[#8B5CF6]"
              >
                {SCRIPT_STYLES.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-[#9CA3AF]">Narration Style</span>
              <select
                value={settings.narrationStyle}
                onChange={(e) => updateField('narrationStyle', e.target.value as NarrationStyle)}
                className="w-full px-3 py-2.5 rounded-lg bg-[#101322] border border-slate-700/80 text-sm text-[#F8FAFC] focus:outline-none focus:border-[#8B5CF6]"
              >
                {NARRATION_STYLES.map((ns) => (
                  <option key={ns} value={ns}>
                    {ns}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {/* Focus Checkboxes */}
          <div className="space-y-2.5 pt-2 border-t border-slate-800/70">
            <span className="text-xs font-medium text-[#9CA3AF]">Review Content Options</span>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {[
                { key: 'spoilerFree', label: 'Keep script strictly spoiler-free' },
                { key: 'includePersonalOpinion', label: 'Include honest personal opinion' },
                { key: 'focusStoryAndCharacters', label: 'Focus on story & characters' },
                { key: 'focusAnimationAndVisuals', label: 'Focus on animation & visuals' },
                { key: 'focusActingAndPerformances', label: 'Focus on acting & performances' },
                { key: 'focusStrengthsAndWeaknesses', label: 'Cover strengths & weaknesses' },
                { key: 'includeHostTemplate', label: 'Use Global Host Template in scene prompts' },
              ].map((opt) => (
                <label
                  key={opt.key}
                  className="flex items-center gap-3 p-3 rounded-lg bg-[#101322] border border-slate-800/80 cursor-pointer hover:border-slate-600 transition-colors"
                >
                  <input
                    type="checkbox"
                    checked={
                      opt.key === 'includeHostTemplate'
                        ? settings.includeHostTemplate !== false
                        : Boolean(settings[opt.key as keyof ReviewSettings])
                    }
                    onChange={(e) =>
                      updateField(opt.key as keyof ReviewSettings, e.target.checked as never)
                    }
                    className="w-4 h-4 accent-[#8B5CF6]"
                  />
                  <span className="text-xs text-[#F8FAFC]">{opt.label}</span>
                </label>
              ))}
            </div>
          </div>

          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-[#9CA3AF]">Custom Instructions (Optional)</span>
            <textarea
              rows={3}
              value={settings.customInstructions}
              onChange={(e) => updateField('customInstructions', e.target.value)}
              placeholder="Any specific angle, favorite scene vibe, or audience callout to include..."
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#101322] border border-slate-700/80 text-sm text-[#F8FAFC] placeholder:text-[#9CA3AF]/50 focus:outline-none focus:border-[#8B5CF6]"
            />
          </label>
        </div>

        {/* Summary Card */}
        <aside className="rounded-2xl bg-[#101322] border border-slate-800/80 p-6 flex flex-col justify-between gap-6 h-fit">
          <div className="space-y-4">
            <h2 className="font-display text-lg font-semibold text-[#F8FAFC]">Production Blueprint</h2>
            <dl className="space-y-3 text-xs">
              <div className="flex justify-between gap-2 pb-2.5 border-b border-slate-800/70">
                <dt className="text-[#9CA3AF]">Title</dt>
                <dd className="text-[#F8FAFC] font-medium text-right">{activeProject.contentTitle}</dd>
              </div>
              <div className="flex justify-between gap-2 pb-2.5 border-b border-slate-800/70 tabular-nums">
                <dt className="text-[#9CA3AF]">Duration</dt>
                <dd className="text-[#F8FAFC] font-medium">{settings.duration} min</dd>
              </div>
              <div className="flex justify-between gap-2 pb-2.5 border-b border-slate-800/70 tabular-nums">
                <dt className="text-[#9CA3AF]">{clipDuration}s Scenes</dt>
                <dd className="text-[#8B5CF6] font-semibold">
                  {expectedScenes} scenes ({activeWorkflow.shortLabel})
                </dd>
              </div>
              <div className="flex justify-between gap-2 pb-2.5 border-b border-slate-800/70">
                <dt className="text-[#9CA3AF]">Language</dt>
                <dd className="text-[#F8FAFC] font-medium">{settings.language}</dd>
              </div>
              <div className="flex justify-between gap-2 pb-2.5 border-b border-slate-800/70">
                <dt className="text-[#9CA3AF]">Aspect Ratio</dt>
                <dd className="text-[#F8FAFC] font-medium">{settings.aspectRatio}</dd>
              </div>
              <div className="flex justify-between gap-2 pb-2.5 border-b border-slate-800/70">
                <dt className="text-[#9CA3AF]">PiP Overlay</dt>
                <dd className="text-[#F8FAFC] font-medium tabular-nums">
                  {activePipConfig.enabled
                    ? `${PRESENTER_POSITION_LABELS[activePipConfig.position]} · ${activePipConfig.sizePercent}%`
                    : 'Disabled'}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-[#9CA3AF]">Spoilers</dt>
                <dd className="text-[#F8FAFC] font-medium">
                  {settings.spoilerFree ? 'Spoiler-Free' : 'Allowed'}
                </dd>
              </div>
            </dl>

            <div className="rounded-xl bg-[#15182A]/90 border border-[#8B5CF6]/30 p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#F8FAFC]">
                  {presenterPhotos.length > 0 ? (
                    <UserCheck className="w-3.5 h-3.5 text-[#8B5CF6]" />
                  ) : (
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-300" />
                  )}
                  Permanent Host
                </span>
                <Link
                  to="/settings"
                  className="text-[11px] text-[#8B5CF6] hover:text-[#A78BFA] underline"
                >
                  Edit in Settings
                </Link>
              </div>
              <p className="text-[11px] text-[#9CA3AF] leading-relaxed">
                {presenterPhotos.length > 0 ? (
                  <>
                    Using <span className="text-[#F8FAFC] font-medium">{presenterProfile.name}</span> with{' '}
                    <span className="text-emerald-300 font-medium">
                      {presenterPhotos.length} saved ref photo{presenterPhotos.length === 1 ? '' : 's'}
                    </span>{' '}
                    automatically applied to presenter scenes.
                  </>
                ) : (
                  <>
                    No reference photos saved yet for{' '}
                    <span className="text-[#F8FAFC] font-medium">{presenterProfile.name}</span>. Add
                    1–4 photos once in Settings to attach them to presenter prompts.
                  </>
                )}
              </p>
            </div>
          </div>

          <div className="space-y-2.5">
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSave(true)}
              className="w-full inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-white text-sm font-semibold transition-colors cursor-pointer disabled:opacity-60"
            >
              <span>Save & Write Script</span>
              <ArrowRight className="w-4 h-4" />
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSave(false)}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#15182A] hover:bg-slate-800 border border-slate-700/80 text-[#F8FAFC] text-xs font-medium cursor-pointer disabled:opacity-60"
            >
              <Save className="w-3.5 h-3.5" />
              <span>Save Draft</span>
            </button>
          </div>
        </aside>
      </div>
    </div>
  );
}
