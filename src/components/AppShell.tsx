import { useState, type ReactNode } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  Cpu,
  FileText,
  Film,
  FolderKanban,
  Home,
  LayoutList,
  LogIn,
  LogOut,
  Menu,
  Plus,
  Settings,
  Sparkles,
  UserCheck,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { useStudio } from '../context/StudioContext.tsx';

const TOP_NAV = [
  { to: '/', label: 'Dashboard', icon: Home },
  { to: '/create', label: 'Create Project', icon: Plus },
  { to: '/projects', label: 'Projects', icon: FolderKanban },
  { to: '/host-template', label: 'Host Template', icon: UserCheck },
  { to: '/providers', label: 'AI Settings', icon: Cpu },
];

const STUDIO_NAV = [
  { to: '/studio/config', label: 'Create Project', icon: Plus },
  { to: '/studio/script', label: 'Script', icon: FileText },
  { to: '/studio/scenes', label: 'Scenes', icon: LayoutList },
  { to: '/studio/prompts', label: 'Gemini Prompts', icon: Sparkles },
  { to: '/studio/combine', label: 'Combine Video', icon: Film },
];

const ROUTE_LABELS: Record<string, string> = {
  '/': 'Dashboard',
  '/create': 'Create Project',
  '/trending': 'Discover Titles',
  '/projects': 'Projects',
  '/host-template': 'Host Template',
  '/providers': 'AI Settings',
  '/settings': 'Settings',
  '/studio/config': 'Create Project',
  '/studio/script': 'Script',
  '/studio/scenes': 'Scenes',
  '/studio/prompts': 'Gemini Prompts',
  '/studio/download': 'Download Prompts',
  '/studio/combine': 'Combine Video',
  '/studio/uploads': 'Video Uploads',
  '/studio/timeline': 'Timeline Editor',
  '/studio/export': 'Final MP4 Export',
};

