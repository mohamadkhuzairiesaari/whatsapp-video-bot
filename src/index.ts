import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { Boom } from "@hapi/boom";
import makeWASocket, {
  Browsers,
  DisconnectReason,
  downloadMediaMessage,
  fetchLatestBaileysVersion,
  proto,
  useMultiFileAuthState,
  WASocket,
} from "@whiskeysockets/baileys";
import pino from "pino";
import qrcode from "qrcode-terminal";
import { config } from "./config";
import { checkFfmpegAvailable, encodeImage, encodeMedia, EncodeMode } from "./encoder";
import { JobQueue } from "./queue";

const logger = pino({ level: "warn" });
const queue = new JobQueue();
const botSentIds = new Set<string>();

const HELP_TEXT = [
  "*🎬 Zairie Bot • Video Encoder*",
  "━━━━━━━━━━━━━━━",
  "",
  "Send a *video* or *picture* (or *Document* for best quality) with a command in the caption, or reply to one with:",
  "",
  "▸ `.hd` — HD Status (1080p 60fps, `<=15.5 MB`, auto-split >60s)",
  "▸ `.hd 2k` / `.hd 4k` — HD Status in 2K or 4K (60fps, `<=15.5 MB`)",
  "▸ `.4k` / `.1080p` / `.720p` / `.480p` — Resize & compress (`.4k` as document)",
  "▸ `.compress <mb>` — Target file size (e.g. `.compress 12`)",
  "▸ `.hevc` — Smaller H.265 file (sent as document)",
  "▸ `.mp3` — Extract audio as MP3",
  "▸ `.gif` — Convert up to 15s to GIF",
  "▸ `.help` — Show this menu",
].join("\n");

function trackBotMessage(sent?: proto.WebMessageInfo | null): void {
  const id = sent?.key?.id;
  if (!id) return;
  botSentIds.add(id);
  if (botSentIds.size > 500) {
    const first = botSentIds.values().next().value;
    if (first) botSentIds.delete(first);
  }
}

function parseCommand(text: string): EncodeMode | "help" | null {
  const clean = text.trim().toLowerCase();
  if (!clean) return null;
  if (clean === ".help" || clean === ".menu") return "help";
  if (clean === ".hd" || clean === ".hd 1080p") return { type: "status", maxHeight: 1080 };
  if (clean === ".hd 2k" || clean === ".hd 1440p") return { type: "status", maxHeight: 1440 };
  if (clean === ".hd 4k" || clean === ".hd 2160p") return { type: "status", maxHeight: 2160 };
  if (clean === ".4k" || clean === ".2160p") return { type: "resolution", height: 2160 };
  if (clean === ".1080p") return { type: "resolution", height: 1080 };
  if (clean === ".720p") return { type: "resolution", height: 720 };
  if (clean === ".480p") return { type: "resolution", height: 480 };
  if (clean === ".hevc" || clean === ".h265") return { type: "hevc" };
  if (clean === ".mp3" || clean === ".audio") return { type: "mp3" };
  if (clean === ".gif") return { type: "gif" };

  const compressMatch = clean.match(/^\.compress\s+(\d+(?:\.\d+)?)$/);
  if (compressMatch) {
    const mb = Math.max(2, Math.min(200, Number(compressMatch[1])));
    return { type: "compress", targetMb: mb };
  }

  return null;
}

function isAllowedSender(jid: string): boolean {
  if (!config.allowedNumbers) return true;
  const digits = jid.split("@")[0].replace(/[^0-9]/g, "");
  return config.allowedNumbers.has(digits);
}

