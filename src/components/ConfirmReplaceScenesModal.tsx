import { AlertTriangle, X } from 'lucide-react';

interface ConfirmReplaceScenesModalProps {
  open: boolean;
  existingCount: number;
  promptCount: number;
  uploadedCount: number;
  newTargetCount: number;
  sceneDurationSeconds: number;
  onCancel: () => void;
  onConfirm: () => void;
}

export function ConfirmReplaceScenesModal({
  open,
  existingCount,
  promptCount,
  uploadedCount,
  newTargetCount,
  sceneDurationSeconds,
  onCancel,
  onConfirm,
}: ConfirmReplaceScenesModalProps) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-replace-scenes-title"
    >
      <div className="w-full max-w-md rounded-2xl bg-[#15182A] border border-slate-700/80 shadow-2xl overflow-hidden">
        <div className="flex items-start justify-between gap-3 px-6 py-5 border-b border-slate-800/80">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-lg bg-amber-500/15 border border-amber-500/35 flex items-center justify-center shrink-0 mt-0.5">
              <AlertTriangle className="w-4 h-4 text-amber-300" />
            </div>
            <div>
              <h2
                id="confirm-replace-scenes-title"
                className="font-display text-base font-bold text-[#F8FAFC]"
              >
                Replace Existing Scenes?
              </h2>
              <p className="text-xs text-[#9CA3AF] mt-1 leading-relaxed">
                This project already has{' '}
                <strong className="text-[#F8FAFC]">{existingCount}</strong> saved scene
                {existingCount === 1 ? '' : 's'}. Recreating scenes locally will replace them with
                up to <strong className="text-[#F8FAFC]">{newTargetCount}</strong> fresh{' '}
                {sceneDurationSeconds}-second scenes from your approved script.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onCancel}
            aria-label="Cancel"
            className="p-1.5 rounded-lg text-[#9CA3AF] hover:text-[#F8FAFC] hover:bg-slate-800/80 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-6 py-4 space-y-3">
          {(promptCount > 0 || uploadedCount > 0) && (
            <div className="rounded-lg bg-amber-500/10 border border-amber-500/30 px-3.5 py-2.5 text-xs text-amber-100 leading-relaxed">
              Replacing will clear{' '}
              {promptCount > 0 && (
                <span>
                  <strong>{promptCount}</strong> generated/edited prompt
                  {promptCount === 1 ? '' : 's'}
                </span>
              )}
              {promptCount > 0 && uploadedCount > 0 && ' and '}
              {uploadedCount > 0 && (
                <span>
                  <strong>{uploadedCount}</strong> linked clip
                  {uploadedCount === 1 ? '' : 's'}
                </span>
              )}
              . Click Cancel to keep your existing work.
            </div>
          )}

          <p className="text-[11px] text-[#9CA3AF]">
            Scene splitting runs locally in your browser and uses zero AI API quota.
          </p>

          <div className="flex items-center justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={onCancel}
              className="px-3.5 py-2 rounded-lg bg-[#101322] hover:bg-slate-800 border border-slate-700/80 text-xs font-medium text-[#F8FAFC] cursor-pointer"
            >
              Keep Existing Scenes
            </button>
            <button
              type="button"
              onClick={onConfirm}
              className="px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-xs font-semibold text-slate-950 cursor-pointer"
            >
              Replace Scenes
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
