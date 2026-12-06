import path from "node:path";

export interface BotConfig {
  authDir: string;
  tmpDir: string;
  ffmpegThreads: number;
  ffmpegPreset: string;
  maxInputMb: number;
  statusMaxMb: number;
  statusSegmentSeconds: number;
  allowedNumbers: Set<string> | null;
}

function parseAllowedNumbers(raw: string | undefined): Set<string> | null {
  if (!raw || !raw.trim()) return null;
  const items = raw
    .split(",")
    .map((s) => s.replace(/[^0-9]/g, ""))
    .filter(Boolean);
  return items.length > 0 ? new Set(items) : null;
}

export const config: BotConfig = {
  authDir: path.resolve(process.cwd(), "auth_info"),
  tmpDir: path.resolve(process.cwd(), "tmp"),
  ffmpegThreads: Math.max(0, Number(process.env.FFMPEG_THREADS ?? 0)),
  ffmpegPreset: process.env.FFMPEG_PRESET || "superfast",
  maxInputMb: Math.max(10, Number(process.env.MAX_INPUT_MB || 2048)),
  statusMaxMb: Math.max(5, Number(process.env.STATUS_MAX_MB || 15.5)),
  statusSegmentSeconds: Math.max(15, Number(process.env.STATUS_SEGMENT_SECONDS || 60)),
  allowedNumbers: parseAllowedNumbers(process.env.ALLOWED_NUMBERS),
};