function extractMediaMessage(msg: proto.IMessage | null | undefined): {
  target: proto.IWebMessageInfo | null;
  mediaKind: "video" | "image" | null;
  caption: string;
  sizeBytes: number;
} {
  if (!msg) return { target: null, mediaKind: null, caption: "", sizeBytes: 0 };

  if (msg.videoMessage) {
    return {
      target: { key: {}, message: { videoMessage: msg.videoMessage } },
      mediaKind: "video",
      caption: msg.videoMessage.caption || "",
      sizeBytes: Number(msg.videoMessage.fileLength || 0),
    };
  }

  if (msg.imageMessage) {
    return {
      target: { key: {}, message: { imageMessage: msg.imageMessage } },
      mediaKind: "image",
      caption: msg.imageMessage.caption || "",
      sizeBytes: Number(msg.imageMessage.fileLength || 0),
    };
  }

  if (msg.documentMessage && msg.documentMessage.mimetype?.startsWith("video/")) {
    return {
      target: { key: {}, message: { documentMessage: msg.documentMessage } },
      mediaKind: "video",
      caption: msg.documentMessage.caption || "",
      sizeBytes: Number(msg.documentMessage.fileLength || 0),
    };
  }

  if (msg.documentMessage && msg.documentMessage.mimetype?.startsWith("image/")) {
    return {
      target: { key: {}, message: { documentMessage: msg.documentMessage } },
      mediaKind: "image",
      caption: msg.documentMessage.caption || "",
      sizeBytes: Number(msg.documentMessage.fileLength || 0),
    };
  }

  // Support replying to a video/image/document message with a command (ignore replies to WhatsApp Statuses)
  const contextInfo = msg.extendedTextMessage?.contextInfo;
  const isStatusReply = contextInfo?.remoteJid === "status@broadcast";
  const quoted = isStatusReply ? undefined : contextInfo?.quotedMessage;
  const textCmd = msg.extendedTextMessage?.text || msg.conversation || "";
  if (quoted?.videoMessage) {
    return {
      target: { key: {}, message: { videoMessage: quoted.videoMessage } },
      mediaKind: "video",
      caption: textCmd,
      sizeBytes: Number(quoted.videoMessage.fileLength || 0),
    };
  }
  if (quoted?.imageMessage) {
    return {
      target: { key: {}, message: { imageMessage: quoted.imageMessage } },
      mediaKind: "image",
      caption: textCmd,
      sizeBytes: Number(quoted.imageMessage.fileLength || 0),
    };
  }
  if (quoted?.documentMessage && quoted.documentMessage.mimetype?.startsWith("video/")) {
    return {
      target: { key: {}, message: { documentMessage: quoted.documentMessage } },
      mediaKind: "video",
      caption: textCmd,
      sizeBytes: Number(quoted.documentMessage.fileLength || 0),
    };
  }
  if (quoted?.documentMessage && quoted.documentMessage.mimetype?.startsWith("image/")) {
    return {
      target: { key: {}, message: { documentMessage: quoted.documentMessage } },
      mediaKind: "image",
      caption: textCmd,
      sizeBytes: Number(quoted.documentMessage.fileLength || 0),
    };
  }

  return { target: null, mediaKind: null, caption: textCmd, sizeBytes: 0 };
}

