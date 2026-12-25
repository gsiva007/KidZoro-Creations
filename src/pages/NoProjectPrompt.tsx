import { useNavigate } from 'react-router-dom';
import { FolderPlus } from 'lucide-react';

export function NoProjectPrompt({ section }: { section: string }) {
  const navigate = useNavigate();

  return (
    <div className="rounded-2xl border border-slate-800/80 bg-[#0b1020] p-10 sm:p-14 text-center max-w-2xl mx-auto my-8 space-y-4">
      <div className="w-12 h-12 rounded-xl bg-violet-600/15 border border-violet-500/30 text-violet-300 flex items-center justify-center mx-auto">
        <FolderPlus className="w-6 h-6" />
      </div>
      <h1 className="text-xl font-semibold text-white">No active project selected</h1>
      <p className="text-sm text-slate-400 leading-relaxed">
        Choose an existing project from My Projects or start a new review to open {section}.
      </p>
      <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
        <button
          type="button"
          onClick={() => navigate('/create')}
          className="px-5 py-2.5 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-sm font-medium transition-colors cursor-pointer"
        >
          Create New Review
        </button>
        <button
          type="button"
          onClick={() => navigate('/projects')}
          className="px-5 py-2.5 rounded-lg border border-slate-700 hover:bg-slate-800 text-slate-200 text-sm font-medium transition-colors cursor-pointer"
        >
          Open My Projects
        </button>
      </div>
    </div>
  );
}
