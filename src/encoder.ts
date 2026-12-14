import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { config } from "./config";

export type EncodeMode =
  | { type: "status"; maxHeight?: 1080 | 1440 | 2160 }
  | { type: "resolution"; height: 480 | 720 | 1080 | 2160 }
  | { type: "compress"; targetMb: number }
  | { type: "hevc" }
  | { type: "mp3" }
  | { type: "gif" };

export interface VideoInfo {
  duration: number;
  width: number;
  height: number;
  sizeBytes: number;
}

export interface EncodeResult {
  files: string[];
  mimeType: string;
  sendAsDocument: boolean;
  summary: string;
}

export async function encodeImage(
  inputPath: string,
  jobDir: string,
  mode: EncodeMode
): Promise<EncodeResult> {
  const out = path.join(jobDir, "output.jpg");

  if (mode.type === "resolution") {
    const is4k = mode.height === 2160;
    await runProcess("ffmpeg", [
      "-y",
      "-i",
      inputPath,
      "-vf",
      `scale=-2:'min(${mode.height},ih)'`,
      "-q:v",
      is4k ? "1" : "2",
      out,
    ]);
    return {
      files: [out],
      mimeType: "image/jpeg",
      sendAsDocument: is4k,
      summary: is4k ? "Encoded 4K (2160p) Image" : `Encoded ${mode.height}p Image`,
    };
  }

  if (mode.type === "compress") {
    await runProcess("ffmpeg", [
      "-y",
      "-i",
      inputPath,
      "-vf",
      "scale=-2:'min(1440,ih)'",
      "-q:v",
      "6",
      out,
    ]);
    return {
      files: [out],
      mimeType: "image/jpeg",
      sendAsDocument: false,
      summary: "Compressed Image",
    };
  }

  // Default: .hd / .hd 2k / .hd 4k
  const maxH = mode.type === "status" ? (mode.maxHeight ?? 1080) : 1080;
  const resLabel = maxH === 2160 ? "4K" : maxH === 1440 ? "2K" : "1080p";
  await runProcess("ffmpeg", [
    "-y",
    "-i",
    inputPath,
    "-vf",
    `scale=-2:'min(${maxH},ih)'`,
    "-q:v",
    "2",
    out,
  ]);

  return {
    files: [out],
    mimeType: "image/jpeg",
    sendAsDocument: false,
    summary: `HD Image (${resLabel} JPEG)`,
  };
}

function runProcess(bin: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { windowsHide: true });
    let stdout = "";
    let stderr = "";

    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString();
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    child.on("error", (err) => {
      reject(new Error(`Failed to start ${bin}: ${err.message}`));
    });
    child.on("close", (code) => {
      if (code === 0) {
        resolve(stdout);
      } else {
        const tail = stderr.trim().split("\n").slice(-6).join("\n");
        reject(new Error(`${bin} exited with code ${code}\n${tail}`));
      }
    });
  });
}

export async function checkFfmpegAvailable(): Promise<boolean> {
  try {
    await runProcess("ffmpeg", ["-version"]);
    await runProcess("ffprobe", ["-version"]);
    return true;
  } catch {
    return false;
  }
}

export async function probeVideo(inputPath: string): Promise<VideoInfo> {
  const stat = await fs.stat(inputPath);
  const raw = await runProcess("ffprobe", [
    "-v",
    "quiet",
    "-print_format",
    "json",
    "-show_format",
    "-show_streams",
    inputPath,
  ]);

  const parsed = JSON.parse(raw) as {
    format?: { duration?: string };
    streams?: Array<{ codec_type?: string; width?: number; height?: number }>;
  };

  const videoStream = parsed.streams?.find((s) => s.codec_type === "video");
  const duration = Math.max(1, Number(parsed.format?.duration || 0));

  return {
    duration,
    width: videoStream?.width || 0,
    height: videoStream?.height || 0,
    sizeBytes: stat.size,
  };
}

function calcTargetVideoKbps(durationSec: number, targetMb: number, audioKbps = 128): number {
  const totalBits = targetMb * 8 * 1024 * 1024;
  const totalKbps = totalBits / Math.max(1, durationSec) / 1000;
  return Math.max(200, Math.min(8000, Math.floor(totalKbps - audioKbps)));
}

