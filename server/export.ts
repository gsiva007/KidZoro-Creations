import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import type { AspectRatio, ExportQuality, PresenterPipConfig } from '../shared/types.ts';

const EXPORT_ROOT = path.resolve(os.tmpdir(), 'kidzoro-exports');

const ALLOWED_VIDEO_EXTS = new Set(['.mp4', '.mov', '.webm']);
const ALLOWED_AUDIO_EXTS = new Set(['.mp3', '.wav', '.m4a', '.aac', '.ogg']);

export interface RenderClipSpec {
  filePath: string;
  trim10s: boolean;
  muted: boolean;
  presenterFilePath?: string;
  presenterMuted?: boolean;
}

export interface RenderAudioSpec {
  filePath: string;
  volume: number;
}

export interface RenderOptions {
  clips: RenderClipSpec[];
  narration?: RenderAudioSpec;
  music?: RenderAudioSpec;
  aspectRatio: AspectRatio;
  quality: ExportQuality;
  frameRate: 24 | 30 | 60;
  fadeInSec?: number;
  fadeOutSec?: number;
  muteClipAudio?: boolean;
  pip?: PresenterPipConfig;
}

export interface VerifiedProbeResult {
  duration: number;
  width: number;
  height: number;
  hasVideo: boolean;
  hasAudio: boolean;
  videoCodec: string;
  audioCodec: string;
  fileSize: number;
}

function resolveInsideRoot(target: string): string {
  const resolved = path.resolve(target);
  if (resolved !== EXPORT_ROOT && !resolved.startsWith(EXPORT_ROOT + path.sep)) {
    throw new Error('Unsafe file path rejected.');
  }
  return resolved;
}

export function getExportDimensions(aspectRatio: AspectRatio, quality: ExportQuality): { width: number; height: number } {
  const high = quality === 'high';
  if (aspectRatio === '16:9') return high ? { width: 1920, height: 1080 } : { width: 1280, height: 720 };
  if (aspectRatio === '1:1') return high ? { width: 1080, height: 1080 } : { width: 720, height: 720 };
  return high ? { width: 1080, height: 1920 } : { width: 720, height: 1280 };
}

export async function checkFfmpegAvailable(): Promise<boolean> {
  return new Promise((resolve) => {
    const proc = spawn('ffmpeg', ['-version'], { shell: false });
    proc.on('error', () => resolve(false));
    proc.on('close', (code) => resolve(code === 0));
  });
}

function runCommand(cmd: string, args: string[], timeoutMs = 180_000): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const proc = spawn(cmd, args, { shell: false });
    let stdout = '';
    let stderr = '';
    let killed = false;

    const timer = setTimeout(() => {
      killed = true;
      proc.kill('SIGKILL');
      reject(new Error(`${cmd} timed out after ${Math.round(timeoutMs / 1000)}s.`));
    }, timeoutMs);

    proc.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8');
    });
    proc.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });
    proc.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    proc.on('close', (code) => {
      clearTimeout(timer);
      if (killed) return;
      if (code === 0) {
        resolve({ stdout, stderr });
      } else {
        const tail = stderr.trim().split('\n').slice(-6).join(' ');
        reject(new Error(`${cmd} exited with code ${code}: ${tail || 'encoding error'}`));
      }
    });
  });
}

export async function probeMediaFile(filePath: string): Promise<VerifiedProbeResult> {
  const safePath = resolveInsideRoot(filePath);
  const stat = await fs.stat(safePath);
  if (stat.size <= 0) {
    throw new Error('Media file is empty (0 bytes).');
  }

  const { stdout } = await runCommand(
    'ffprobe',
    ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', safePath],
    20_000
  );

  const parsed = JSON.parse(stdout) as {
    format?: { duration?: string };
    streams?: Array<{
      codec_type?: string;
      codec_name?: string;
      width?: number;
      height?: number;
    }>;
  };
  const streams = parsed.streams || [];
  const vStream = streams.find((s) => s.codec_type === 'video');
  const aStream = streams.find((s) => s.codec_type === 'audio');
  const duration = Number(parsed.format?.duration || 0);

  return {
    duration: Number.isFinite(duration) ? Number(duration.toFixed(2)) : 0,
    width: vStream?.width || 0,
    height: vStream?.height || 0,
    hasVideo: Boolean(vStream),
    hasAudio: Boolean(aStream),
    videoCodec: vStream?.codec_name || '',
    audioCodec: aStream?.codec_name || '',
    fileSize: stat.size,
  };
}

