# WhatsApp Video Encoder Bot

A standalone WhatsApp video encoding bot using **Baileys** + **FFmpeg**, inspired by [Shamanthnp1/WAstatus](https://github.com/Shamanthnp1/WAstatus) and tuned for running on an **Android phone (Termux / Xiaomi 13T)** or desktop.

## Features
- **HD Status Mode (default / `!status`)**: Encodes to 1080p max, 30 fps, H.264 (`libx264`), <= 15.5 MB per clip, and automatically splits videos longer than 60 seconds.
- **Resolution Presets**: `!1080p`, `!720p`, `!480p`
- **Target Size Compression**: `!compress <mb>` (e.g. `!compress 12`)
- **HEVC / H.265**: `!hevc` (sent as Document for maximum quality/size efficiency)
- **Audio & GIF**: `!mp3`, `!gif`
- **Reply Support**: Send a video first, then reply to it with any command.
- **Thermal-Safe Queue**: Processes 1 video at a time (`FFMPEG_THREADS=4`, `FFMPEG_PRESET=veryfast` by default) and cleans up temporary files automatically.

---

## Setup on Xiaomi 13T (Termux)

1. Install **Termux** from F-Droid or GitHub Releases (avoid the outdated Play Store version).
2. Update packages and install Node.js + FFmpeg:
   ```bash
   pkg update && pkg upgrade -y
   pkg install -y nodejs ffmpeg git
   ```
3. Copy or clone this `whatsapp-video-bot` folder onto your phone, then install and build:
   ```bash
   cd whatsapp-video-bot
   npm install
   npm run build
   ```
4. Acquire wake lock so Android doesn't sleep the process:
   ```bash
   termux-wake-lock
   ```
5. In Xiaomi HyperOS / MIUI settings:
   - Long-press **Termux** → *App info* → *Battery* → **No restrictions**
   - Open **Recent Apps** → long-press **Termux** → tap the **Lock** icon
6. Start the bot and scan the QR code with WhatsApp (*Linked Devices*):
   ```bash
   npm start
   ```

---

## Setup on Windows (Testing)

1. Install FFmpeg if not already installed:
   ```powershell
   winget install Gyan.FFmpeg
   ```
2. Install dependencies and run in dev mode:
   ```powershell
   npm install
   npm run dev
   ```

---

## Optional Environment Variables

| Variable | Default | Description |
| --- | --- | --- |
| `FFMPEG_THREADS` | `4` | CPU threads for FFmpeg (4 keeps phones cooler) |
| `FFMPEG_PRESET` | `veryfast` | x264/x265 speed preset |
| `MAX_INPUT_MB` | `250` | Maximum accepted input file size in MB |
| `STATUS_MAX_MB` | `15.5` | Target max MB per status segment |
| `STATUS_SEGMENT_SECONDS` | `60` | Auto-split duration for `!status` |
| `ALLOWED_NUMBERS` | *(empty)* | Comma-separated phone numbers allowed to use the bot |
