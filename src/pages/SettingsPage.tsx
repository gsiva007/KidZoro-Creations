import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Cpu,
  Download,
  HardDrive,
  ImagePlus,
  Lock,
  RefreshCw,
  RotateCcw,
  Save,
  Trash2,
  UserCheck,
} from 'lucide-react';
import { useStudio, type PresenterPhotoSummary } from '../context/StudioContext.tsx';
import { formatBytes, isSupportedImageFile, videoStorage } from '../lib/storage.ts';
import { ConfirmModal } from '../components/ConfirmModal.tsx';
import {
  MAX_PRESENTER_PHOTOS,
  type AspectRatio,
  type PresenterPosition,
  type PresenterProfileConfig,
  type ScriptLanguage,
  type ScriptStyle,
  type UserPreferences,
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

async function downloadPresenterPhoto(photo: PresenterPhotoSummary) {
  let blob: Blob | null = null;
  const stored = await videoStorage.getMedia(photo.key).catch(() => null);
  if (stored?.blob) {
    blob = stored.blob;
  } else if (photo.assetUrl) {
    const res = await fetch(photo.assetUrl).catch(() => null);
    if (res?.ok) blob = await res.blob();
  }
  if (!blob) return;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = photo.fileName || 'kidzoro-presenter.webp';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function SettingsPage() {
  const {
    preferences,
    savePreferences,
    systemStatus,
    presenterPhotos,
    presenterProfile,
    savePresenterProfile,
    resetPresenterProfile,
    uploadPresenterPhoto,
    replacePresenterPhoto,
    deletePresenterPhoto,
    restoreDefaultPresenterPhotos,
    pushToast,
  } = useStudio();
  const [form, setForm] = useState<UserPreferences>(preferences);
  const [profileForm, setProfileForm] = useState<PresenterProfileConfig>(presenterProfile);
  const [usage, setUsage] = useState({ totalBytes: 0, clipCount: 0, exportCount: 0 });
  const [confirmClear, setConfirmClear] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [replacingKey, setReplacingKey] = useState<string | null>(null);

  useEffect(() => {
    setForm(preferences);
  }, [preferences]);

  useEffect(() => {
    setProfileForm(presenterProfile);
  }, [presenterProfile]);

  const loadStorage = async () => {
    const info = await videoStorage.getTotalUsage().catch(() => ({
      totalBytes: 0,
      clipCount: 0,
      exportCount: 0,
    }));
    setUsage(info);
  };

  useEffect(() => {
    void loadStorage();
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    await savePreferences(form);
  };

  const handleSaveProfile = (e: React.FormEvent) => {
    e.preventDefault();
    savePresenterProfile(profileForm);
  };

  const handlePhotoUpload = async (file: File | undefined) => {
    if (!file) return;
    if (!isSupportedImageFile(file)) {
      pushToast('Please upload a JPG, PNG, or WebP reference image.', 'error');
      return;
    }
    setUploadingPhoto(true);
    try {
      await uploadPresenterPhoto(file);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Unable to save reference photo.', 'error');
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handlePhotoReplace = async (targetKey: string, file: File | undefined) => {
    if (!file) return;
    if (!isSupportedImageFile(file)) {
      pushToast('Please upload a JPG, PNG, or WebP reference image.', 'error');
      return;
    }
    setReplacingKey(targetKey);
    try {
      await replacePresenterPhoto(targetKey, file);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Unable to replace reference photo.', 'error');
    } finally {
      setReplacingKey(null);
    }
  };

  return (
    <div className="space-y-8 max-w-4xl">
      <div>
        <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#F8FAFC]">Settings</h1>
        <p className="text-xs sm:text-sm text-[#9CA3AF] mt-1">
          Configure your permanent presenter identity once, set default production rules, and manage
          local storage.
        </p>
      </div>

      {/* Permanent Presenter Character Identity Lock & Reference Photos */}
      <div className="rounded-xl bg-[#15182A]/90 border border-[#8B5CF6]/35 p-6 space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <UserCheck className="w-5 h-5 text-[#8B5CF6] shrink-0 mt-0.5" />
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="font-display text-lg font-semibold text-[#F8FAFC]">
                  {profileForm.name} — Default Presenter Template
                </h2>
                {presenterPhotos.length > 0 ? (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/35 text-[10px] font-medium text-emerald-300">
                    <Lock className="w-2.5 h-2.5" />
                    Auto-Applied · {presenterPhotos.length} Ref Photo{presenterPhotos.length === 1 ? '' : 's'}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-500/35 text-[10px] font-medium text-amber-300">
                    <AlertTriangle className="w-2.5 h-2.5" />
                    Setup Reminder · No Reference Photos
                  </span>
                )}
              </div>
              <p className="text-xs text-[#9CA3AF] mt-1 max-w-2xl leading-relaxed">
                Configured once and automatically injected into every presenter-led prompt across all
                new creations. Text descriptions alone cannot guarantee exact facial likeness —
                attach your approved reference photos below when generating clips in Gemini.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => void restoreDefaultPresenterPhotos()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#101322] hover:bg-slate-800 border border-slate-700 text-xs text-[#F8FAFC] cursor-pointer whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Restore Brand Kit</span>
            </button>
            <label
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold whitespace-nowrap ${
                presenterPhotos.length >= MAX_PRESENTER_PHOTOS
                  ? 'bg-slate-800 text-[#9CA3AF] cursor-not-allowed'
                  : 'bg-[#8B5CF6] hover:bg-[#7C3AED] text-white cursor-pointer'
              }`}
            >
              <ImagePlus className="w-3.5 h-3.5" />
              <span>
                {uploadingPhoto
                  ? 'Saving...'
                  : presenterPhotos.length >= MAX_PRESENTER_PHOTOS
                  ? `Max ${MAX_PRESENTER_PHOTOS} Photos`
                  : 'Add Photo'}
              </span>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
                disabled={uploadingPhoto || presenterPhotos.length >= MAX_PRESENTER_PHOTOS}
                onChange={(e) => {
                  void handlePhotoUpload(e.target.files?.[0]);
                  e.target.value = '';
                }}
                className="sr-only"
              />
            </label>
          </div>
        </div>

        {/* Approved Reference Photos Grid */}
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-medium text-[#F8FAFC]">
              Approved Reference Photographs ({presenterPhotos.length} / {MAX_PRESENTER_PHOTOS})
            </span>
            <span className="text-[11px] text-[#9CA3AF]">
              Persisted in IndexedDB · Never cleared by video cache reset
            </span>
          </div>

          {presenterPhotos.length === 0 ? (
            <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-4 flex items-start gap-3 text-xs text-amber-100">
              <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="font-semibold text-amber-200">
                  One-time setup reminder: Character identity is not locked yet
                </p>
                <p className="text-amber-100/80 leading-relaxed">
                  Text descriptions alone cannot guarantee exact facial likeness in Gemini video generation.
                  Upload 1–4 approved reference photos (or click &ldquo;Restore Brand Kit&rdquo;) once here — they stay saved
                  in IndexedDB and automatically link to every future presenter-led review.
                </p>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3">
              {presenterPhotos.map((photo, idx) => (
                <div
                  key={photo.key}
                  className="rounded-lg overflow-hidden border border-slate-700/80 bg-[#101322] flex flex-col"
                >
                  <img
                    src={photo.thumbnailDataUrl}
                    alt={photo.label || photo.fileName}
                    className="w-full aspect-square object-cover"
                  />
                  <div className="p-2.5 space-y-2 bg-[#080A12]/95 flex-1 flex flex-col justify-between">
                    <span className="text-[11px] text-[#F8FAFC] font-medium flex items-center gap-1 leading-tight">
                      {idx === 0 && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />}
                      <span className="truncate">{idx === 0 ? `Primary · ${photo.label}` : photo.label}</span>
                    </span>
                    <div className="flex items-center justify-between gap-1 pt-1 border-t border-slate-800/80">
                      <div className="flex items-center gap-1">
                        <label
                          className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#15182A] hover:bg-slate-800 border border-slate-700 text-[10px] text-[#F8FAFC] cursor-pointer"
                          title="Replace photo"
                        >
                          <RefreshCw className={`w-2.5 h-2.5 ${replacingKey === photo.key ? 'animate-spin' : ''}`} />
                          <span>Replace</span>
                          <input
                            type="file"
                            accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
                            disabled={replacingKey === photo.key}
                            onChange={(e) => {
                              void handlePhotoReplace(photo.key, e.target.files?.[0]);
                              e.target.value = '';
                            }}
                            className="sr-only"
                          />
                        </label>
                        <button
                          type="button"
                          onClick={() => void downloadPresenterPhoto(photo)}
                          className="p-1 rounded bg-[#15182A] hover:bg-slate-800 border border-slate-700 text-[#9CA3AF] hover:text-[#F8FAFC] cursor-pointer"
                          title="Download for Gemini attachment"
                          aria-label={`Download ${photo.fileName}`}
                        >
                          <Download className="w-3 h-3" />
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => void deletePresenterPhoto(photo.key)}
                        className="p-1 rounded text-[#9CA3AF] hover:text-rose-400 cursor-pointer"
                        aria-label={`Delete ${photo.fileName}`}
                        title="Delete photo"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Editable Permanent Presenter Profile */}
        <form onSubmit={handleSaveProfile} className="space-y-4 pt-4 border-t border-slate-800/80">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <label className="block space-y-1.5">
              <span className="text-[11px] uppercase tracking-wider text-[#8B5CF6]">Host Identity Description</span>
              <textarea
                rows={4}
                value={profileForm.appearance}
                onChange={(e) => setProfileForm({ ...profileForm, appearance: e.target.value })}
                className="w-full px-3 py-2 rounded-lg bg-[#101322] border border-slate-700/80 text-xs text-[#F8FAFC] leading-relaxed focus:outline-none focus:border-[#8B5CF6]"
              />
            </label>
            <label className="block space-y-1.5">
              <span className="text-[11px] uppercase tracking-wider text-[#8B5CF6]">Signature Appearance &amp; Outfit</span>
              <textarea
                rows={4}
                value={profileForm.signatureOutfit}
                onChange={(e) => setProfileForm({ ...profileForm, signatureOutfit: e.target.value })}
                className="w-full px-3 py-2 rounded-lg bg-[#101322] border border-slate-700/80 text-xs text-[#F8FAFC] leading-relaxed focus:outline-none focus:border-[#8B5CF6]"
              />
            </label>
            <label className="block space-y-1.5">
              <span className="text-[11px] uppercase tracking-wider text-[#3B82F6]">Studio Environment</span>
              <textarea
                rows={4}
                value={profileForm.studioEnvironment}
                onChange={(e) => setProfileForm({ ...profileForm, studioEnvironment: e.target.value })}
                className="w-full px-3 py-2 rounded-lg bg-[#101322] border border-slate-700/80 text-xs text-[#F8FAFC] leading-relaxed focus:outline-none focus:border-[#3B82F6]"
              />
            </label>
            <label className="block space-y-1.5">
              <span className="text-[11px] uppercase tracking-wider text-[#3B82F6]">Voice &amp; Delivery Profile</span>
              <textarea
                rows={4}
                value={profileForm.voiceProfile}
                onChange={(e) => setProfileForm({ ...profileForm, voiceProfile: e.target.value })}
                className="w-full px-3 py-2 rounded-lg bg-[#101322] border border-slate-700/80 text-xs text-[#F8FAFC] leading-relaxed focus:outline-none focus:border-[#3B82F6]"
              />
            </label>
            <label className="md:col-span-2 block space-y-1.5">
              <span className="text-[11px] uppercase tracking-wider text-[#8B5CF6]">
                Character Consistency Instructions
              </span>
              <textarea
                rows={3}
                value={profileForm.consistencyInstructions}
                onChange={(e) =>
                  setProfileForm({ ...profileForm, consistencyInstructions: e.target.value })
                }
                className="w-full px-3 py-2 rounded-lg bg-[#101322] border border-slate-700/80 text-xs text-[#F8FAFC] leading-relaxed focus:outline-none focus:border-[#8B5CF6]"
              />
            </label>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              onClick={resetPresenterProfile}
              className="text-xs text-[#9CA3AF] hover:text-[#F8FAFC] underline cursor-pointer"
            >
              Reset Profile Text to Default
            </button>
            <button
              type="submit"
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#8B5CF6] hover:bg-[#7C3AED] text-white text-xs font-semibold cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              <span>Save Presenter Template</span>
            </button>
          </div>
        </form>
      </div>

      {/* AI Providers & Discovery Engine card */}
      <div className="rounded-xl bg-[#15182A]/90 border border-slate-800/80 p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <Cpu className="w-5 h-5 text-[#8B5CF6] shrink-0 mt-0.5" />
            <div>
              <h2 className="text-sm font-semibold text-[#F8FAFC]">AI Providers &amp; Video Engine</h2>
              <p className="text-xs text-[#9CA3AF] mt-0.5">
                Gemini: {systemStatus.geminiConfigured ? 'Configured' : 'Key not set'} · OpenAI:{' '}
                {systemStatus.openaiConfigured ? 'Configured' : 'Key not set'} · Claude:{' '}
                {systemStatus.claudeConfigured ? 'Configured' : 'Key not set'}
              </p>
              <p className="text-xs text-[#9CA3AF] mt-1">
                Public Discovery (No API keys needed): Jikan{' '}
                {systemStatus.jikanAvailable ? 'Ready' : 'Offline'} · AniList{' '}
                {systemStatus.anilistAvailable ? 'Ready' : 'Offline'} · iTunes{' '}
                {systemStatus.itunesAvailable ? 'Ready' : 'Offline'} · TVmaze{' '}
                {systemStatus.tvmazeAvailable ? 'Ready' : 'Offline'} · Server FFmpeg:{' '}
                <span className={systemStatus.ffmpegAvailable ? 'text-emerald-400' : 'text-amber-300'}>
                  {systemStatus.ffmpegAvailable ? 'Available' : 'Unavailable'}
                </span>
              </p>
            </div>
          </div>
          <Link
            to="/providers"
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#101322] hover:bg-slate-800 border border-slate-700 text-xs font-medium text-[#F8FAFC] whitespace-nowrap"
          >
            <span>Manage Providers</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>
      </div>

      {/* Default Preferences */}
      <form
        onSubmit={(e) => void handleSave(e)}
        className="rounded-xl bg-[#15182A]/90 border border-slate-800/80 p-6 space-y-5"
      >
        <div>
          <h2 className="font-display text-lg font-semibold text-[#F8FAFC]">
            Default Creation Settings
          </h2>
          <p className="text-xs text-[#9CA3AF] mt-1">
            Automatically pre-filled for every new review project and saved permanently in IndexedDB
            (synced to Firestore when signed in). Changing language or duration inside one project never
            alters these defaults.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <label className="block space-y-1.5">
            <span className="text-xs text-[#9CA3AF]">Default Language</span>
            <select
              value={form.defaultLanguage}
              onChange={(e) =>
                setForm({ ...form, defaultLanguage: e.target.value as ScriptLanguage })
              }
              className="w-full px-3 py-2.5 rounded-lg bg-[#101322] border border-slate-700/80 text-sm text-[#F8FAFC]"
            >
              <option value="English">English</option>
              <option value="Tamil">Tamil</option>
              <option value="Tanglish">Tanglish (Tamil-English)</option>
            </select>
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs text-[#9CA3AF]">Default Duration</span>
            <select
              value={form.defaultDuration}
              onChange={(e) =>
                setForm({ ...form, defaultDuration: Number(e.target.value) as VideoDuration })
              }
              className="w-full px-3 py-2.5 rounded-lg bg-[#101322] border border-slate-700/80 text-sm text-[#F8FAFC]"
            >
              <option value={2}>2 Minutes (12 scenes)</option>
              <option value={2.5}>2.5 Minutes (15 scenes)</option>
              <option value={3}>3 Minutes (18 scenes)</option>
            </select>
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs text-[#9CA3AF]">Default Aspect Ratio</span>
            <select
              value={form.defaultAspectRatio}
              onChange={(e) =>
                setForm({ ...form, defaultAspectRatio: e.target.value as AspectRatio })
              }
              className="w-full px-3 py-2.5 rounded-lg bg-[#101322] border border-slate-700/80 text-sm text-[#F8FAFC]"
            >
              <option value="9:16">9:16 Vertical (Shorts / Reels)</option>
              <option value="16:9">16:9 Landscape (YouTube)</option>
              <option value="1:1">1:1 Square</option>
            </select>
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs text-[#9CA3AF]">Default Script Style</span>
            <select
              value={form.defaultScriptStyle}
              onChange={(e) =>
                setForm({ ...form, defaultScriptStyle: e.target.value as ScriptStyle })
              }
              className="w-full px-3 py-2.5 rounded-lg bg-[#101322] border border-slate-700/80 text-sm text-[#F8FAFC]"
            >
              {SCRIPT_STYLES.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs text-[#9CA3AF]">Default Presenter PiP Position</span>
            <select
              value={form.defaultPresenterPosition || 'top_right'}
              onChange={(e) =>
                setForm({ ...form, defaultPresenterPosition: e.target.value as PresenterPosition })
              }
              className="w-full px-3 py-2.5 rounded-lg bg-[#101322] border border-slate-700/80 text-sm text-[#F8FAFC]"
            >
              <option value="top_right">Top-Right Corner (Default)</option>
              <option value="top_left">Top-Left Corner</option>
              <option value="bottom_right">Bottom-Right Corner</option>
              <option value="bottom_left">Bottom-Left Corner</option>
            </select>
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs text-[#9CA3AF] tabular-nums">
              Default Presenter PiP Size ({form.defaultPresenterSize ?? 20}% width)
            </span>
            <input
              type="range"
              min={15}
              max={30}
              step={1}
              value={form.defaultPresenterSize ?? 20}
              onChange={(e) =>
                setForm({ ...form, defaultPresenterSize: Number(e.target.value) })
              }
              className="w-full accent-[#8B5CF6] mt-2"
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs text-[#9CA3AF] tabular-nums">
              Default Background Music Volume ({Math.round((form.defaultMusicVolume ?? 0.14) * 100)}%)
            </span>
            <input
              type="range"
              min={0}
              max={0.5}
              step={0.02}
              value={form.defaultMusicVolume ?? 0.14}
              onChange={(e) =>
                setForm({ ...form, defaultMusicVolume: Number(e.target.value) })
              }
              className="w-full accent-[#3B82F6] mt-2"
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs text-[#9CA3AF]">Default Visual Style</span>
            <input
              type="text"
              value={form.defaultVisualStyle || 'Cinematic anime-inspired'}
              onChange={(e) => setForm({ ...form, defaultVisualStyle: e.target.value })}
              className="w-full px-3 py-2.5 rounded-lg bg-[#101322] border border-slate-700/80 text-sm text-[#F8FAFC]"
            />
          </label>

          <label className="block space-y-1.5 sm:col-span-2">
            <span className="text-xs text-[#9CA3AF]">Default Voice Style</span>
            <input
              type="text"
              value={form.defaultVoiceStyle || 'Mature, medium-deep native Tamil male voice'}
              onChange={(e) => setForm({ ...form, defaultVoiceStyle: e.target.value })}
              className="w-full px-3 py-2.5 rounded-lg bg-[#101322] border border-slate-700/80 text-sm text-[#F8FAFC]"
            />
          </label>
        </div>

        <div className="flex justify-end pt-2">
          <button
            type="submit"
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#8B5CF6] hover:bg-[#7C3AED] text-white text-sm font-semibold cursor-pointer"
          >
            <Save className="w-4 h-4" />
            <span>Save Preferences</span>
          </button>
        </div>
      </form>

      {/* Local Video Storage */}
      <div className="rounded-xl bg-[#15182A]/90 border border-slate-800/80 p-6 space-y-4">
        <div className="flex items-start gap-3">
          <HardDrive className="w-5 h-5 text-[#3B82F6] shrink-0 mt-0.5" />
          <div>
            <h2 className="font-display text-lg font-semibold text-[#F8FAFC]">
              Local Video Storage (IndexedDB)
            </h2>
            <p className="text-xs text-[#9CA3AF] mt-0.5 tabular-nums">
              {formatBytes(usage.totalBytes)} used across {usage.clipCount} uploaded clip(s) and{' '}
              {usage.exportCount} exported MP4(s). Video files stay in your browser and are never
              saved in Firestore. Clearing video cache preserves your presenter reference photos,
              completed project metadata, and audio tracks.
            </p>
          </div>
        </div>

        <button
          type="button"
          disabled={usage.clipCount === 0 && usage.exportCount === 0}
          onClick={() => setConfirmClear(true)}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#101322] hover:bg-rose-500/15 border border-slate-700 hover:border-rose-500/40 text-xs text-[#F8FAFC] hover:text-rose-200 cursor-pointer disabled:opacity-40"
        >
          <Trash2 className="w-3.5 h-3.5" />
          <span>Clear Local Video Cache</span>
        </button>
      </div>

      <ConfirmModal
        open={confirmClear}
        title="Clear Local Video Cache"
        description="This will remove locally cached video clips and exported MP4 files from this browser. Your approved presenter reference photos, scripts, completed reviews, and project metadata will remain completely safe."
        confirmLabel="Clear Video Cache"
        destructive
        onCancel={() => setConfirmClear(false)}
        onConfirm={() => {
          void videoStorage.clearVideoCache().then(async () => {
            await loadStorage();
            setConfirmClear(false);
            pushToast('Local video cache cleared. Presenter photos & project history kept safe.', 'info');
          });
        }}
      />
    </div>
  );
}