export function validateUploadExt(originalName: string, kind: 'video' | 'audio'): boolean {
  const ext = path.extname(originalName || '').toLowerCase();
  return kind === 'video' ? ALLOWED_VIDEO_EXTS.has(ext) : ALLOWED_AUDIO_EXTS.has(ext);
}

export async function createExportJobDir(): Promise<{ jobId: string; dir: string }> {
  await fs.mkdir(EXPORT_ROOT, { recursive: true });
  const jobId = `job_${crypto.randomBytes(8).toString('hex')}`;
  const dir = resolveInsideRoot(path.join(EXPORT_ROOT, jobId));
  await fs.mkdir(dir, { recursive: true });
  return { jobId, dir };
}

export async function cleanupExportJobDir(dir: string): Promise<void> {
  try {
    const safe = resolveInsideRoot(dir);
    if (safe !== EXPORT_ROOT) {
      await fs.rm(safe, { recursive: true, force: true });
    }
  } catch {
    // Ignore cleanup errors
  }
}

export async function renderFinalMp4(
  jobDir: string,
  options: RenderOptions
): Promise<{ outputPath: string; probe: VerifiedProbeResult }> {
  const safeJobDir = resolveInsideRoot(jobDir);
  if (options.clips.length === 0) {
    throw new Error('At least one video clip is required to render the final MP4.');
  }

  const { width, height } = getExportDimensions(options.aspectRatio, options.quality);
  const fps = options.frameRate;
  const crf = options.quality === 'high' ? '21' : '26';
  const normalizedPaths: string[] = [];

  const evenInt = (n: number) => Math.max(2, Math.round(n / 2) * 2);

  // Step 1: Normalize every clip (and optional Picture-in-Picture presenter overlay) to exact dimensions, fps, H.264 yuv420p, and stereo 48kHz AAC audio
  for (let i = 0; i < options.clips.length; i++) {
    const clip = options.clips[i];
    const safeInput = resolveInsideRoot(clip.filePath);
    const clipProbe = await probeMediaFile(safeInput);
    if (!clipProbe.hasVideo || clipProbe.duration <= 0) {
      throw new Error(`Clip #${i + 1} is invalid or corrupted (no valid video stream found).`);
    }

    const normOut = resolveInsideRoot(path.join(safeJobDir, `norm_${String(i).padStart(2, '0')}.mp4`));
    const targetDur = clip.trim10s ? Math.min(10, clipProbe.duration) : clipProbe.duration;
    const pipGlobalEnabled = options.pip?.enabled !== false;
    const layoutMode = options.pip?.layoutMode === 'pip_corner' ? 'pip_corner' : 'split_30_70';
    const isSplitScreen = pipGlobalEnabled && layoutMode === 'split_30_70' && options.aspectRatio === '16:9';
    const hasPresenterClip = Boolean(clip.presenterFilePath);

    if (isSplitScreen) {
      // Fixed 30:70 split-screen: LEFT 30% KidZoro Host · RIGHT 70% Main Cinematic Visual
      const leftWidth = evenInt(width * 0.3);
      const rightWidth = width - leftWidth;

      if (hasPresenterClip && clip.presenterFilePath) {
        const safePip = resolveInsideRoot(clip.presenterFilePath);
        const pipProbe = await probeMediaFile(safePip);
        if (!pipProbe.hasVideo || pipProbe.duration <= 0) {
          throw new Error(`Host split-screen clip #${i + 1} does not contain a valid video stream.`);
        }

        const usePipAudio = !options.muteClipAudio && !clip.presenterMuted && pipProbe.hasAudio;
        const useMainAudio = !usePipAudio && !options.muteClipAudio && !clip.muted && clipProbe.hasAudio;
        const needSilence = !usePipAudio && !useMainAudio;

        const args: string[] = ['-y', '-i', safeInput, '-stream_loop', '-1', '-i', safePip];
        if (needSilence) {
          args.push('-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000');
        }

        const filterComplex = [
          `[1:v]scale=${leftWidth}:${height}:force_original_aspect_ratio=increase,crop=${leftWidth}:${height},setsar=1,fps=${fps},format=yuv420p[host_left]`,
          `[0:v]scale=${rightWidth}:${height}:force_original_aspect_ratio=increase,crop=${rightWidth}:${height},setsar=1,fps=${fps},format=yuv420p[story_right]`,
          `[host_left][story_right]hstack=inputs=2[v_out]`,
        ].join(';');

        args.push('-filter_complex', filterComplex, '-map', '[v_out]');
        if (usePipAudio) args.push('-map', '1:a:0');
        else if (useMainAudio) args.push('-map', '0:a:0');
        else args.push('-map', '2:a:0');

        args.push(
          '-t', targetDur.toFixed(2),
          '-c:v', 'libx264',
          '-preset', 'veryfast',
          '-crf', crf,
          '-pix_fmt', 'yuv420p',
          '-c:a', 'aac',
          '-b:a', '128k',
          '-ar', '48000',
          '-ac', '2',
          '-shortest',
          '-movflags', '+faststart',
          normOut
        );

        await runCommand('ffmpeg', args, 150_000);
        normalizedPaths.push(normOut);
        continue;
      }

      // No presenter clip uploaded yet for this scene, keep FIXED 30:70 geometry (reserved dark LEFT 30% + RIGHT 70% cinematic)
      const useMainAudio = !options.muteClipAudio && !clip.muted && clipProbe.hasAudio;
      const args: string[] = ['-y', '-i', safeInput];
      if (!useMainAudio) {
        args.push('-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000');
      }
      const filterComplex = [
        `color=c=0x080A12:s=${leftWidth}x${height}:r=${fps},setsar=1,format=yuv420p[host_left]`,
        `[0:v]scale=${rightWidth}:${height}:force_original_aspect_ratio=increase,crop=${rightWidth}:${height},setsar=1,fps=${fps},format=yuv420p[story_right]`,
        `[host_left][story_right]hstack=inputs=2[v_out]`,
      ].join(';');

      args.push('-filter_complex', filterComplex, '-map', '[v_out]');
      if (useMainAudio) args.push('-map', '0:a:0');
      else args.push('-map', '1:a:0');

      args.push(
        '-t', targetDur.toFixed(2),
        '-c:v', 'libx264',
        '-preset', 'veryfast',
        '-crf', crf,
        '-pix_fmt', 'yuv420p',
        '-c:a', 'aac',
        '-b:a', '128k',
        '-ar', '48000',
        '-ac', '2',
        '-shortest',
        '-movflags', '+faststart',
        normOut
      );

      await runCommand('ffmpeg', args, 150_000);
      normalizedPaths.push(normOut);
      continue;
    }

    const pipEnabled = Boolean(pipGlobalEnabled && hasPresenterClip);

    if (pipEnabled && clip.presenterFilePath) {
      const safePip = resolveInsideRoot(clip.presenterFilePath);
      const pipProbe = await probeMediaFile(safePip);
      if (!pipProbe.hasVideo || pipProbe.duration <= 0) {
        throw new Error(`Presenter PiP clip #${i + 1} does not contain a valid video stream.`);
      }

      const sizePct = Math.max(15, Math.min(35, options.pip?.sizePercent ?? 20)) / 100;
      const pipSize = evenInt(Math.min(width, height) * sizePct);
      const borderPx = options.pip?.borderEnabled === false ? 0 : 4;
      const marginPx = Math.max(8, Math.min(96, Math.round(options.pip?.marginPx ?? 28)));
      const pos = options.pip?.position || 'top_right';
      const isLeft = pos === 'top_left' || pos === 'bottom_left';
      const isBottom = pos === 'bottom_left' || pos === 'bottom_right';
      const overlayX = isLeft ? `${marginPx}` : `W-w-${marginPx}`;
      const overlayY = isBottom ? `H-h-${marginPx}` : `${marginPx}`;
      const rounded = options.pip?.roundedCorners !== false;

      // Choose audio source: prefer presenter audio when unmuted & present, else main clip audio, else silence
      const usePipAudio = !options.muteClipAudio && !clip.presenterMuted && pipProbe.hasAudio;
      const useMainAudio = !usePipAudio && !options.muteClipAudio && !clip.muted && clipProbe.hasAudio;
      const needSilence = !usePipAudio && !useMainAudio;

      const args: string[] = ['-y', '-i', safeInput, '-stream_loop', '-1', '-i', safePip];
      if (needSilence) {
        args.push('-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000');
      }

      const outerSize = pipSize + borderPx * 2;
      const innerRadius = Math.max(4, Math.round(pipSize * 0.12));
      const outerRadius = innerRadius + borderPx;

      let filterComplex: string;
      if (rounded) {
        const innerAlpha = `if(gt(abs(W/2-X)\\,W/2-${innerRadius})*gt(abs(H/2-Y)\\,H/2-${innerRadius})\\,if(lte(hypot(${innerRadius}-(W/2-abs(W/2-X))\\,${innerRadius}-(H/2-abs(H/2-Y)))\\,${innerRadius})\\,255\\,0)\\,255)`;
        if (borderPx > 0) {
          const outerAlpha = `if(gt(abs(W/2-X)\\,W/2-${outerRadius})*gt(abs(H/2-Y)\\,H/2-${outerRadius})\\,if(lte(hypot(${outerRadius}-(W/2-abs(W/2-X))\\,${outerRadius}-(H/2-abs(H/2-Y)))\\,${outerRadius})\\,255\\,0)\\,255)`;
          filterComplex = [
            `[0:v]scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,fps=${fps},format=yuv420p[bg]`,
            `color=c=0x8B5CF6:s=${outerSize}x${outerSize}:r=${fps},format=rgba,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='${outerAlpha}'[pip_ring]`,
            `[1:v]scale=${pipSize}:${pipSize}:force_original_aspect_ratio=increase,crop=${pipSize}:${pipSize},setsar=1,fps=${fps},format=rgba,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='${innerAlpha}'[pip_inner]`,
            `[pip_ring][pip_inner]overlay=${borderPx}:${borderPx}:shortest=1[pip]`,
            `[bg][pip]overlay=${overlayX}:${overlayY}:shortest=1[v_out]`,
          ].join(';');
        } else {
          filterComplex = [
            `[0:v]scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,fps=${fps},format=yuv420p[bg]`,
            `[1:v]scale=${pipSize}:${pipSize}:force_original_aspect_ratio=increase,crop=${pipSize}:${pipSize},setsar=1,fps=${fps},format=rgba,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='${innerAlpha}'[pip]`,
            `[bg][pip]overlay=${overlayX}:${overlayY}:shortest=1[v_out]`,
          ].join(';');
        }
      } else {
        const pipBordered = borderPx > 0
          ? `,pad=iw+${borderPx * 2}:ih+${borderPx * 2}:${borderPx}:${borderPx}:color=0x8B5CF6`
          : '';
        filterComplex = [
          `[0:v]scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,fps=${fps},format=yuv420p[bg]`,
          `[1:v]scale=${pipSize}:${pipSize}:force_original_aspect_ratio=increase,crop=${pipSize}:${pipSize},setsar=1,fps=${fps}${pipBordered},format=yuv420p[pip]`,
          `[bg][pip]overlay=${overlayX}:${overlayY}:shortest=1[v_out]`,
        ].join(';');
      }

      args.push('-filter_complex', filterComplex, '-map', '[v_out]');
      if (usePipAudio) args.push('-map', '1:a:0');
      else if (useMainAudio) args.push('-map', '0:a:0');
      else args.push('-map', '2:a:0');

      args.push(
        '-t', targetDur.toFixed(2),
        '-c:v', 'libx264',
        '-preset', 'veryfast',
        '-crf', crf,
        '-pix_fmt', 'yuv420p',
        '-c:a', 'aac',
        '-b:a', '128k',
        '-ar', '48000',
        '-ac', '2',
        '-shortest',
        '-movflags', '+faststart',
        normOut
      );

      await runCommand('ffmpeg', args, 150_000);
      normalizedPaths.push(normOut);
      continue;
    }

    const shouldMute = Boolean(options.muteClipAudio || clip.muted || !clipProbe.hasAudio);
    const vf = `scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,fps=${fps},format=yuv420p`;

    const args: string[] = ['-y', '-i', safeInput];
    if (shouldMute) {
      // Inject clean silent stereo audio track so concat always has identical audio streams
      args.push('-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000');
    }
    args.push('-t', targetDur.toFixed(2));
    if (shouldMute) {
      args.push('-map', '0:v:0', '-map', '1:a:0');
    } else {
      args.push('-map', '0:v:0', '-map', '0:a:0');
    }
    args.push(
      '-vf', vf,
      '-c:v', 'libx264',
      '-preset', 'veryfast',
      '-crf', crf,
      '-pix_fmt', 'yuv420p',
      '-c:a', 'aac',
      '-b:a', '128k',
      '-ar', '48000',
      '-ac', '2',
      '-shortest',
      '-movflags', '+faststart',
      normOut
    );

    await runCommand('ffmpeg', args, 120_000);
    normalizedPaths.push(normOut);
  }

  // Step 2: Concatenate normalized segments with zero black gaps
  const concatListPath = resolveInsideRoot(path.join(safeJobDir, 'concat_list.txt'));
  const concatBody = normalizedPaths
    .map((p) => `file '${p.replace(/'/g, "'\\''")}'`)
    .join('\n');
  await fs.writeFile(concatListPath, concatBody, 'utf8');

  const concatOut = resolveInsideRoot(path.join(safeJobDir, 'concat_raw.mp4'));
  await runCommand(
    'ffmpeg',
    [
      '-y',
      '-f', 'concat',
      '-safe', '0',
      '-i', concatListPath,
      '-c', 'copy',
      '-movflags', '+faststart',
      concatOut,
    ],
    90_000
  );

  // Step 3: Optional audio mix (narration + background music with volume & fade in/out)
  const finalOut = resolveInsideRoot(path.join(safeJobDir, 'kidzoro_final.mp4'));
  const hasNarration = Boolean(options.narration?.filePath);
  const hasMusic = Boolean(options.music?.filePath);

  if (!hasNarration && !hasMusic) {
    await fs.rename(concatOut, finalOut);
  } else {
    const concatProbe = await probeMediaFile(concatOut);
    const totalDur = Math.max(0.5, concatProbe.duration);
    const fadeIn = Math.max(0, Math.min(5, options.fadeInSec ?? 0.5));
    const fadeOut = Math.max(0, Math.min(5, options.fadeOutSec ?? 1.0));
    const fadeOutStart = Math.max(0, totalDur - fadeOut).toFixed(2);

    const args: string[] = ['-y', '-i', concatOut];
    const filterParts: string[] = [];
    const mixLabels: string[] = [];
    let inputIdx = 1;

    // Base clip audio (already muted if user chose muteClipAudio)
    if (!options.muteClipAudio) {
      filterParts.push(`[0:a]volume=1.0[a_base]`);
      mixLabels.push('[a_base]');
    }

    if (hasNarration && options.narration) {
      const safeNarr = resolveInsideRoot(options.narration.filePath);
      const narrProbe = await probeMediaFile(safeNarr);
      if (!narrProbe.hasAudio || narrProbe.duration <= 0) {
        throw new Error('Uploaded narration file is invalid or contains no readable audio stream.');
      }
      args.push('-i', safeNarr);
      const vol = Math.max(0, Math.min(2, options.narration.volume)).toFixed(2);
      filterParts.push(`[${inputIdx}:a]aresample=48000,aformat=channel_layouts=stereo,volume=${vol}[a_narr]`);
      mixLabels.push('[a_narr]');
      inputIdx += 1;
    }

    if (hasMusic && options.music) {
      const safeMusic = resolveInsideRoot(options.music.filePath);
      const musicProbe = await probeMediaFile(safeMusic);
      if (!musicProbe.hasAudio || musicProbe.duration <= 0) {
        throw new Error('Uploaded background music file is invalid or contains no readable audio stream.');
      }
      args.push('-stream_loop', '-1', '-i', safeMusic);
      const vol = Math.max(0, Math.min(1.5, options.music.volume)).toFixed(2);
      let chain = `[${inputIdx}:a]aresample=48000,aformat=channel_layouts=stereo,volume=${vol},atrim=0:${totalDur.toFixed(2)}`;
      if (fadeIn > 0) chain += `,afade=t=in:st=0:d=${fadeIn.toFixed(2)}`;
      if (fadeOut > 0) chain += `,afade=t=out:st=${fadeOutStart}:d=${fadeOut.toFixed(2)}`;
      chain += '[a_music]';
      filterParts.push(chain);
      mixLabels.push('[a_music]');
    }

    if (mixLabels.length === 1) {
      filterParts.push(`${mixLabels[0]}anull[a_out]`);
    } else {
      filterParts.push(`${mixLabels.join('')}amix=inputs=${mixLabels.length}:duration=first:dropout_transition=2:normalize=0[a_out]`);
    }

    args.push(
      '-filter_complex', filterParts.join(';'),
      '-map', '0:v:0',
      '-map', '[a_out]',
      '-c:v', 'copy',
      '-c:a', 'aac',
      '-b:a', '192k',
      '-ar', '48000',
      '-ac', '2',
      '-t', totalDur.toFixed(2),
      '-movflags', '+faststart',
      finalOut
    );

    await runCommand('ffmpeg', args, 120_000);
  }

  // Step 4: Verify rendered output MP4 strictly with ffprobe
  const verified = await probeMediaFile(finalOut);
  if (!verified.hasVideo || verified.duration <= 0 || verified.fileSize <= 0) {
    throw new Error('Rendered output MP4 failed integrity verification.');
  }

  return { outputPath: finalOut, probe: verified };
}
