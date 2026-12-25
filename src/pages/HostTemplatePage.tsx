import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  Eye,
  ImagePlus,
  Lock,
  RefreshCw,
  RotateCcw,
  Save,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import { useStudio, type PresenterPhotoSummary } from '../context/StudioContext.tsx';
import {
  formatBytes,
  MAX_HOST_REFERENCE_IMAGE_BYTES,
  validateHostReferenceImage,
  videoStorage,
} from '../lib/storage.ts';
import {
  buildCommonHostTemplatePrompt,
  copyTextToClipboard,
  downloadCommonHostTemplateTxt,
  triggerBlobDownload,
} from '../lib/exporters.ts';
import {
  CHARACTER_TURNAROUND_BOARD,
  MAX_PRESENTER_PHOTOS,
  type PresenterProfileConfig,
} from '../../shared/types.ts';

const SCENE_EXPRESSIONS = [
  'Curious',
  'Excited',
  'Surprised',
  'Humorous',
  'Thoughtful',
  'Suspenseful',
  'Emotional',
  'Confident',
];

async function downloadPhoto(photo: PresenterPhotoSummary) {
  let blob: Blob | null = null;
  const stored = await videoStorage.getMedia(photo.key).catch(() => null);
  if (stored?.blob) {
    blob = stored.blob;
  } else if (photo.assetUrl) {
    const res = await fetch(photo.assetUrl).catch(() => null);
    if (res?.ok) blob = await res.blob();
  }
  if (!blob) return;
  triggerBlobDownload(blob, photo.fileName || 'kidzoro-host-reference.png');
}

async function downloadTurnaround() {
  const res = await fetch(CHARACTER_TURNAROUND_BOARD.url).catch(() => null);
  if (!res?.ok) return;
  const blob = await res.blob();
  triggerBlobDownload(blob, CHARACTER_TURNAROUND_BOARD.fileName);
}

