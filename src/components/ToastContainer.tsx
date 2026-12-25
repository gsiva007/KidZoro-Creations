import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import { useStudio } from '../context/StudioContext.tsx';

export function ToastContainer() {
  const { toasts, dismissToast } = useStudio();
  if (toasts.length === 0) return null;

  return (
    <div className="fixed bottom-5 right-5 z-50 flex flex-col gap-2.5 max-w-sm w-full pointer-events-none px-4 sm:px-0">
      {toasts.map((toast) => {
        const Icon =
          toast.tone === 'success' ? CheckCircle2 : toast.tone === 'error' ? AlertCircle : Info;
        const toneColor =
          toast.tone === 'success'
            ? 'text-emerald-400 border-emerald-500/30'
            : toast.tone === 'error'
            ? 'text-rose-400 border-rose-500/30'
            : 'text-blue-400 border-blue-500/30';

        return (
          <div
            key={toast.id}
            className={`pointer-events-auto flex items-start gap-3 rounded-xl border bg-[#0f162b]/95 backdrop-blur-md px-4 py-3 shadow-xl ${toneColor}`}
          >
            <Icon className="w-4 h-4 shrink-0 mt-0.5" />
            <p className="text-sm text-slate-100 flex-1 leading-snug">{toast.message}</p>
            <button
              type="button"
              onClick={() => dismissToast(toast.id)}
              className="text-slate-400 hover:text-white cursor-pointer"
              aria-label="Dismiss notification"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