export async function encodeMedia(
  inputPath: string,
  jobDir: string,
  mode: EncodeMode
): Promise<EncodeResult> {
  const info = await probeVideo(inputPath);
  const threads = String(config.ffmpegThreads);
  const preset = config.ffmpegPreset;

  if (mode.type === "mp3") {
    const out = path.join(jobDir, "audio.mp3");
    await runProcess("ffmpeg", [
      "-y",
      "-i",
      inputPath,
      "-vn",
      "-c:a",
      "libmp3lame",
      "-q:a",
      "2",
      out,
    ]);
    return {
      files: [out],
      mimeType: "audio/mpeg",
      sendAsDocument: false,
      summary: "Extracted MP3 audio",
    };
  }

  if (mode.type === "gif") {
    const out = path.join(jobDir, "clip.gif");
    const duration = Math.min(15, info.duration);
    await runProcess("ffmpeg", [
      "-y",
      "-t",
      String(duration),
      "-i",
      inputPath,
      "-vf",
      "fps=15,scale=480:-1:flags=lanczos,split[s0][s1];[s0]palettegen[p];[s1][p]paletteuse",
      "-loop",
      "0",
      out,
    ]);
    return {
      files: [out],
      mimeType: "image/gif",
      sendAsDocument: true,
      summary: `Converted ${Math.round(duration)}s clip to GIF`,
    };
  }

  if (mode.type === "hevc") {
    const out = path.join(jobDir, "encoded_hevc.mp4");
    await runProcess("ffmpeg", [
      "-y",
      "-i",
      inputPath,
      "-threads",
      threads,
      "-c:v",
      "libx265",
      "-preset",
      preset,
      "-crf",
      "26",
      "-tag:v",
      "hvc1",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      "-b:a",
      "128k",
      "-movflags",
      "+faststart",
      out,
    ]);
    return {
      files: [out],
      mimeType: "video/mp4",
      sendAsDocument: true,
      summary: "Encoded H.265 (HEVC) MP4",
    };
  }

  if (mode.type === "resolution") {
    const out = path.join(jobDir, `encoded_${mode.height}p.mp4`);
    const is4k = mode.height === 2160;
    await runProcess("ffmpeg", [
      "-y",
      "-i",
      inputPath,
      "-threads",
      threads,
      "-vf",
      `scale=-2:'min(${mode.height},ih)',pad=ceil(iw/2)*2:ceil(ih/2)*2`,
      "-c:v",
      "libx264",
      "-preset",
      preset,
      "-crf",
      is4k ? "18" : "23",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      "-b:a",
      "128k",
      "-movflags",
      "+faststart",
      out,
    ]);
    return {
      files: [out],
      mimeType: "video/mp4",
      sendAsDocument: is4k,
      summary: is4k ? "Encoded 4K (2160p) H.264 MP4" : `Encoded ${mode.height}p H.264 MP4`,
    };
  }

  if (mode.type === "compress") {
    const out = path.join(jobDir, `compressed_${mode.targetMb}mb.mp4`);
    const vKbps = calcTargetVideoKbps(info.duration, mode.targetMb, 96);
    await runProcess("ffmpeg", [
      "-y",
      "-i",
      inputPath,
      "-threads",
      threads,
      "-vf",
      "scale=-2:'min(720,ih)',pad=ceil(iw/2)*2:ceil(ih/2)*2",
      "-c:v",
      "libx264",
      "-preset",
      preset,
      "-b:v",
      `${vKbps}k`,
      "-maxrate",
      `${Math.round(vKbps * 1.2)}k`,
      "-bufsize",
      `${vKbps * 2}k`,
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      "-b:a",
      "96k",
      "-movflags",
      "+faststart",
      out,
    ]);
    return {
      files: [out],
      mimeType: "video/mp4",
      sendAsDocument: false,
      summary: `Compressed to target ~${mode.targetMb} MB`,
    };
  }

  // Default: "status" (.hd) mode (inspired by WAstatus)
  // Targets 1080p/2K/4K max, 60fps, H.264, under ~15.5 MB per segment, auto-split at 60s
  const maxH = mode.maxHeight ?? 1080;
  const maxW = maxH === 2160 ? 3840 : maxH === 1440 ? 2560 : 1920;
  const resLabel = maxH === 2160 ? "4K" : maxH === 1440 ? "2K" : "1080p";
  const statusFps = maxH === 2160 ? "30" : "60";
  const statusPreset = maxH === 2160 ? "veryfast" : preset;
  const segDuration = Math.min(info.duration, config.statusSegmentSeconds);
  const vKbps = calcTargetVideoKbps(segDuration, config.statusMaxMb, 128);
  const scaleFilter =
    `scale='if(gt(iw,ih),min(${maxW},iw),min(${maxH},iw))':'if(gt(iw,ih),min(${maxH},ih),min(${maxW},ih))':force_original_aspect_ratio=decrease,pad=ceil(iw/2)*2:ceil(ih/2)*2`;

  if (info.duration > config.statusSegmentSeconds) {
    const pattern = path.join(jobDir, "status_part_%03d.mp4");
    await runProcess("ffmpeg", [
      "-y",
      "-i",
      inputPath,
      "-threads",
      threads,
      "-vf",
      scaleFilter,
      "-r",
      statusFps,
      "-c:v",
      "libx264",
      "-preset",
      statusPreset,
      "-crf",
      "20",
      "-maxrate",
      `${vKbps}k`,
      "-bufsize",
      `${vKbps * 2}k`,
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      "-b:a",
      "128k",
      "-force_key_frames",
      `expr:gte(t,n_forced*${config.statusSegmentSeconds})`,
      "-f",
      "segment",
      "-segment_time",
      String(config.statusSegmentSeconds),
      "-reset_timestamps",
      "1",
      "-movflags",
      "+faststart",
      pattern,
    ]);

    const entries = await fs.readdir(jobDir);
    const parts = entries
      .filter((f) => f.startsWith("status_part_") && f.endsWith(".mp4"))
      .sort()
      .map((f) => path.join(jobDir, f));

    return {
      files: parts,
      mimeType: "video/mp4",
      sendAsDocument: false,
      summary: `HD Status (${resLabel} ${statusFps}fps, ${parts.length} parts, <=${config.statusMaxMb} MB each)`,
    };
  }

  const out = path.join(jobDir, "status_hd.mp4");
  await runProcess("ffmpeg", [
    "-y",
    "-i",
    inputPath,
    "-threads",
    threads,
    "-vf",
    scaleFilter,
    "-r",
    "60",
    "-c:v",
    "libx264",
    "-preset",
    preset,
    "-b:v",
    `${vKbps}k`,
    "-maxrate",
    `${Math.round(vKbps * 1.15)}k`,
    "-bufsize",
    `${vKbps * 2}k`,
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    "-b:a",
    "128k",
    "-movflags",
    "+faststart",
    out,
  ]);

  return {
    files: [out],
    mimeType: "video/mp4",
    sendAsDocument: false,
    summary: `HD Status (${resLabel} H.264 ${statusFps}fps, <=${config.statusMaxMb} MB)`,
  };
}
