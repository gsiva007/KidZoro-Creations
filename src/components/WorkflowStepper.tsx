import { Link, useLocation } from 'react-router-dom';
import { AlertTriangle, Check } from 'lucide-react';
import { useStudio } from '../context/StudioContext.tsx';
import { resolveClipDuration, resolveWorkflowSpec } from '../../shared/types.ts';

const STEPS = [
  { key: 'config', label: '1. Create Project', path: '/studio/config' },
  { key: 'script', label: '2. Script', path: '/studio/script' },
  { key: 'scenes', label: '3. Scenes', path: '/studio/scenes' },
  { key: 'prompts', label: '4. Gemini Prompts', path: '/studio/prompts' },
  { key: 'combine', label: '5. Combine Video', path: '/studio/combine' },
] as const;

export function WorkflowStepper() {
  const location = useLocation();
  const { activeProject, scenes } = useStudio();

  if (!activeProject) return null;

  const hasScript = Boolean((activeProject.generatedScript || activeProject.editedScript || '').trim());
  const hasApproved = activeProject.scriptApproved;
  const hasScenes = scenes.length > 0;
  const hasPrompts = scenes.some(
    (s) => Boolean((s.cinematicPrompt || '').trim() || (s.presenterPrompt || '').trim())
  );
  const uploadedCount = scenes.filter((s) => Boolean(s.uploadedVideoReference)).length;
  const hasAllClips = hasScenes && uploadedCount === scenes.length;
  const hasExport = activeProject.completedExportCount > 0;
  const workflow = resolveWorkflowSpec(activeProject.reviewSettings.geminiWorkflow);
  const clipSec = resolveClipDuration(
    activeProject.reviewSettings.geminiWorkflow,
    activeProject.reviewSettings.clipDurationSeconds
  );

  const doneMap: Record<string, boolean> = {
    config: true,
    script: hasApproved,
    scenes: hasScenes && !activeProject.scenesOutdated,
    prompts: hasPrompts && !activeProject.scenesOutdated,
    combine: hasExport || hasAllClips,
  };

  return (
    <div className="mb-6 pb-4 border-b border-slate-800/80 space-y-2.5 overflow-x-auto">
      <div className="flex items-center justify-between gap-4 min-w-max">
        <div className="flex items-center gap-1.5">
          {STEPS.map((step, index) => {
            const isActive =
              location.pathname === step.path ||
              (step.key === 'prompts' && location.pathname === '/studio/download') ||
              (step.key === 'combine' &&
                (location.pathname === '/studio/uploads' ||
                  location.pathname === '/studio/timeline' ||
                  location.pathname === '/studio/export'));
            const isDone = doneMap[step.key];
            const isOutdated =
              (step.key === 'scenes' || step.key === 'prompts') &&
              activeProject.scenesOutdated &&
              hasScenes;

            return (
              <div key={step.key} className="flex items-center gap-1.5">
                <Link
                  to={step.path}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    isActive
                      ? 'bg-[#EF4444] text-white'
                      : isOutdated
                      ? 'text-amber-300 hover:bg-[#15182A]'
                      : isDone
                      ? 'text-[#F8FAFC] hover:bg-[#15182A]'
                      : 'text-[#9CA3AF] hover:text-[#F8FAFC] hover:bg-[#15182A]/60'
                  }`}
                >
                  {isOutdated && !isActive ? (
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-300" />
                  ) : isDone && !isActive ? (
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                  ) : null}
                  <span>{step.label}</span>
                </Link>
                {index < STEPS.length - 1 && (
                  <span className="text-slate-700 text-xs select-none" aria-hidden="true">
                    →
                  </span>
                )}
              </div>
            );
          })}
        </div>

        <div className="text-xs text-[#9CA3AF] whitespace-nowrap shrink-0 tabular-nums">
          <span>{workflow.shortLabel} ({clipSec}s)</span>
          <span className="mx-1.5" aria-hidden="true">·</span>
          <span>{activeProject.reviewSettings.duration} min</span>
          <span className="mx-1.5" aria-hidden="true">·</span>
          <span>{activeProject.reviewSettings.language}</span>
          <span className="mx-1.5" aria-hidden="true">·</span>
          <span>{activeProject.reviewSettings.aspectRatio}</span>
        </div>
      </div>

      {/* Clear progress indicator strip */}
      <div className="flex items-center gap-4 text-[11px] text-[#9CA3AF] min-w-max">
        {[
          { label: 'Script generated', done: hasScript },
          { label: 'Script approved', done: hasApproved },
          { label: 'Scenes ready', done: hasScenes },
          { label: 'Prompts ready', done: hasPrompts },
          { label: hasScenes ? `Clips ${uploadedCount}/${scenes.length}` : 'Clips uploaded', done: hasAllClips },
          { label: 'MP4 exported', done: hasExport },
        ].map((m) => (
          <span
            key={m.label}
            className={`inline-flex items-center gap-1 ${m.done ? 'text-emerald-300' : 'text-[#9CA3AF]/60'}`}
          >
            <Check className={`w-3 h-3 ${m.done ? 'opacity-100' : 'opacity-30'}`} />
            <span>{m.label}</span>
          </span>
        ))}
      </div>
    </div>
  );
}