export function AppShell({ children }: { children: ReactNode }) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const { user, signingIn, signInWithGoogle, signOutUser } = useAuth();
  const { activeProject, syncGuestProjectsToCloud } = useStudio();
  const location = useLocation();
  const navigate = useNavigate();

  const breadcrumb = ROUTE_LABELS[location.pathname] || 'Studio';
  const inStudio = location.pathname.startsWith('/studio');

  const handleSignIn = async () => {
    const signedInUser = await signInWithGoogle();
    if (signedInUser) {
      await syncGuestProjectsToCloud();
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#080A12] text-[#F8FAFC] overflow-x-clip">
      {/* Premium Dark Top Navigation Bar */}
      <header className="sticky top-0 z-30 h-16 border-b border-slate-800/80 bg-[#0B0E18]/95 backdrop-blur-md">
        <div className="max-w-[1320px] h-full mx-auto px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="md:hidden text-[#9CA3AF] hover:text-[#F8FAFC] p-1.5 rounded-lg hover:bg-[#15182A] cursor-pointer"
              aria-label="Open menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <Link
              to="/"
              className="font-display text-lg font-bold tracking-tight text-[#F8FAFC] whitespace-nowrap shrink-0 flex items-center gap-2"
            >
              <span className="inline-block w-2.5 h-2.5 rounded-full bg-[#EF4444] shadow-[0_0_10px_#EF4444]" />
              <span>
                KidZoro <span className="text-[#3B82F6]">Creations</span>
              </span>
            </Link>
          </div>

          {/* Primary Desktop Navigation */}
          <nav className="hidden md:flex items-center gap-1" aria-label="Main navigation">
            {TOP_NAV.map((item) => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.to === '/'}
                  className={({ isActive }) =>
                    `inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs sm:text-sm font-medium transition-colors whitespace-nowrap ${
                      isActive
                        ? 'bg-[#15182A] text-[#F8FAFC] border border-[#3B82F6]/50'
                        : item.to === '/create'
                        ? 'bg-[#EF4444] hover:bg-[#DC2626] text-white border border-transparent ml-1 mr-1'
                        : 'text-[#9CA3AF] hover:text-[#F8FAFC] hover:bg-[#15182A]/70 border border-transparent'
                    }`
                  }
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{item.label}</span>
                </NavLink>
              );
            })}
          </nav>

          {/* Right Settings Shortcut & Auth Action */}
          <div className="flex items-center gap-2 shrink-0">
            <NavLink
              to="/settings"
              className={({ isActive }) =>
                `p-2 rounded-lg border transition-colors ${
                  isActive
                    ? 'bg-[#15182A] text-[#F8FAFC] border-[#3B82F6]/50'
                    : 'text-[#9CA3AF] hover:text-[#F8FAFC] hover:bg-[#15182A]/70 border-transparent'
                }`
              }
              title="Studio Settings"
              aria-label="Studio Settings"
            >
              <Settings className="w-4 h-4" />
            </NavLink>
            {user ? (
              <div className="hidden sm:flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-[#15182A] border border-slate-800">
                <span className="text-xs text-[#F8FAFC] max-w-[140px] truncate">
                  {user.displayName || user.email}
                </span>
                <button
                  type="button"
                  onClick={() => void signOutUser()}
                  className="p-1 text-[#9CA3AF] hover:text-[#F8FAFC] rounded hover:bg-slate-800 cursor-pointer"
                  title="Sign out"
                  aria-label="Sign out"
                >
                  <LogOut className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={signingIn}
                onClick={() => void handleSignIn()}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#15182A] hover:bg-slate-800 border border-slate-700/80 text-xs font-medium text-[#F8FAFC] cursor-pointer disabled:opacity-60 whitespace-nowrap"
              >
                <LogIn className="w-3.5 h-3.5" />
                <span>{signingIn ? 'Signing in...' : 'Sign In'}</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="md:hidden fixed inset-0 z-50 flex">
          <div
            className="fixed inset-0 bg-black/75 backdrop-blur-sm"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="relative w-68 max-w-[82vw] h-full bg-[#0B0E18] border-r border-slate-800 flex flex-col p-4 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-800">
              <span className="font-display font-bold text-base">
                KidZoro <span className="text-[#3B82F6]">Creations</span>
              </span>
              <button
                type="button"
                onClick={() => setMobileOpen(false)}
                className="p-1 text-[#9CA3AF] hover:text-[#F8FAFC]"
                aria-label="Close menu"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <nav className="space-y-1">
              {TOP_NAV.map((item) => {
                const Icon = item.icon;
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={item.to === '/'}
                    onClick={() => setMobileOpen(false)}
                    className={({ isActive }) =>
                      `flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium ${
                        isActive
                          ? 'bg-[#15182A] text-[#F8FAFC] border border-[#3B82F6]/40'
                          : 'text-[#9CA3AF] hover:text-[#F8FAFC] hover:bg-[#15182A]/60'
                      }`
                    }
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{item.label}</span>
                  </NavLink>
                );
              })}
            </nav>

            {activeProject && (
              <div className="pt-3 border-t border-slate-800 space-y-1.5">
                <p className="px-3 text-[11px] uppercase tracking-wider text-[#9CA3AF]">
                  Active Project
                </p>
                <p className="px-3 text-xs font-semibold text-[#F8FAFC] truncate">
                  {activeProject.projectName}
                </p>
                {STUDIO_NAV.map((sItem) => {
                  const SIcon = sItem.icon;
                  return (
                    <NavLink
                      key={sItem.to}
                      to={sItem.to}
                      onClick={() => setMobileOpen(false)}
                      className={({ isActive }) =>
                        `flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium ${
                          isActive
                            ? 'bg-[#EF4444]/15 text-[#F8FAFC]'
                            : 'text-[#9CA3AF] hover:text-[#F8FAFC]'
                        }`
                      }
                    >
                      <SIcon className="w-3.5 h-3.5" />
                      <span>{sItem.label}</span>
                    </NavLink>
                  );
                })}
              </div>
            )}

            <div className="mt-auto pt-3 border-t border-slate-800">
              {user ? (
                <button
                  type="button"
                  onClick={() => {
                    setMobileOpen(false);
                    void signOutUser();
                  }}
                  className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-[#15182A] text-xs text-[#F8FAFC]"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Sign Out</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setMobileOpen(false);
                    void handleSignIn();
                  }}
                  className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-[#3B82F6] text-xs font-semibold text-white"
                >
                  <LogIn className="w-3.5 h-3.5" />
                  <span>Sign in with Google</span>
                </button>
              )}
            </div>
          </aside>
        </div>
      )}

      {/* Subtle Context Sub-Header when inside Studio */}
      {inStudio && activeProject && (
        <div className="border-b border-slate-800/60 bg-[#0D111E]">
          <div className="max-w-[1320px] mx-auto px-4 sm:px-6 lg:px-8 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 min-w-0">
              <button
                type="button"
                onClick={() => navigate('/projects')}
                className="text-[#9CA3AF] hover:text-[#F8FAFC] cursor-pointer"
              >
                Projects
              </button>
              <span className="text-slate-600">/</span>
              <span className="font-medium text-[#F8FAFC] truncate">
                {activeProject.projectName}
              </span>
              <span className="text-slate-600">/</span>
              <span className="text-[#3B82F6] whitespace-nowrap">{breadcrumb}</span>
            </div>
            <span className="text-[11px] text-[#9CA3AF] whitespace-nowrap">
              {activeProject.contentTitle}
            </span>
          </div>
        </div>
      )}

      <main className="flex-1 w-full max-w-[1320px] mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
        {children}
      </main>
    </div>
  );
}