async function handleIncomingMessage(sock: WASocket, m: proto.IWebMessageInfo): Promise<void> {
  const remoteJid = m.key.remoteJid;
  const msgId = m.key.id;
  if (!remoteJid || remoteJid === "status@broadcast" || remoteJid.endsWith("@g.us")) return;
  if (msgId && botSentIds.has(msgId)) return;
  if (!isAllowedSender(remoteJid)) return;

  const { target, mediaKind, caption, sizeBytes } = extractMediaMessage(m.message);
  if (target && !caption.trim()) return;
  const parsed = parseCommand(caption);

  if (!target) {
    if (parsed === "help") {
      const sent = await sock.sendMessage(remoteJid, { text: HELP_TEXT }, { quoted: m });
      trackBotMessage(sent);
    }
    return;
  }

  if (parsed === "help") {
    const sent = await sock.sendMessage(remoteJid, { text: HELP_TEXT }, { quoted: m });
    trackBotMessage(sent);
    return;
  }

  if (!parsed) {
    const sent = await sock.sendMessage(
      remoteJid,
      { text: "Unknown command. Send `.help` to see available video commands." },
      { quoted: m }
    );
    trackBotMessage(sent);
    return;
  }

  const maxBytes = config.maxInputMb * 1024 * 1024;
  if (sizeBytes > maxBytes) {
    const sent = await sock.sendMessage(
      remoteJid,
      { text: `File too large (${(sizeBytes / 1024 / 1024).toFixed(1)} MB). Max allowed is ${config.maxInputMb} MB.` },
      { quoted: m }
    );
    trackBotMessage(sent);
    return;
  }

  const jobId = crypto.randomUUID().slice(0, 8);
  const jobDir = path.join(config.tmpDir, jobId);

  const position = queue.enqueue({
    id: jobId,
    run: async () => {
      await fs.mkdir(jobDir, { recursive: true });
      try {
        const processingMsg = await sock.sendMessage(
          remoteJid,
          { text: `⚙️ Downloading & encoding (${parsed.type})...` },
          { quoted: m }
        );
        trackBotMessage(processingMsg);

        const buffer = await downloadMediaMessage(
          target,
          "buffer",
          {},
          { logger, reuploadRequest: sock.updateMediaMessage }
        );

        const inputExt = mediaKind === "image" ? "input.img" : "input.mp4";
        const inputPath = path.join(jobDir, inputExt);
        await fs.writeFile(inputPath, buffer);

        const result =
          mediaKind === "image"
            ? await encodeImage(inputPath, jobDir, parsed)
            : await encodeMedia(inputPath, jobDir, parsed);

        for (let i = 0; i < result.files.length; i++) {
          const filePath = result.files[i];
          const stat = await fs.stat(filePath);
          const mb = (stat.size / 1024 / 1024).toFixed(2);
          const partLabel =
            result.files.length > 1 ? ` (Part ${i + 1}/${result.files.length})` : "";
          const outCaption = `✅ ${result.summary}${partLabel} • ${mb} MB`;

          const data = await fs.readFile(filePath);
          let sent: proto.WebMessageInfo | undefined;

          if (result.mimeType === "audio/mpeg") {
            sent = await sock.sendMessage(
              remoteJid,
              { audio: data, mimetype: "audio/mpeg", fileName: path.basename(filePath) },
              { quoted: m }
            );
          } else if (result.sendAsDocument) {
            sent = await sock.sendMessage(
              remoteJid,
              {
                document: data,
                mimetype: result.mimeType,
                fileName: path.basename(filePath),
                caption: outCaption,
              },
              { quoted: m }
            );
          } else if (result.mimeType.startsWith("image/")) {
            sent = await sock.sendMessage(
              remoteJid,
              { image: data, caption: outCaption },
              { quoted: m }
            );
          } else {
            sent = await sock.sendMessage(
              remoteJid,
              { video: data, mimetype: "video/mp4", caption: outCaption },
              { quoted: m }
            );
          }
          trackBotMessage(sent);
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        console.error(`[Job ${jobId}] Error:`, message);
        const sent = await sock.sendMessage(
          remoteJid,
          { text: `❌ Encoding failed:\n${message.slice(0, 400)}` },
          { quoted: m }
        );
        trackBotMessage(sent);
      } finally {
        await fs.rm(jobDir, { recursive: true, force: true }).catch(() => {});
      }
    },
  });

  if (position > 1) {
    const queuedMsg = await sock.sendMessage(
      remoteJid,
      { text: `⏳ Added to queue (position #${position})...` },
      { quoted: m }
    );
    trackBotMessage(queuedMsg);
  }
}

async function startBot(): Promise<void> {
  const hasFfmpeg = await checkFfmpegAvailable();
  if (!hasFfmpeg) {
    console.error("ERROR: ffmpeg and ffprobe must be installed and available in PATH.");
    console.error("  • Termux (Android): pkg install ffmpeg");
    console.error("  • Windows: winget install Gyan.FFmpeg");
    process.exit(1);
  }

  await fs.mkdir(config.authDir, { recursive: true });
  await fs.mkdir(config.tmpDir, { recursive: true });

  const { state, saveCreds } = await useMultiFileAuthState(config.authDir);
  const { version } = await fetchLatestBaileysVersion();

  const sock = makeWASocket({
    version,
    logger,
    auth: state,
    browser: Browsers.ubuntu("Chrome"),
    printQRInTerminal: false,
  });

  sock.ev.on("creds.update", saveCreds);

  sock.ev.on("connection.update", (update) => {
    const { connection, lastDisconnect, qr } = update;
    if (qr) {
      console.log("\nScan this QR code with WhatsApp (Linked Devices):\n");
      qrcode.generate(qr, { small: true });
    }

    if (connection === "close") {
      const statusCode = (lastDisconnect?.error as Boom | undefined)?.output?.statusCode;
      const shouldReconnect = statusCode !== DisconnectReason.loggedOut;
      console.log(`Connection closed (status=${statusCode}). Reconnecting=${shouldReconnect}`);
      if (shouldReconnect) {
        setTimeout(() => {
          void startBot();
        }, 2000);
      } else {
        console.log("Logged out. Delete auth_info/ and restart to scan a new QR code.");
      }
    } else if (connection === "open") {
      console.log(
        `✅ WhatsApp Video Bot connected! (threads=${config.ffmpegThreads}, preset=${config.ffmpegPreset})`
      );
    }
  });

  sock.ev.on("messages.upsert", async ({ messages, type }) => {
    if (type !== "notify") return;
    for (const msg of messages) {
      await handleIncomingMessage(sock, msg);
    }
  });
}

void startBot();
