import { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  KeyRound,
  ShieldCheck,
  X,
  XCircle,
} from 'lucide-react';
import {
  QUOTA_FALLBACK_EVENT,
  saveTemporaryProviderApi,
  testTemporaryProviderApi,
  type ProvidersOverviewResponse,
  type ProviderTestResult,
} from '../lib/api.ts';
import type { AIProviderId } from '../../shared/types.ts';

const QUOTA_FALLBACK_COPY =
  'Your primary AI provider has reached its usage limit. Select an alternative AI provider to continue.';

const PROVIDER_OPTIONS: Array<{
  id: AIProviderId;
  name: string;
  placeholder: string;
  models: Array<{ id: string; label: string }>;
}> = [
  {
    id: 'gemini',
    name: 'Google Gemini',
    placeholder: 'AIza...',
    models: [
      { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash Lite (Fast, Higher Quota)' },
      { id: 'gemini-helium', label: 'Gemini Helium (Default)' },
      { id: 'gemini-4-neon', label: 'Gemini 4 Neon (Advanced)' },
    ],
  },
  {
    id: 'openai',
    name: 'OpenAI',
    placeholder: 'sk-...',
    models: [
      { id: 'gpt-4o-mini', label: 'GPT-4o Mini' },
      { id: 'gpt-4o', label: 'GPT-4o' },
      { id: 'gpt-4.1-mini', label: 'GPT-4.1 Mini' },
    ],
  },
  {
    id: 'claude',
    name: 'Anthropic Claude',
    placeholder: 'sk-ant-...',
    models: [
      { id: 'claude-3-5-sonnet-latest', label: 'Claude 3.5 Sonnet' },
      { id: 'claude-3-5-haiku-latest', label: 'Claude 3.5 Haiku' },
    ],
  },
];

export interface TempProviderModalProps {
  /** Controlled open state (used from AI Settings page). */
  open?: boolean;
  /** Optional custom heading when opened manually. */
  title?: string;
  /** Optional custom description when opened manually. */
  description?: string;
  /** Listen globally to quota-exceeded events (used by the root app shell). */
  listenForQuotaEvents?: boolean;
  onClose?: () => void;
  onConfigured?: (overview: ProvidersOverviewResponse) => void;
}

export function TempProviderModal({
  open: controlledOpen,
  title,
  description,
  listenForQuotaEvents = false,
  onClose,
  onConfigured,
}: TempProviderModalProps) {
  const [eventOpen, setEventOpen] = useState(false);
  const [eventDetail, setEventDetail] = useState<{ message?: string; errorClass?: string } | null>(
    null
  );

  const [provider, setProvider] = useState<AIProviderId>('gemini');
  const [model, setModel] = useState<string>(PROVIDER_OPTIONS[0].models[0].id);
  const [apiKey, setApiKey] = useState('');
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testResult, setTestResult] = useState<ProviderTestResult | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedOk, setSavedOk] = useState(false);

  const isOpen = Boolean(controlledOpen || eventOpen);
  const currentOption =
    PROVIDER_OPTIONS.find((opt) => opt.id === provider) || PROVIDER_OPTIONS[0];

  const resetSensitiveState = () => {
    setApiKey('');
    setTestResult(null);
    setSaveError(null);
    setSavedOk(false);
  };

  const handleClose = () => {
    resetSensitiveState();
    setEventOpen(false);
    setEventDetail(null);
    onClose?.();
  };

  useEffect(() => {
    if (!listenForQuotaEvents) return;
    const onQuotaExceeded = (evt: Event) => {
      const custom = evt as CustomEvent<{ message?: string; errorClass?: string }>;
      setEventDetail(custom.detail || null);
      resetSensitiveState();
      setEventOpen(true);
    };
    window.addEventListener(QUOTA_FALLBACK_EVENT, onQuotaExceeded);
    return () => window.removeEventListener(QUOTA_FALLBACK_EVENT, onQuotaExceeded);
  }, [listenForQuotaEvents]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (evt: KeyboardEvent) => {
      if (evt.key === 'Escape' && !testing && !saving) {
        handleClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  if (!isOpen) return null;

  const handleProviderChange = (nextId: AIProviderId) => {
    setProvider(nextId);
    const nextOption = PROVIDER_OPTIONS.find((opt) => opt.id === nextId) || PROVIDER_OPTIONS[0];
    setModel(nextOption.models[0].id);
    setTestResult(null);
    setSaveError(null);
    setSavedOk(false);
  };

  const trimmedKey = apiKey.trim();

  const handleTest = async () => {
    if (!trimmedKey) {
      setSaveError('Enter an API key before testing the connection.');
      return;
    }
    setTesting(true);
    setSaveError(null);
    setTestResult(null);
    try {
      const res = await testTemporaryProviderApi({
        provider,
        apiKey: trimmedKey,
        model,
      });
      setTestResult(res.result);
    } catch (err) {
      setTestResult({
        ok: false,
        latencyMs: 0,
        model,
        message: err instanceof Error ? err.message : 'Unable to test this API key.',
      });
    } finally {
      setTesting(false);
    }
  };

  const handleUseProvider = async () => {
    if (!trimmedKey) {
      setSaveError('Enter an API key to continue with this provider.');
      return;
    }
    setSaving(true);
    setSaveError(null);
    try {
      const res = await saveTemporaryProviderApi({
        provider,
        apiKey: trimmedKey,
        model,
        activate: true,
      });
      setApiKey('');
      setSavedOk(true);
      onConfigured?.(res.overview);
      window.dispatchEvent(new CustomEvent('kidzoro:provider-updated', { detail: res.overview }));
      setTimeout(() => {
        handleClose();
      }, 450);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Unable to save temporary provider key.');
    } finally {
      setSaving(false);
    }
  };

  const isQuotaMode = eventOpen && !controlledOpen;
  const heading = isQuotaMode
    ? 'AI Provider Quota Reached'
    : title || 'Use Temporary AI Provider';
  const bodyCopy = isQuotaMode
    ? QUOTA_FALLBACK_COPY
    : description ||
      'Configure an alternative AI provider for this session only. Your temporary key stays in backend session memory and expires automatically.';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="temp-provider-modal-title"
    >
      <div className="w-full max-w-lg rounded-2xl bg-[#15182A] border border-slate-700/80 shadow-2xl overflow-hidden">
        <div className="flex items-start justify-between gap-3 px-6 py-5 border-b border-slate-800/80">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-lg bg-[#8B5CF6]/15 border border-[#8B5CF6]/40 flex items-center justify-center shrink-0 mt-0.5">
              {isQuotaMode ? (
                <AlertTriangle className="w-4 h-4 text-amber-300" />
              ) : (
                <KeyRound className="w-4 h-4 text-[#8B5CF6]" />
              )}
            </div>
            <div>
              <h2
                id="temp-provider-modal-title"
                className="font-display text-lg font-bold text-[#F8FAFC]"
              >
                {heading}
              </h2>
              <p className="text-xs text-[#9CA3AF] mt-1 leading-relaxed">{bodyCopy}</p>
            </div>
          </div>

          <button
            type="button"
            disabled={testing || saving}
            onClick={handleClose}
            aria-label="Close modal"
            className="p-1.5 rounded-lg text-[#9CA3AF] hover:text-[#F8FAFC] hover:bg-slate-800/80 cursor-pointer disabled:opacity-40"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleUseProvider();
          }}
          className="px-6 py-5 space-y-4"
        >
          {isQuotaMode && eventDetail?.errorClass && (
            <div className="rounded-lg bg-amber-500/10 border border-amber-500/30 px-3.5 py-2.5 text-[11px] text-amber-200 leading-relaxed">
              Error class: <span className="font-mono font-semibold">{eventDetail.errorClass}</span>
              . Your project draft is safely preserved.
            </div>
          )}

          <div className="space-y-1.5">
            <label htmlFor="temp-provider-select" className="block text-xs font-medium text-[#F8FAFC]">
              Alternative Provider
            </label>
            <select
              id="temp-provider-select"
              disabled={testing || saving}
              value={provider}
              onChange={(e) => handleProviderChange(e.target.value as AIProviderId)}
              className="w-full px-3 py-2.5 rounded-lg bg-[#101322] border border-slate-700/80 text-xs text-[#F8FAFC] focus:outline-none focus:border-[#8B5CF6]"
            >
              {PROVIDER_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.name}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="temp-model-select" className="block text-xs font-medium text-[#F8FAFC]">
              Model
            </label>
            <select
              id="temp-model-select"
              disabled={testing || saving}
              value={model}
              onChange={(e) => {
                setModel(e.target.value);
                setTestResult(null);
              }}
              className="w-full px-3 py-2.5 rounded-lg bg-[#101322] border border-slate-700/80 text-xs text-[#F8FAFC] focus:outline-none focus:border-[#8B5CF6]"
            >
              {currentOption.models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="temp-api-key" className="block text-xs font-medium text-[#F8FAFC]">
              Temporary API Key
            </label>
            <input
              id="temp-api-key"
              type="password"
              name="temporary-provider-key"
              autoComplete="off"
              spellCheck={false}
              disabled={testing || saving}
              value={apiKey}
              onChange={(e) => {
                setApiKey(e.target.value);
                setSaveError(null);
                setTestResult(null);
              }}
              placeholder={currentOption.placeholder}
              className="w-full px-3 py-2.5 rounded-lg bg-[#101322] border border-slate-700/80 text-xs text-[#F8FAFC] placeholder:text-slate-500 font-mono focus:outline-none focus:border-[#8B5CF6]"
            />
          </div>

          <div className="rounded-lg bg-[#101322] border border-slate-800/80 px-3.5 py-2.5 flex items-start gap-2.5">
            <ShieldCheck className="w-3.5 h-3.5 text-[#3B82F6] shrink-0 mt-0.5" />
            <p className="text-[11px] text-[#9CA3AF] leading-relaxed">
              Sent directly to the server and kept only in isolated session memory (never saved to
              browser storage, database, or logs). Automatically clears after 2 hours, on removal,
              or on server restart.
            </p>
          </div>

          {testResult && (
            <div
              className={`rounded-lg px-3.5 py-2.5 border text-xs flex items-start gap-2 leading-relaxed ${
                testResult.ok
                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200'
                  : 'bg-rose-500/10 border-rose-500/30 text-rose-200'
              }`}
            >
              {testResult.ok ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-400" />
              ) : (
                <XCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
              )}
              <span>{testResult.message}</span>
            </div>
          )}

          {saveError && (
            <div className="rounded-lg px-3.5 py-2.5 border bg-rose-500/10 border-rose-500/30 text-xs text-rose-200 flex items-start gap-2 leading-relaxed">
              <XCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
              <span>{saveError}</span>
            </div>
          )}

          {savedOk && (
            <div className="rounded-lg px-3.5 py-2.5 border bg-emerald-500/10 border-emerald-500/30 text-xs text-emerald-200 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
              <span>Temporary provider activated for this session.</span>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2">
            <button
              type="button"
              disabled={testing || saving}
              onClick={handleClose}
              className="px-3.5 py-2 rounded-lg bg-[#101322] hover:bg-slate-800 border border-slate-700/80 text-xs font-medium text-[#F8FAFC] cursor-pointer disabled:opacity-45"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={testing || saving || !trimmedKey}
              onClick={() => void handleTest()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#101322] hover:bg-slate-800 border border-slate-700/80 text-xs font-medium text-[#F8FAFC] cursor-pointer disabled:opacity-45"
            >
              <Activity className="w-3.5 h-3.5" />
              <span>{testing ? 'Testing...' : 'Test Connection'}</span>
            </button>
            <button
              type="submit"
              disabled={testing || saving || !trimmedKey}
              className="px-4 py-2 rounded-lg bg-[#8B5CF6] hover:bg-violet-500 text-xs font-semibold text-white cursor-pointer disabled:opacity-45"
            >
              {saving ? 'Activating...' : 'Use This Provider'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
