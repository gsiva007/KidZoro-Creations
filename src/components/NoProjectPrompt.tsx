import { useNavigate } from 'react-router-dom';
import { Clapperboard, Plus } from 'lucide-react';

interface NoProjectPromptProps {
  title: string;
  description: string;
}

export function NoProjectPrompt({ title, description }: NoProjectPromptProps) {
  const navigate = useNavigate();

  return (
    <div className="rounded-2xl bg-[#15182A]/90 border border-slate-800/80 p-10 sm:p-14 text-center space-y-5 max-w-xl mx-auto my-8">
      <div className="w-12 h-12 rounded-xl bg-[#101322] border border-slate-700/80 flex items-center justify-center mx-auto text-[#8B5CF6]">
        <Clapperboard className="w-6 h-6" />
      </div>
      <div className="space-y-1.5">
        <h1 className="font-display text-xl font-bold text-[#F8FAFC]">{title}</h1>
        <p className="text-sm text-[#9CA3AF] leading-relaxed">{description}</p>
      </div>
      <div className="flex items-center justify-center gap-3 flex-wrap pt-1">
        <button
          type="button"
          onClick={() => navigate('/create')}
          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-white text-sm font-semibold transition-colors cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>Create Project</span>
        </button>
        <button
          type="button"
          onClick={() => navigate('/projects')}
          className="px-5 py-2.5 rounded-xl bg-[#101322] hover:bg-slate-800 border border-slate-700/80 text-sm font-medium text-[#F8FAFC] transition-colors cursor-pointer"
        >
          My Projects
        </button>
      </div>
    </div>
  );
}