export function HostTemplatePage() {
  const {
    activeProject,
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

  const [form, setForm] = useState<PresenterProfileConfig>(presenterProfile);
  const [copiedCommon, setCopiedCommon] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [replacingKey, setReplacingKey] = useState<string | null>(null);
  const [imageError, setImageError] = useState<string | null>(null);
  const [previewPhoto, setPreviewPhoto] = useState<PresenterPhotoSummary | null>(null);
  const [confirmDeletePhoto, setConfirmDeletePhoto] = useState<PresenterPhotoSummary | null>(null);
  const [deletingKey, setDeletingKey] = useState<string | null>(null);

  useEffect(() => {
    setForm(presenterProfile);
  }, [presenterProfile]);

  const commonPrompt = buildCommonHostTemplatePrompt(form, presenterPhotos.length);

  const handleCopyCommon = async () => {
    const ok = await copyTextToClipboard(commonPrompt);
    if (ok) {
      setCopiedCommon(true);
      pushToast('Common Host Prompt copied to clipboard.', 'success');
      window.setTimeout(() => setCopiedCommon(false), 2000);
    } else {
      pushToast('Unable to copy prompt automatically — select text manually.', 'error');
    }
  };

  const handleDownloadTemplate = () => {
    const filename = downloadCommonHostTemplateTxt(form, presenterPhotos.length, activeProject);
    pushToast(`Downloaded ${filename}`, 'success');
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    savePresenterProfile(form);
  };

  const handleUpload = async (file: File | undefined) => {
    if (!file) return;
    setImageError(null);
    const check = validateHostReferenceImage(file);
    if (!check.valid) {
      const msg = check.error || 'Upload a valid JPG, PNG, or WebP reference image.';
      setImageError(msg);
      pushToast(msg, 'error');
      return;
    }
    setUploading(true);
    try {
      await uploadPresenterPhoto(file);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to save reference photo.';
      setImageError(msg);
      pushToast(msg, 'error');
    } finally {
      setUploading(false);
    }
  };

  const handleReplace = async (key: string, file: File | undefined) => {
    if (!file) return;
    setImageError(null);
    const check = validateHostReferenceImage(file);
    if (!check.valid) {
      const msg = check.error || 'Upload a valid JPG, PNG, or WebP reference image.';
      setImageError(msg);
      pushToast(msg, 'error');
      return;
    }
    setReplacingKey(key);
    try {
      await replacePresenterPhoto(key, file);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to replace reference photo.';
      setImageError(msg);
      pushToast(msg, 'error');
    } finally {
      setReplacingKey(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!confirmDeletePhoto) return;
    const target = confirmDeletePhoto;
    setDeletingKey(target.key);
    try {
      await deletePresenterPhoto(target.key);
      setConfirmDeletePhoto(null);
      if (previewPhoto?.key === target.key) setPreviewPhoto(null);
    } finally {
      setDeletingKey(null);
    }
  };

  return (
    <div className="space-y-6 max-w-5xl">
      {/* Header & Global Actions */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#F8FAFC] flex items-center gap-2.5">
              <UserCheck className="w-6 h-6 text-[#EF4444]" />
              <span>Global Host Template</span>
            </h1>
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-500/15 border border-emerald-500/35 text-[11px] font-medium text-emerald-300">
              <Lock className="w-3 h-3" />
              Auto-Used Across All Projects
            </span>
          </div>
          <p className="text-xs sm:text-sm text-[#9CA3AF] max-w-2xl leading-relaxed">
            Configure your permanent KidZoro Creations host identity once. Edit the description,
            outfit, or studio setup here, or copy the complete common host prompt to paste into
            Gemini alongside your portrait reference photo.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => void handleCopyCommon()}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#EF4444] hover:bg-[#DC2626] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
          >
            {copiedCommon ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
            <span>{copiedCommon ? 'Copied Host Prompt' : 'Copy Common Host Prompt'}</span>
          </button>
          <button
            type="button"
            onClick={handleDownloadTemplate}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#15182A] hover:bg-slate-800 border border-slate-700 text-[#F8FAFC] text-xs font-medium cursor-pointer whitespace-nowrap"
          >
            <Download className="w-4 h-4 text-[#3B82F6]" />
            <span>Download TXT</span>
          </button>
        </div>
      </div>

      {/* Reference Photographs & Character Sheet */}
      <section className="rounded-2xl bg-[#101322] border border-slate-800/80 p-5 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-semibold text-[#F8FAFC]">
              Saved Reference Photographs ({presenterPhotos.length} / {MAX_PRESENTER_PHOTOS})
            </h2>
            <p className="text-xs text-[#9CA3AF] mt-0.5">
              Stored locally in browser IndexedDB (JPG, PNG, or WebP up to{' '}
              {formatBytes(MAX_HOST_REFERENCE_IMAGE_BYTES)}). Images are never automatically
              uploaded to Firestore, localStorage, or external AI providers — attach your portrait
              photo manually in Gemini.
            </p>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => void downloadTurnaround()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#15182A] hover:bg-slate-800 border border-slate-700 text-xs text-[#F8FAFC] cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5 text-[#3B82F6]" />
              <span>Character Sheet</span>
            </button>
            <button
              type="button"
              onClick={() => void restoreDefaultPresenterPhotos()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#15182A] hover:bg-slate-800 border border-slate-700 text-xs text-[#F8FAFC] cursor-pointer whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Restore Saved Default</span>
            </button>
            <label
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold whitespace-nowrap ${
                presenterPhotos.length >= MAX_PRESENTER_PHOTOS
                  ? 'bg-slate-800 text-[#9CA3AF] cursor-not-allowed'
                  : 'bg-[#3B82F6] hover:bg-blue-600 text-white cursor-pointer'
              }`}
            >
              <ImagePlus className="w-3.5 h-3.5" />
              <span>{uploading ? 'Saving...' : 'Add Photo'}</span>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
                disabled={uploading || presenterPhotos.length >= MAX_PRESENTER_PHOTOS}
                onChange={(e) => {
                  void handleUpload(e.target.files?.[0]);
                  e.target.value = '';
                }}
                className="sr-only"
              />
            </label>
          </div>
        </div>

        {imageError && (
          <div
            role="alert"
            className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 flex items-center justify-between gap-3 text-xs text-rose-100"
          >
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-300 shrink-0" />
              <span>{imageError}</span>
            </div>
            <button
              type="button"
              onClick={() => setImageError(null)}
              className="text-rose-200 hover:text-white cursor-pointer"
              aria-label="Dismiss image error"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {presenterPhotos.length === 0 ? (
          <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 flex items-start gap-3 text-xs text-amber-100">
            <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
            <p className="leading-relaxed">
              No reference photos saved yet. Upload 1–4 approved KidZoro Host photos or click
              &ldquo;Restore Saved Default&rdquo; to restore your saved portrait and character board.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
            {presenterPhotos.map((photo, idx) => (
              <div
                key={photo.key}
                className="rounded-xl overflow-hidden border border-slate-700/80 bg-[#080A12] flex flex-col"
              >
                <button
                  type="button"
                  onClick={() => setPreviewPhoto(photo)}
                  className="relative group block w-full aspect-square overflow-hidden cursor-pointer"
                  aria-label={`Preview ${photo.fileName}`}
                >
                  <img
                    src={photo.thumbnailDataUrl}
                    alt={photo.label || photo.fileName}
                    className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
                  />
                  <span className="absolute inset-0 bg-black/45 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center gap-1.5 text-xs font-medium text-white">
                    <Eye className="w-4 h-4" />
                    Preview
                  </span>
                </button>
                <div className="p-2.5 space-y-2 flex-1 flex flex-col justify-between">
                  <div className="space-y-0.5">
                    <span className="text-[11px] font-medium text-[#F8FAFC] flex items-center gap-1 leading-tight">
                      {idx === 0 && (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      )}
                      <span className="truncate">
                        {idx === 0 ? `Primary Face · ${photo.label}` : photo.label}
                      </span>
                    </span>
                    {photo.fileSize > 0 && (
                      <p className="text-[10px] text-[#9CA3AF] tabular-nums">
                        {formatBytes(photo.fileSize)}
                      </p>
                    )}
                  </div>
                  <div className="flex items-center justify-between gap-1 pt-1.5 border-t border-slate-800">
                    <div className="flex items-center gap-1">
                      <label className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#15182A] hover:bg-slate-800 border border-slate-700 text-[10px] text-[#F8FAFC] cursor-pointer">
                        <RefreshCw
                          className={`w-2.5 h-2.5 ${replacingKey === photo.key ? 'animate-spin' : ''}`}
                        />
                        <span>Replace</span>
                        <input
                          type="file"
                          accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
                          disabled={replacingKey === photo.key}
                          onChange={(e) => {
                            void handleReplace(photo.key, e.target.files?.[0]);
                            e.target.value = '';
                          }}
                          className="sr-only"
                        />
                      </label>
                      <button
                        type="button"
                        onClick={() => void downloadPhoto(photo)}
                        className="p-1 rounded bg-[#15182A] hover:bg-slate-800 border border-slate-700 text-[#9CA3AF] hover:text-[#F8FAFC] cursor-pointer"
                        title="Download for Gemini attachment"
                        aria-label={`Download ${photo.fileName}`}
                      >
                        <Download className="w-3 h-3" />
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => setConfirmDeletePhoto(photo)}
                      className="p-1 rounded text-[#9CA3AF] hover:text-rose-400 cursor-pointer"
                      aria-label={`Delete ${photo.fileName}`}
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="space-y-2 pt-2 border-t border-slate-800/80">
          <p className="text-[11px] uppercase tracking-wider text-[#9CA3AF]">
            Scene Expression Palette
          </p>
          <div className="flex flex-wrap gap-2">
            {SCENE_EXPRESSIONS.map((expr) => (
              <span
                key={expr}
                className="px-2.5 py-1 rounded-md bg-[#15182A] border border-slate-700/80 text-xs text-[#F8FAFC]"
              >
                {expr}
              </span>
            ))}
          </div>
        </div>
      </section>

      {/* Editable Host Template Form */}
      <form
        onSubmit={handleSave}
        className="rounded-2xl bg-[#101322] border border-slate-800/80 p-5 sm:p-6 space-y-5"
      >
        <div className="space-y-1">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-display text-base font-semibold text-[#F8FAFC]">
              Global Host Template Settings
            </h2>
            <button
              type="button"
              onClick={resetPresenterProfile}
              className="text-xs text-[#9CA3AF] hover:text-[#F8FAFC] underline cursor-pointer"
            >
              Restore Default Text
            </button>
          </div>
          <p className="text-[11px] text-[#9CA3AF]">
            Editing this template applies only to future prompt generations when Host Template is
            enabled for a project. Previously generated or approved prompts are never modified.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <label className="md:col-span-2 block space-y-1.5">
            <span className="text-[11px] uppercase tracking-wider text-[#9CA3AF]">
              Host Name (Optional)
            </span>
            <input
              type="text"
              maxLength={80}
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder="e.g., KidZoro Host"
              className="w-full px-3 py-2.5 rounded-lg bg-[#080A12] border border-slate-700/80 text-xs text-[#F8FAFC] placeholder:text-[#9CA3AF]/50 focus:outline-none focus:border-[#3B82F6]"
            />
          </label>

          <label className="md:col-span-2 block space-y-1.5">
            <span className="text-[11px] uppercase tracking-wider text-[#EF4444]">
              Common Host Character Description
            </span>
            <textarea
              rows={3}
              value={form.characterDescription || ''}
              onChange={(e) => setForm({ ...form, characterDescription: e.target.value })}
              placeholder="Overall role, identity summary, and recurring presenter character description..."
              className="w-full px-3 py-2.5 rounded-lg bg-[#080A12] border border-slate-700/80 text-xs text-[#F8FAFC] placeholder:text-[#9CA3AF]/50 leading-relaxed focus:outline-none focus:border-[#EF4444]"
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-[11px] uppercase tracking-wider text-[#EF4444]">
              Appearance &amp; Identity Lock
            </span>
            <textarea
              rows={4}
              value={form.appearance}
              onChange={(e) => setForm({ ...form, appearance: e.target.value })}
              className="w-full px-3 py-2.5 rounded-lg bg-[#080A12] border border-slate-700/80 text-xs text-[#F8FAFC] leading-relaxed focus:outline-none focus:border-[#EF4444]"
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-[11px] uppercase tracking-wider text-[#EF4444]">
              Clothing &amp; Accessories
            </span>
            <textarea
              rows={4}
              value={form.signatureOutfit}
              onChange={(e) => setForm({ ...form, signatureOutfit: e.target.value })}
              className="w-full px-3 py-2.5 rounded-lg bg-[#080A12] border border-slate-700/80 text-xs text-[#F8FAFC] leading-relaxed focus:outline-none focus:border-[#EF4444]"
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-[11px] uppercase tracking-wider text-[#8B5CF6]">
              Personality &amp; Presentation Style
            </span>
            <textarea
              rows={4}
              value={form.personalityStyle || ''}
              onChange={(e) => setForm({ ...form, personalityStyle: e.target.value })}
              placeholder="Energy, tone, gestures, and on-camera presentation style..."
              className="w-full px-3 py-2.5 rounded-lg bg-[#080A12] border border-slate-700/80 text-xs text-[#F8FAFC] placeholder:text-[#9CA3AF]/50 leading-relaxed focus:outline-none focus:border-[#8B5CF6]"
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-[11px] uppercase tracking-wider text-[#3B82F6]">
              Voice &amp; Narration Instructions (Reference Only)
            </span>
            <textarea
              rows={4}
              value={form.voiceProfile}
              onChange={(e) => setForm({ ...form, voiceProfile: e.target.value })}
              className="w-full px-3 py-2.5 rounded-lg bg-[#080A12] border border-slate-700/80 text-xs text-[#F8FAFC] leading-relaxed focus:outline-none focus:border-[#3B82F6]"
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-[11px] uppercase tracking-wider text-[#3B82F6]">
              Studio / Background Description
            </span>
            <textarea
              rows={4}
              value={form.studioEnvironment}
              onChange={(e) => setForm({ ...form, studioEnvironment: e.target.value })}
              className="w-full px-3 py-2.5 rounded-lg bg-[#080A12] border border-slate-700/80 text-xs text-[#F8FAFC] leading-relaxed focus:outline-none focus:border-[#3B82F6]"
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-[11px] uppercase tracking-wider text-[#3B82F6]">
              Camera Framing &amp; Positioning
            </span>
            <textarea
              rows={4}
              value={form.cameraFraming || ''}
              onChange={(e) => setForm({ ...form, cameraFraming: e.target.value })}
              placeholder="Shot distance, camera height, framing placement, and safe margins..."
              className="w-full px-3 py-2.5 rounded-lg bg-[#080A12] border border-slate-700/80 text-xs text-[#F8FAFC] placeholder:text-[#9CA3AF]/50 leading-relaxed focus:outline-none focus:border-[#3B82F6]"
            />
          </label>

          <label className="md:col-span-2 block space-y-1.5">
            <span className="text-[11px] uppercase tracking-wider text-[#9CA3AF]">
              Identity Consistency Instructions
            </span>
            <textarea
              rows={3}
              value={form.consistencyInstructions}
              onChange={(e) => setForm({ ...form, consistencyInstructions: e.target.value })}
              className="w-full px-3 py-2.5 rounded-lg bg-[#080A12] border border-slate-700/80 text-xs text-[#F8FAFC] leading-relaxed focus:outline-none focus:border-[#3B82F6]"
            />
          </label>

          <label className="md:col-span-2 block space-y-1.5">
            <span className="text-[11px] uppercase tracking-wider text-[#9CA3AF]">
              Additional Reusable Instructions (Optional)
            </span>
            <textarea
              rows={3}
              value={form.additionalInstructions || ''}
              onChange={(e) => setForm({ ...form, additionalInstructions: e.target.value })}
              placeholder="Any extra reusable lighting, negative rules, or channel-specific guidelines..."
              className="w-full px-3 py-2.5 rounded-lg bg-[#080A12] border border-slate-700/80 text-xs text-[#F8FAFC] placeholder:text-[#9CA3AF]/50 leading-relaxed focus:outline-none focus:border-[#3B82F6]"
            />
          </label>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#3B82F6] hover:bg-blue-600 text-white text-xs font-semibold cursor-pointer"
          >
            <Save className="w-4 h-4" />
            <span>Save Host Template</span>
          </button>
        </div>
      </form>

      {/* Live Ready-to-Copy Common Host Prompt Preview */}
      <section className="rounded-2xl bg-[#101322] border border-slate-800/80 p-5 sm:p-6 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display text-base font-semibold text-[#F8FAFC]">
            Common Host Prompt Preview
          </h2>
          <button
            type="button"
            onClick={() => void handleCopyCommon()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#15182A] hover:bg-slate-800 border border-slate-700 text-xs font-medium text-[#F8FAFC] cursor-pointer"
          >
            {copiedCommon ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copiedCommon ? 'Copied' : 'Copy'}</span>
          </button>
        </div>
        <pre className="p-4 rounded-xl bg-[#080A12] border border-slate-800 text-[11px] text-slate-200 font-mono whitespace-pre-wrap leading-relaxed max-h-96 overflow-y-auto">
          {commonPrompt}
        </pre>
      </section>

      {/* Full-size Reference Photo Preview Modal */}
      {previewPhoto && (
        <div
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
          onClick={() => setPreviewPhoto(null)}
        >
          <div
            className="max-w-lg w-full rounded-2xl bg-[#101322] border border-slate-700 overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-slate-800">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-[#F8FAFC] truncate">
                  {previewPhoto.label || previewPhoto.fileName}
                </p>
                <p className="text-[11px] text-[#9CA3AF] truncate">{previewPhoto.fileName}</p>
              </div>
              <button
                type="button"
                onClick={() => setPreviewPhoto(null)}
                className="p-1.5 rounded-lg text-[#9CA3AF] hover:text-[#F8FAFC] hover:bg-slate-800 cursor-pointer"
                aria-label="Close preview"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="bg-[#080A12] p-4 flex items-center justify-center">
              <img
                src={previewPhoto.thumbnailDataUrl}
                alt={previewPhoto.label || previewPhoto.fileName}
                className="max-h-[60vh] w-auto rounded-lg object-contain"
              />
            </div>
            <div className="px-4 py-3 border-t border-slate-800 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => void downloadPhoto(previewPhoto)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#15182A] hover:bg-slate-800 border border-slate-700 text-xs text-[#F8FAFC] cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-[#3B82F6]" />
                <span>Download</span>
              </button>
              <button
                type="button"
                onClick={() => setPreviewPhoto(null)}
                className="px-3.5 py-2 rounded-lg bg-[#3B82F6] hover:bg-blue-600 text-xs font-semibold text-white cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Reference Photo Confirmation Modal */}
      {confirmDeletePhoto && (
        <div
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-host-photo-title"
          onClick={() => setConfirmDeletePhoto(null)}
        >
          <div
            className="max-w-md w-full rounded-2xl bg-[#101322] border border-slate-700 p-5 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <h3
                  id="delete-host-photo-title"
                  className="text-sm font-semibold text-[#F8FAFC]"
                >
                  Delete Reference Photo?
                </h3>
                <p className="text-xs text-[#9CA3AF] leading-relaxed">
                  Remove <strong className="text-[#F8FAFC]">{confirmDeletePhoto.label || confirmDeletePhoto.fileName}</strong>{' '}
                  from local IndexedDB storage? All Host Template text settings and other reference
                  photos will be preserved.
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={deletingKey === confirmDeletePhoto.key}
                onClick={() => setConfirmDeletePhoto(null)}
                className="px-3.5 py-2 rounded-lg bg-[#15182A] hover:bg-slate-800 border border-slate-700 text-xs text-[#F8FAFC] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deletingKey === confirmDeletePhoto.key}
                onClick={() => void handleConfirmDelete()}
                className="px-3.5 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-xs font-semibold text-white cursor-pointer disabled:opacity-60"
              >
                {deletingKey === confirmDeletePhoto.key ? 'Deleting...' : 'Delete Photo'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
