# Irodori-TTS-Desktop

[简体中文](README_zh.md)

A desktop app for Japanese speech generation and LoRA voice training, built with PySide6
and QFluentWidgets on a pinned [Irodori-TTS](https://github.com/Aratako/Irodori-TTS).

## Features

- Generate speech with a base model or a trained voice, from a voice description and
  reference recordings. Each model remembers the settings last used with it.
- Use several base models side by side: Irodori-TTS v4.1 Small, v4 Large, and base models
  imported from disk. A voice runs on the installed base it was trained for.
- Read long text in segments, and insert the model's emoji style tags from a palette.
- Generate with less video memory, or faster with a 4-step model.
- Import recordings without transcripts: one model writes them, a second one cross-checks
  the readings, and only the recordings where they disagree need review.
- Train a LoRA voice with settings recommended from your recordings and your GPU; stop,
  resume, train a finished voice further, and listen to samples while it trains.
- Keep a generation history and export audio, voices or whole projects.
- English and Simplified Chinese interface, light and dark themes.

## Requirements

Windows x64 with an NVIDIA GPU and a current driver. Speech input is Japanese.
Plan disk space for the models (about 3.5 GB for v4.1 Small, 13 GB more for v4 Large, plus
2–5 GB per transcription model) and for training checkpoints.

## Run the package

Extract `Irodori-TTS-Desktop.7z` (Windows 11 opens it directly; otherwise use 7-Zip) and run
`Irodori-TTS-Desktop.exe`. Keep the folder whole; the package brings its own Python and needs
nothing else installed.

## Run from source

```powershell
git submodule update --init --recursive
uv sync --python 3.10 --extra cu128
cd backend
. ./local-env.ps1
.venv/Scripts/python.exe desktop_app.py
```

The first start opens **Getting started**, which checks the computer and downloads the
v4.1 Small base model and the recommended transcription models; a stopped download continues where
it ended. Without network access, use **Import model files** with a model package (.zip or
.7z; for a split 7z, its .7z.001 with the other parts beside it) or a folder of model files, for example one exported on another computer
(**Settings → Export downloaded models**). Every file is checked before it is used. A short tour shows where things are;
**Settings → Start the tour again** repeats it.

1. Try the default voice on **Generate**.
2. On **Models**, create a **New model** and **Import recordings**; transcripts are written
   automatically. Recordings with CSV or TXT transcripts can be imported as well.
3. Check the recordings marked **Needs review**.
4. On the **Training** tab, take the recommended settings and start; preprocessing runs
   first when needed.
5. Use **Generate sample** on a saved checkpoint to listen while training, then generate
   and export with the finished voice.

Use recordings you have the right to use. The included examples are synthetic.

### Base models

A base model is identified by its architecture, the model shape its checkpoint records. A
trained voice runs on any installed base of the architecture it was trained on, so a newer
version of a base keeps every voice working; Generate notes when a voice was trained on
another version. A voice whose base is not installed names the base to download, or asks for
the base it was trained on to be imported.

- **Irodori-TTS v4.1 Small** (about 3.5 GB): the default, downloaded in **Getting started**.
- **Irodori-TTS v4 Large** (about 13 GB): optional; slower and needs much more video memory
  (training needs a 16 GB card or more). It is used under the
  [Gemma terms of use](https://huggingface.co/Aratako/Irodori-TTS-v4-Large/blob/main/GEMMA_TERMS_OF_USE.md).
- **Settings → Import base model** adds a base from a folder or a `.safetensors` file whose
  `tokenizer/` folder sits beside it; quantized checkpoints are accepted.

The catalog bases follow the latest commit of their Hugging Face repository; **Settings**
offers an update when a newer one is published. With two or more bases installed, Generate
lets the default voice choose its base; a new training run chooses the base it trains on and
keeps it.

**Settings → Download source** chooses where models and updates download from: Hugging Face;
the hf-mirror.com mirror, which serves the same files and versions; ModelScope; or a custom
address that serves the Hugging Face API. ModelScope keeps commits of its own, so with it
hf-mirror.com still lists the files and versions, and ModelScope sends each large file whose
SHA-256 matches; the other files come from hf-mirror.com. Only Hugging Face gets a Hugging Face
login. **Getting started** checks the connection to the chosen source.

**Settings → Generation model** chooses a variant for generating, for the bases whose variant
is downloaded in **Getting started**; the others use the model they have:

- **Less video memory** (Small about 0.9 GB, Large about 3.9 GB): generating short clips takes
  about 2.5 GB instead of 3.3 for Small, and 5.3 GB instead of 13.1 for Large.
- **Fast (4 steps)** (Small only, about 3.1 GB): 4 sampling steps instead of 40; the model sets
  its own steps and guidance.

**Getting started** lists each base's standard model and variants together as speech models:
any one of them is enough to generate. It checks each model against the graphics card's
memory for short clips. A
model too large for the card is marked with the memory it needs, and a less-video-memory model
that fits where its standard model does not is marked as recommended: Small's on a 4 GB card,
where the main button downloads it instead of the standard model, and Large's on 8 to 12 GB
cards. On a card that cannot hold the chosen model, Generate uses the base's less-video-memory
model when it is installed and fits, and says so. Reference recordings are rarely needed with a
trained voice and need up to about 2.5 GB more for a 30-second clip. A variant downloads with
or without the standard model. A base installed with variants only
generates, also with voices others trained on it, but cannot train; **Settings** lists it as
generation only. Trained voices work with their base's variants; training uses the base's
standard model, which **Getting started** downloads later when needed.

### Transcription models

Recordings longer than 12 seconds are cut at pauses.

| Model | Download / VRAM | Use it for |
|---|---|---|
| whisper-large-v3 (default) | 3.1 GB / ~8 GB | Most accurate readings; real and everyday speech |
| Qwen3-ASR-1.7B (default cross-check) | 4.7 GB / ~5 GB | Clean kanji and kana; a second opinion |
| anime-whisper | 3.0 GB / ~4 GB | Game and anime voices; writes many words in kana |
| Fun-ASR-Nano | 2.0 GB / ~4 GB | Smallest; misses more on game voices |

## Data

User data lives in the `data` folder next to `Irodori-TTS-Desktop.exe` (in a source checkout,
next to `desktop_app.py`). Use another location with `--data-dir path/to/data`. Keep a project's folder whole when moving or
backing it up.

## Local API and MCP

Scripts and AI clients on the same computer can generate speech through a local HTTP API. Switch
on **Local API** in Settings (off by default; port 7863 unless changed). The API listens on
`127.0.0.1` only and has no password, so turn it on only on a computer you trust. It works only
while the app is open, and runs one task at a time (`409` while another task is running). Omitted
settings use the chosen voice's saved settings from the Generate page.

| Endpoint | Purpose |
| --- | --- |
| `GET /v1/status` | App version, whether it is busy, whether the speech models are ready |
| `GET /v1/voices` | The default voice and the trained voices (`id`, `name`, `base`) |
| `POST /v1/generate` | `{"text": "…", "voice_id": null, "caption": "…", "seed": 1, "steps": 40}` → `{"task_id": "…"}` |
| `POST /v1/batch` | `{"items": [{"text": "…", "caption": "…", "file_name": "a"}], "voice_id": null}` → `{"task_id": "…"}` |
| `GET /v1/tasks/{id}` | Status, progress, and the finished records with `audio_url`, also those a stopped batch finished |
| `POST /v1/tasks/{id}/cancel` | Stop the task at the next safe point |
| `GET /v1/audio/{record_id}` | The WAV of a generated record |

Other optional settings: `seconds`, `duration_scale`, `cfg_text`, `cfg_caption`, `cfg_speaker`,
`speaker_strength`, `trim_tail`, `num_candidates` (single generation only). Errors are
`{"error": "…"}` with status 400, 404, 409, 500 or 503. POST bodies must be JSON
(`Content-Type: application/json`).

```bash
curl -X POST http://127.0.0.1:7863/v1/generate -H "Content-Type: application/json" -d "{\"text\": \"こんにちは\"}"
```

`backend/irodori_tts/mcp_server.py` is a stdio [MCP](https://modelcontextprotocol.io) server that calls
this API with the standard library only. Its tools are `list_voices`, `synthesize` (waits and
saves a WAV file), `synthesize_batch` and `get_task`. Add it to an MCP client, for example:

```json
{
  "mcpServers": {
    "irodori-tts": {
      "command": "python",
      "args": ["-m", "irodori_tts.mcp_server", "--port", "7863"],
      "cwd": "path/to/Irodori-TTS-Desktop"
    }
  }
}
```

## Project layout

`backend/third_party/Irodori-TTS` is a submodule holding our
[fork](https://github.com/normalllll/Irodori-TTS) of the original project, where changes to the
computation code live. This repository holds only the desktop app; `irodori_cli.py infer` and
`irodori_cli.py train` run the fork's command-line tools. Development notes are in
[CONTRIBUTING.md](CONTRIBUTING.md).

## License

This project is licensed under GPL-3.0-only ([LICENSE](LICENSE)). It builds on
[Irodori-TTS](https://github.com/Aratako/Irodori-TTS) by Aratako, MIT licensed
(`backend/third_party/Irodori-TTS/LICENSE`). Models and other dependencies keep their own licenses. The package carries FFmpeg, GPLv3
(`runtime/ffmpeg/LICENSE.txt`), and 7-Zip (`runtime/7zip/License.txt`).
