# Irodori-TTS-Desktop

[简体中文](README_zh.md)

A Windows desktop app for Japanese speech generation and LoRA voice training on a pinned
[Irodori-TTS](https://github.com/Aratako/Irodori-TTS) v5.

## Features

- Generate speech with the base model or a trained voice. The voice comes from reference audio
  or from a written description of the voice; a second description sets how the line is said.
- Write tone, sound and pause tags in a tag editor: tags show as labels in the interface
  language, `[` completes a tag, an insert panel lists them by group, a selection can be wrapped
  in a range tag, and the text is checked as you type. The saved text is exactly what the model
  reads.
- Several takes per generation, a history with filtering, reuse of earlier settings, and batch
  generation from pasted lines or a CSV file.
- Import recordings without transcripts: one model writes them, a second one cross-checks the
  readings, and only the recordings where they disagree need review.
- Train a LoRA voice with settings recommended from your recordings and your GPU; follow the
  loss curve, stop and resume, listen to samples of saved checkpoints, and keep any checkpoint
  as a model of its own.
- Export audio, trained models and whole projects; import models others exported.
- English and Simplified Chinese, light and dark themes.

## Requirements

Windows 10 or 11 x64 with an NVIDIA GPU and a current driver. Speech input is Japanese. Plan
disk space for the models (about 4.7 GB for v5 Small, 1.4 GB for its less-video-memory model,
plus 2–5 GB per transcription model) and for training checkpoints.

## Install

Run `Irodori TTS Desktop_<version>_x64-setup.exe`. It installs for the current user and needs
no administrator rights; the app brings its own Python and needs nothing else installed. Its
data and downloads are kept in the installation folder (see [Data](#data)).

## Run from source

Needs [uv](https://docs.astral.sh/uv/), [Bun](https://bun.sh/) and Rust (MSVC toolchain).

```powershell
git submodule update --init --recursive
cd backend
uv sync --python 3.12 --extra cu128
cd ../app
bun install
bun tauri dev
```

The app starts the backend from `backend/.venv`. Development details are in
[CONTRIBUTING.md](CONTRIBUTING.md).

## First steps

The first start opens **Getting started**, which checks the computer and downloads the compute
environment (PyTorch with CUDA, about 2.6 GB, kept across app updates), the base model and the
recommended transcription models; downloads continue in the background and a stopped download
continues where it ended. Without network access, **Import from files** takes a base model
folder or `.safetensors` file whose `tokenizer/` folder sits beside it, and **Import wheels**
takes the `torch` and `torchaudio` wheel files the compute environment names.

1. Try the base model on **Generate**.
2. On **Models**, create a **New model** and import a folder of recordings; transcripts are
   written automatically. Recordings with CSV or TXT transcripts can be imported as well.
3. Check the recordings marked **Needs review**.
4. Start a training run; preprocessing runs first when needed.
5. Generate a sample from a saved checkpoint to listen while it trains, then generate and
   export with the finished voice.

Use recordings you have the right to use. The included examples are synthetic.

### Base models

A base model is identified by its architecture, the model shape its checkpoint records. A
trained voice runs on any installed base of the architecture it was trained on, so a newer
version of a base keeps every voice working. A voice whose base is not installed names the base
to download, or asks for the base it was trained on to be imported.

- **Irodori-TTS v5 Small** (about 4.7 GB): downloaded in **Getting started**. Generating short
  clips takes about 5.6 GB of video memory; training takes about 6 GB.
- **Less video memory** (about 1.4 GB, int8 weights): generates in about 3 GB. It generates
  with trained voices too, but cannot train; a base installed with only this model is listed as
  generation only.
- **Import base model** in Settings adds a base from a folder or a `.safetensors` file whose
  `tokenizer/` folder sits beside it.

Catalog bases follow the latest commit of their Hugging Face repository.

**Model download source** (on **Getting started** and in **Settings**) chooses where models and
updates come from: Hugging Face; the hf-mirror.com mirror, which serves the same files and
versions; ModelScope for the large files; or a custom address that serves the Hugging Face API.
**PyTorch download source** chooses where the compute environment comes from:
download.pytorch.org or the Aliyun, Nanjing University or Shanghai Jiao Tong University mirror;
a failed download moves on to the others.

### Transcription models

Recordings longer than 12 seconds are cut at pauses.

| Model | Download / VRAM | Use it for |
|---|---|---|
| whisper-large-v3 (default) | 3.1 GB / ~8 GB | Most accurate readings; real and everyday speech |
| Qwen3-ASR-1.7B (default cross-check) | 4.7 GB / ~5 GB | Clean kanji and kana; a second opinion |
| anime-whisper | 3.0 GB / ~4 GB | Game and anime voices; writes many words in kana |
| Fun-ASR-Nano | 2.0 GB / ~4 GB | Smallest; misses more on game voices |

## Data

An installed app keeps the user's data in the `data` folder beside `Irodori-TTS-Desktop.exe`,
and downloaded models and PyTorch in `resources`; uninstalling and updating keep both. A source checkout uses
`backend/data` and `backend/.cache`. Keep a project's folder whole when moving or backing it up.
**Settings** shows the folders, the space each item takes, and exports a diagnostics package
(environment, task records and crash logs; no recordings, transcripts or models).

## Local API and MCP

Scripts and AI clients on the same computer can generate speech through a local HTTP API.
Switch on **Local API** in Settings (off by default; port 7863 unless changed). The API listens
on `127.0.0.1` only and has no password, so turn it on only on a computer you trust. It works
only while the app is open, and runs one task at a time (`409` while another task is running).
Omitted settings use the chosen voice's saved settings from the Generate page.

| Endpoint | Purpose |
| --- | --- |
| `GET /v1/status` | App version, whether it is busy, whether the speech models are ready |
| `GET /v1/voices` | The base model and the trained voices (`id`, `name`, `base`, `ready`) |
| `POST /v1/generate` | `{"text": "…", "voice_id": null, "voice_caption": "…", "seed": 1}` → `{"task_id": "…"}` |
| `POST /v1/batch` | `{"items": [{"text": "…", "style_caption": "…", "file_name": "a"}], "voice_id": null}` → `{"task_id": "…"}` |
| `GET /v1/tasks/{id}` | Status, progress, and the finished records with `audio_url`, also those a stopped batch finished |
| `POST /v1/tasks/{id}/cancel` | Stop the task at the next safe point |
| `GET /v1/audio/{record_id}` | The WAV of a generated record |

Other optional settings: `style_caption`, `steps`, `num_candidates` (single generation only),
`seconds`, `duration_scale`, `cfg_text`, `cfg_voice`, `cfg_style`, `cfg_tag`, `cfg_speaker`,
`speaker_strength`, `trim_tail`. Errors are `{"error": "…"}` in English with status 400, 404,
409, 422, 500 or 503. POST bodies must be JSON (`Content-Type: application/json`).

```bash
curl -X POST http://127.0.0.1:7863/v1/generate -H "Content-Type: application/json" -d "{\"text\": \"こんにちは\"}"
```

`backend/irodori_tts/mcp_server.py` is a stdio [MCP](https://modelcontextprotocol.io) server
that calls this API with the standard library only. Its tools are `list_voices`, `synthesize`
(waits and saves a WAV file), `synthesize_batch` and `get_task`, which need the app, and three
that help an agent write the text without it: `search_tags` (wordings of the model's training
data, most frequent first), `check_text` (broken or rare tags, and the amount of tags for the
situation and length) and `read_guide`. The server hands the client the agent guide,
[skills/irodori-tts-desktop/SKILL.md](skills/irodori-tts-desktop/SKILL.md), which agents in a
checkout can also read directly. Add it to an MCP client, for example:

```json
{
  "mcpServers": {
    "irodori-tts": {
      "command": "python",
      "args": ["-m", "irodori_tts.mcp_server", "--port", "7863"],
      "cwd": "path/to/Irodori-TTS-Desktop/backend"
    }
  }
}
```

## Project layout

- `app/`: the desktop app, Tauri 2 with a React frontend. It starts the Python backend and talks
  to it over HTTP and a WebSocket on `127.0.0.1`.
- `backend/`: the Python backend (`irodori_tts/server`), the worker processes that generate,
  preprocess and train, and `irodori_cli.py infer|train` for the fork's command-line tools.
- `skills/irodori-tts-desktop`: the agent guide and its tag vocabulary pages.
  `backend/scripts/build_tag_vocabulary.py` writes the pages and
  `backend/irodori_tts/desktop/tags/vocabulary.json` from the fork's `docs/tags.csv`.
- `backend/third_party/Irodori-TTS`: a submodule holding our
  [fork](https://github.com/normalllll/Irodori-TTS) of the original project, where changes to
  the computation code live.

## License

This project is licensed under GPL-3.0-only ([LICENSE](LICENSE)). It builds on
[Irodori-TTS](https://github.com/Aratako/Irodori-TTS) by Aratako, MIT licensed
(`backend/third_party/Irodori-TTS/LICENSE`). Models and other dependencies keep their own
licenses. The installed app carries FFmpeg, GPLv3 (`runtime/ffmpeg/LICENSE.txt`), and 7-Zip
(`runtime/7zip/License.txt`).
