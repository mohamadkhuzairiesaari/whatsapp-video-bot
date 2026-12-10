# WhatsApp Video Encoder Bot

A WhatsApp bot that re-encodes the videos and pictures you send it, built on **Baileys** and **FFmpeg**. It is inspired by [Shamanthnp1/WAstatus](https://github.com/Shamanthnp1/WAstatus) and tuned to run on an Android phone (Termux on a Xiaomi 13T) or on a desktop.

## Commands

Send a video or picture with a command as the caption, or reply to one with the command. Sending media as a Document keeps the most quality. A video or picture with no caption is treated as `.hd`.

| Command | Video | Picture |
| --- | --- | --- |
| `.hd` (or no caption) | HD Status: up to 1080p, 60 fps, H.264, at most 15.5 MB per clip. Videos longer than 60 seconds are split into parts. | JPEG up to 1080p |
| `.hd 2k`, `.hd 4k` | HD Status at up to 1440p or 2160p | JPEG up to 1440p or 2160p |
| `.1080p`, `.720p`, `.480p` | Resize and compress (H.264) | Resize |
| `.4k` | Resize to 2160p, sent as a document | Resize to 2160p, sent as a document |
| `.compress <mb>` | Aim for a file size, for example `.compress 12` (2 to 200 MB) | Smaller JPEG, up to 1440p |
| `.hevc` | H.265 file, sent as a document | Same as `.hd` |
| `.mp3` | Extract the audio as MP3 | Same as `.hd` |
| `.gif` | First 15 seconds as a GIF | Same as `.hd` |
| `.help` | Show the command list | Show the command list |

Jobs run one at a time in a queue, so a phone does not overheat. Temporary files are deleted after each job. Replies to WhatsApp Status updates are ignored.

## Setup on Android (Termux)

1. Install **Termux** from F-Droid or GitHub Releases. The Play Store version is outdated.
2. Install Node.js, FFmpeg and git:
   ```bash
   pkg update && pkg upgrade -y
   pkg install -y nodejs ffmpeg git
   ```
3. Clone this repository onto the phone, then install and build:
   ```bash
   cd whatsapp-video-bot
   npm install
   npm run build
   ```
4. Keep Android from putting the process to sleep:
   ```bash
   termux-wake-lock
   ```
5. In Xiaomi HyperOS or MIUI settings:
   - Long-press **Termux**, then *App info* > *Battery* > **No restrictions**.
   - Open **Recent Apps**, long-press **Termux** and tap the **Lock** icon.
6. Start the bot and scan the QR code from WhatsApp > *Linked Devices*:
   ```bash
   npm start
   ```

## Setup on Windows (testing)

1. Install FFmpeg, then open a new terminal so it is on PATH:
   ```powershell
   winget install Gyan.FFmpeg
   ```
2. Install the dependencies and run from source:
   ```powershell
   npm install
   npm run dev
   ```

The WhatsApp session is saved in `auth_info/`. If the account is logged out, delete that folder and start the bot again to get a new QR code.

## Environment variables

All are optional. Set them in the shell before starting the bot; a `.env` file is not read.

| Variable | Default | Description |
| --- | --- | --- |
| `FFMPEG_THREADS` | `0` | CPU threads for FFmpeg. `0` lets FFmpeg choose. Set `4` to keep a phone cooler. |
| `FFMPEG_PRESET` | `superfast` | x264 and x265 speed preset |
| `MAX_INPUT_MB` | `2048` | Largest input file accepted, in MB |
| `STATUS_MAX_MB` | `15.5` | Size limit per HD Status clip, in MB |
| `STATUS_SEGMENT_SECONDS` | `60` | Length of each part when HD Status splits a video |
| `ALLOWED_NUMBERS` | empty | Comma-separated phone numbers allowed to use the bot. Empty allows everyone. |
