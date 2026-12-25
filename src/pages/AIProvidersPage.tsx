import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Cpu,
  KeyRound,
  RefreshCw,
  ShieldCheck,
  Trash2,
  XCircle,
} from 'lucide-react';
import {
  checkPrimaryRecoveryApi,
  fetchProvidersOverview,
  removeTemporaryProviderApi,
  saveProvidersSettings,
  testProviderApi,
  type ProvidersOverviewResponse,
  type ProviderTestResult,
} from '../lib/api.ts';
import { TempProviderModal } from '../components/TempProviderModal.tsx';
import { useStudio } from '../context/StudioContext.tsx';
import type { AIProviderId, AITaskType } from '../../shared/types.ts';

const TASK_LABELS: Array<{ id: AITaskType; label: string; description: string }> = [
  {
    id: 'script_generation',
    label: 'Script Generation',
    description: 'Drafts the initial 2–3 minute review script.',
  },
  {
    id: 'script_modification',
    label: 'Conversational Script Editing',
    description: 'Targeted edits from natural-language instructions.',
  },
  {
    id: 'script_improvement',
    label: 'Script Refinement',
    description: 'Shorten, expand, or polish wording.',
  },
  {
    id: 'scene_breakdown',
    label: '10-Second Scene Splitting',
    description: 'Breaks approved scripts into 12, 15, or 18 scenes.',
  },
  {
    id: 'video_prompt_generation',
    label: 'Video Prompt Regeneration',
    description: 'Rewrites standalone Gemini video prompts.',
  },
];

const HEALTH_STYLE: Record<string, { text: string; label: string }> = {
  healthy: { text: 'text-emerald-400', label: 'Healthy' },
  degraded: { text: 'text-amber-300', label: 'Degraded' },
  cooldown: { text: 'text-amber-400', label: 'Cooling Down' },
  disabled: { text: 'text-[#9CA3AF]', label: 'Disabled' },
  unconfigured: { text: 'text-[#9CA3AF]', label: 'Key Not Set' },
};

export function AIProvidersPage() {
  const { pushToast } = useStudio();
  const [data, setData] = useState<ProvidersOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testingId, setTestingId] = useState<AIProviderId | null>(null);
  const [tempModalOpen, setTempModalOpen] = useState(false);
  const [checkingPrimary, setCheckingPrimary] = useState(false);
  const [removingTemp, setRemovingTemp] = useState(false);
  const [testResults, setTestResults] = useState<Partial<Record<AIProviderId, ProviderTestResult>>>(
    {}
  );

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchProvidersOverview();
      setData(res);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Unable to load AI providers.', 'error');
    } finally {
      setLoading(false);
    }
  }, [pushToast]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const onUpdated = (evt: Event) => {
      const custom = evt as CustomEvent<ProvidersOverviewResponse>;
      if (custom.detail) {
        setData(custom.detail);
      } else {
        void load();
      }
    };
    window.addEventListener('kidzoro:provider-updated', onUpdated);
    return () => window.removeEventListener('kidzoro:provider-updated', onUpdated);
  }, [load]);

  const applyPatch = async (patch: Parameters<typeof saveProvidersSettings>[0]) => {
    setSaving(true);
    try {
      const res = await saveProvidersSettings(patch);
      setData(res);
      pushToast('AI provider routing updated.', 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Unable to update settings.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleMovePriority = async (index: number, delta: -1 | 1) => {
    if (!data) return;
    const next = [...data.settings.priority];
    const target = index + delta;
    if (target < 0 || target >= next.length) return;
    const [moved] = next.splice(index, 1);
    next.splice(target, 0, moved);
    await applyPatch({ priority: next });
  };

  const handleTest = async (id: AIProviderId) => {
    setTestingId(id);
    try {
      const res = await testProviderApi(id);
      setTestResults((prev) => ({ ...prev, [id]: res.result }));
      setData(res.overview);
      pushToast(res.result.message, res.result.ok ? 'success' : 'error');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Connection test failed.', 'error');
    } finally {
      setTestingId(null);
    }
  };

  const handleRemoveTemp = async () => {
    setRemovingTemp(true);
    try {
      const res = await removeTemporaryProviderApi();
      setData(res.overview);
      pushToast('Temporary session API key removed.', 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Unable to remove temporary key.', 'error');
    } finally {
      setRemovingTemp(false);
    }
  };

  const handleCheckPrimary = async () => {
    setCheckingPrimary(true);
    try {
      const res = await checkPrimaryRecoveryApi();
      setData(res.overview);
      pushToast(
        res.result.switchedBack
          ? 'Primary provider is healthy again and reactivated.'
          : res.result.message,
        res.result.ok ? 'success' : 'error'
      );
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Primary provider check failed.', 'error');
    } finally {
      setCheckingPrimary(false);
    }
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#F8FAFC]">
            AI Providers
          </h1>
          <p className="text-xs sm:text-sm text-[#9CA3AF] mt-1 max-w-2xl">
            Manage primary routing, fallback priority, model selection, and live connection health
            across Google Gemini, OpenAI, and Anthropic Claude.
          </p>
        </div>

        <button
          type="button"
          disabled={loading}
          onClick={() => void load()}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#15182A] hover:bg-slate-800 border border-slate-700/80 text-xs text-[#F8FAFC] cursor-pointer whitespace-nowrap"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh Health</span>
        </button>
      </div>

      {/* Key Security Notice */}
      <div className="rounded-xl bg-[#101322] border border-slate-800/80 px-4 py-3.5 flex items-start gap-3">
        <ShieldCheck className="w-4 h-4 text-[#3B82F6] shrink-0 mt-0.5" />
        <p className="text-xs text-[#9CA3AF] leading-relaxed">
          Primary API keys (<code className="text-[#F8FAFC]">GEMINI_API_KEY</code>,{' '}
          <code className="text-[#F8FAFC]">OPENAI_API_KEY</code>,{' '}
          <code className="text-[#F8FAFC]">ANTHROPIC_API_KEY</code>) are managed securely on the
          server in <strong className="text-[#F8FAFC]">Settings &gt; Secrets</strong>. If your
          primary quota is exhausted, an optional temporary key is stored only in isolated backend
          session memory—never in browser storage, database records, or logs—and clears on removal,
          expiry, or server restart.
        </p>
      </div>

      {loading && !data ? (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-56 rounded-xl bg-[#15182A] border border-slate-800 animate-pulse" />
          ))}
        </div>
      ) : data ? (
        <>
          {/* Current Active Provider & Temporary Session Key */}
          <section className="rounded-xl bg-[#15182A]/90 border border-slate-800/80 p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="space-y-1">
                <p className="text-[11px] font-mono uppercase tracking-wider text-[#9CA3AF]">
                  Current Active Provider
                </p>
                <div className="flex flex-wrap items-center gap-2.5">
                  <h2 className="font-display text-lg font-bold text-[#F8FAFC]">
                    {data.activeProvider?.name || 'Google Gemini'}
                  </h2>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[11px] font-medium border ${
                      data.activeProvider?.source === 'temporary'
                        ? 'bg-amber-500/15 border-amber-500/40 text-amber-200'
                        : 'bg-[#8B5CF6]/15 border-[#8B5CF6]/40 text-violet-200'
                    }`}
                  >
                    {data.activeProvider?.source === 'temporary'
                      ? 'Temporary Session'
                      : 'Primary Server'}
                  </span>
                </div>
                <p className="text-xs text-[#9CA3AF]">
                  Active model:{' '}
                  <code className="text-[#F8FAFC]">{data.activeProvider?.model || 'default'}</code>
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={checkingPrimary}
                  onClick={() => void handleCheckPrimary()}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#101322] hover:bg-slate-800 border border-slate-700/80 text-xs font-medium text-[#F8FAFC] cursor-pointer disabled:opacity-45"
                >
                  <Activity className="w-3.5 h-3.5" />
                  <span>{checkingPrimary ? 'Checking...' : 'Check Primary Gemini'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setTempModalOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#8B5CF6] hover:bg-violet-500 text-xs font-semibold text-white cursor-pointer"
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  <span>
                    {data.temporaryProvider ? 'Replace Temporary Key' : 'Configure Temporary Key'}
                  </span>
                </button>
              </div>
            </div>

            {(() => {
              const primaryInfo = data.providers.find(
                (p) => p.id === data.settings.primaryProvider
              );
              const primaryStyle = primaryInfo
                ? HEALTH_STYLE[primaryInfo.health] || HEALTH_STYLE.unconfigured
                : HEALTH_STYLE.unconfigured;

              return (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2 border-t border-slate-800/70">
                  <div className="rounded-lg bg-[#101322] border border-slate-800/80 p-3.5 space-y-1">
                    <p className="text-[11px] font-medium text-[#9CA3AF]">Primary Provider Status</p>
                    <p className="text-xs font-semibold text-[#F8FAFC]">
                      {primaryInfo?.name || 'Google Gemini'}{' '}
                      <span className={`font-normal ${primaryStyle.text}`}>
                        ({primaryStyle.label})
                      </span>
                    </p>
                    <p className="text-[11px] text-[#9CA3AF]">
                      {primaryInfo?.configured
                        ? `Env key configured · Model: ${primaryInfo.model}`
                        : 'Server API key not configured in Secrets.'}
                    </p>
                  </div>

                  <div className="rounded-lg bg-[#101322] border border-slate-800/80 p-3.5 flex items-start justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <p className="text-[11px] font-medium text-[#9CA3AF]">
                        Temporary Session Provider
                      </p>
                      {data.temporaryProvider ? (
                        <>
                          <p className="text-xs font-semibold text-[#F8FAFC]">
                            {data.temporaryProvider.providerName}{' '}
                            <span
                              className={`font-normal ${
                                data.temporaryProvider.active ? 'text-emerald-400' : 'text-amber-300'
                              }`}
                            >
                              ({data.temporaryProvider.active ? 'Active' : 'Inactive'})
                            </span>
                          </p>
                          <p className="text-[11px] text-[#9CA3AF] truncate">
                            Key: •••••••• · Model: {data.temporaryProvider.model}
                          </p>
                          <p className="text-[11px] text-[#9CA3AF]">
                            Expires: {new Date(data.temporaryProvider.expiresAt).toLocaleTimeString()}
                          </p>
                        </>
                      ) : (
                        <>
                          <p className="text-xs text-[#F8FAFC]">None configured for this session</p>
                          <p className="text-[11px] text-[#9CA3AF]">
                            Optional fallback key if your primary quota runs out.
                          </p>
                        </>
                      )}
                    </div>

                    {data.temporaryProvider && (
                      <button
                        type="button"
                        disabled={removingTemp}
                        onClick={() => void handleRemoveTemp()}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 text-[11px] font-medium text-rose-200 cursor-pointer shrink-0 disabled:opacity-45"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>{removingTemp ? 'Removing...' : 'Remove Temporary Key'}</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })()}
          </section>

          {/* Real Session Usage Summary */}
          <section className="grid grid-cols-2 sm:grid-cols-4 gap-4 rounded-xl bg-[#101322] border border-slate-800/80 p-5">
            <div>
              <p className="text-xs text-[#9CA3AF]">Requests (Session)</p>
              <p className="font-display text-2xl font-bold text-[#F8FAFC] tabular-nums mt-0.5">
                {data.usage.totalRequests}
              </p>
            </div>
            <div>
              <p className="text-xs text-[#9CA3AF]">Succeeded</p>
              <p className="font-display text-2xl font-bold text-emerald-400 tabular-nums mt-0.5">
                {data.usage.totalSuccesses}
              </p>
            </div>
            <div>
              <p className="text-xs text-[#9CA3AF]">Failed Attempts</p>
              <p className="font-display text-2xl font-bold text-[#F8FAFC] tabular-nums mt-0.5">
                {data.usage.totalFailures}
              </p>
            </div>
            <div>
              <p className="text-xs text-[#9CA3AF]">Fallbacks Triggered</p>
              <p className="font-display text-2xl font-bold text-[#8B5CF6] tabular-nums mt-0.5">
                {data.usage.totalFallbacks}
              </p>
            </div>
          </section>

          {/* Auto-Fallback & Primary Controls */}
          <section className="rounded-xl bg-[#15182A]/90 border border-slate-800/80 p-5 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <Cpu className="w-5 h-5 text-[#8B5CF6]" />
              <div>
                <p className="text-sm font-semibold text-[#F8FAFC]">Automatic Provider Fallback</p>
                <p className="text-xs text-[#9CA3AF]">
                  Automatically route to the next healthy provider when a quota, auth, or timeout
                  error occurs.
                </p>
              </div>
            </div>

            <label className="inline-flex items-center gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                disabled={saving}
                checked={data.settings.autoFallback}
                onChange={(e) => void applyPatch({ autoFallback: e.target.checked })}
                className="w-4 h-4 accent-[#8B5CF6]"
              />
              <span className="text-xs font-medium text-[#F8FAFC]">
                {data.settings.autoFallback ? 'Enabled' : 'Disabled'}
              </span>
            </label>
          </section>

          {/* Provider Cards in Priority Order */}
          <section className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {data.providers.map((p, idx) => {
              const style = HEALTH_STYLE[p.health] || HEALTH_STYLE.unconfigured;
              const isPrimary = data.settings.primaryProvider === p.id;
              const testRes = testResults[p.id];

              return (
                <article
                  key={p.id}
                  className={`rounded-xl bg-[#15182A]/90 border p-5 flex flex-col gap-4 ${
                    isPrimary ? 'border-[#8B5CF6]/70' : 'border-slate-800/80'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="text-[11px] font-mono text-[#9CA3AF] tabular-nums">
                        PRIORITY #{p.priority}
                      </p>
                      <h2 className="font-display text-lg font-bold text-[#F8FAFC] mt-0.5">
                        {p.name}
                      </h2>
                      <p className={`text-xs font-medium mt-0.5 ${style.text}`}>{style.label}</p>
                    </div>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={saving || idx === 0}
                        onClick={() => void handleMovePriority(idx, -1)}
                        className="p-1.5 rounded bg-[#101322] text-[#9CA3AF] hover:text-[#F8FAFC] disabled:opacity-30 cursor-pointer"
                        aria-label="Move priority up"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={saving || idx === data.providers.length - 1}
                        onClick={() => void handleMovePriority(idx, 1)}
                        className="p-1.5 rounded bg-[#101322] text-[#9CA3AF] hover:text-[#F8FAFC] disabled:opacity-30 cursor-pointer"
                        aria-label="Move priority down"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  <div className="text-xs text-[#9CA3AF] space-y-1">
                    <p>
                      Secret:{' '}
                      <code className="text-[#F8FAFC]">{p.envVarName}</code> —{' '}
                      <span className={p.configured ? 'text-emerald-400' : 'text-amber-300'}>
                        {p.configured ? 'Configured' : 'Missing'}
                      </span>
                    </p>
                    <p className="tabular-nums">
                      Calls: {p.requests} · OK: {p.successes} · Errors: {p.failures}
                    </p>
                  </div>

                  <label className="block space-y-1.5">
                    <span className="text-[11px] text-[#9CA3AF]">Model</span>
                    <select
                      disabled={saving}
                      value={p.model}
                      onChange={(e) =>
                        void applyPatch({
                          providers: {
                            ...data.settings.providers,
                            [p.id]: { enabled: p.enabled, model: e.target.value },
                          },
                        })
                      }
                      className="w-full px-3 py-2 rounded-lg bg-[#101322] border border-slate-700/80 text-xs text-[#F8FAFC]"
                    >
                      {p.availableModels.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                  </label>

                  <div className="flex items-center justify-between gap-2 text-xs">
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        disabled={saving}
                        checked={p.enabled}
                        onChange={(e) =>
                          void applyPatch({
                            providers: {
                              ...data.settings.providers,
                              [p.id]: { enabled: e.target.checked, model: p.model },
                            },
                          })
                        }
                        className="w-3.5 h-3.5 accent-[#8B5CF6]"
                      />
                      <span className="text-[#F8FAFC]">Enabled</span>
                    </label>

                    <button
                      type="button"
                      disabled={saving || isPrimary}
                      onClick={() => void applyPatch({ primaryProvider: p.id })}
                      className="text-xs text-[#8B5CF6] hover:text-violet-300 disabled:text-[#9CA3AF] cursor-pointer"
                    >
                      {isPrimary ? 'Primary Provider' : 'Set as Primary'}
                    </button>
                  </div>

                  <button
                    type="button"
                    disabled={testingId === p.id || !p.configured}
                    onClick={() => void handleTest(p.id)}
                    className="w-full inline-flex items-center justify-center gap-2 py-2 rounded-lg bg-[#101322] hover:bg-slate-800 border border-slate-700/80 text-xs font-medium text-[#F8FAFC] cursor-pointer disabled:opacity-45"
                  >
                    <Activity className="w-3.5 h-3.5" />
                    <span>{testingId === p.id ? 'Testing...' : 'Test Connection'}</span>
                  </button>

                  {testRes && (
                    <div
                      className={`text-[11px] flex items-start gap-1.5 leading-snug ${
                        testRes.ok ? 'text-emerald-300' : 'text-rose-300'
                      }`}
                    >
                      {testRes.ok ? (
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      ) : (
                        <XCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      )}
                      <span>{testRes.message}</span>
                    </div>
                  )}

                  {p.lastError && !testRes && (
                    <p className="text-[11px] text-amber-300/90 line-clamp-2">
                      Last error ({p.lastErrorClass || 'error'}): {p.lastError}
                    </p>
                  )}
                </article>
              );
            })}
          </section>

          {/* Task-level routing */}
          <section className="rounded-xl bg-[#15182A]/90 border border-slate-800/80 p-6 space-y-4">
            <div>
              <h2 className="font-display text-lg font-semibold text-[#F8FAFC]">
                Task-Level Provider Routing
              </h2>
              <p className="text-xs text-[#9CA3AF] mt-0.5">
                Assign a specific provider per workflow task, or leave on Auto to follow priority
                order.
              </p>
            </div>

            <div className="divide-y divide-slate-800/70">
              {TASK_LABELS.map((task) => (
                <div
                  key={task.id}
                  className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div>
                    <p className="text-sm font-medium text-[#F8FAFC]">{task.label}</p>
                    <p className="text-xs text-[#9CA3AF]">{task.description}</p>
                  </div>
                  <select
                    disabled={saving}
                    value={data.settings.taskProviders[task.id]}
                    onChange={(e) =>
                      void applyPatch({
                        taskProviders: {
                          ...data.settings.taskProviders,
                          [task.id]: e.target.value as AIProviderId | 'auto',
                        },
                      })
                    }
                    className="w-full sm:w-52 px-3 py-2 rounded-lg bg-[#101322] border border-slate-700/80 text-xs text-[#F8FAFC]"
                  >
                    <option value="auto">Auto (Priority Order)</option>
                    <option value="gemini">Google Gemini</option>
                    <option value="openai">OpenAI</option>
                    <option value="claude">Anthropic Claude</option>
                  </select>
                </div>
              ))}
            </div>
          </section>
        </>
      ) : null}

      <TempProviderModal
        open={tempModalOpen}
        onClose={() => setTempModalOpen(false)}
        onConfigured={(overview) => {
          setData(overview);
          pushToast('Temporary session AI provider activated.', 'success');
        }}
      />
    </div>
  );
}
