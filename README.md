# Irodori-TTS-Desktop

[简体中文](README_zh.md)

A Windows desktop app that speaks Japanese with [Irodori-TTS](https://github.com/Aratako/Irodori-TTS)
v5, and trains new voices from your own recordings. No code to write and no Python environment
to set up yourself.

## What it does

- **Generate speech**: type Japanese text, pick a voice, listen and export. A voice comes from a
  reference recording or from a sentence that describes it ("a gentle young woman"); another
  sentence can describe how the line is said ("quietly, shyly").
- **Shape the delivery**: put tone, sound and pause tags in the text, such as "gentle, breathy"
  at the start or a sigh or a soft laugh in the middle. The editor shows them as labels, offers
  them when you type `[`, lists them by group in an insert panel and flags mistakes at once.
- **Several takes and batches**: generate a few versions of a line to choose from, or many lines
  at once from pasted text or a CSV file. The history can be filtered by text or voice, exported
  many at a time, and its settings reused.
- **Train your own voice**: import a folder of recordings; the app writes each recording's text,
  points out the ones that may be wrong for you to check, and recommends training settings for
  your recordings and graphics card. Follow the progress, stop and resume at any time, and
  compare samples of the versions saved along the way.
- **Export and share**: audio, trained voices and whole projects; import voices others exported.
  Models can be put into categories of your own.
- English and Simplified Chinese interface, light and dark themes.

## What you need

- Windows 10 or 11, 64-bit
- An NVIDIA graphics card with a current driver: about 3–6 GB of video memory to generate,
  about 6 GB to train
- Disk space: about 2.6 GB for the compute environment, 4.7 GB for the base model, 2–5 GB per
  transcription model, and room for training results
- Japanese text to speak; the interface itself is English or Chinese

## Running it

There is no published installer; run it from source. Install [uv](https://docs.astral.sh/uv/),
[Bun](https://bun.sh/) and Rust (MSVC toolchain), then:

```powershell
git clone --recursive https://github.com/normalllll/Irodori-TTS-Desktop.git
cd Irodori-TTS-Desktop/backend
uv sync --locked --python 3.12 --extra cu128
cd ../app
bun install
bun tauri dev
```

Later starts need only `bun tauri dev` in the `app` folder. To build an installer yourself, see
[CONTRIBUTING.md](CONTRIBUTING.md#building-the-installer).

## First steps

The first start opens **Getting started**. It checks the computer and downloads the compute
environment (PyTorch with CUDA), the base model and the recommended transcription models, in
the background and resuming where a download stopped. If downloads are slow, choose another
source on the same page (Hugging Face, the hf-mirror mirror or ModelScope; for PyTorch, the
official site or mirrors in China). Offline, **Import from files** and **Import wheels** take
models and wheel files downloaded elsewhere.

Then:

1. Try a few lines with the base model on the **Generate** page.
2. For a voice of your own, click **New model** on the **Models** page and import a folder of
   recordings (with CSV or TXT transcripts, or without: the text is written for you).
3. Correct the recordings marked **Needs review**.
4. Click **Generate recommended settings**, then start training.
5. While it trains, generate samples with the saved versions. When it is done, choose the voice
   on the **Generate** page.

Use only recordings you have the right to use. The bundled example audio is synthetic.

### Base models

- **Irodori-TTS v5 Small** (about 4.7 GB): for generating and training.
- **Less video memory** (about 1.4 GB): generates on cards with 3–4 GB; cannot train.

A trained voice works with any installed base model of the same structure, so voices keep
working after a base model update. When a voice needs a base model that is missing, the app
says which one to download.

### Transcription models

They write the text of recordings imported without one. Recordings longer than 12 seconds are
cut at pauses. A long recording imported with a CSV or TXT transcript is cut too: the model only
finds which part of the transcript each piece holds, the text stays as written, and a piece that
does not match is marked for review.

Choose the model that writes and, if you like, a second one that checks it, in **Settings** or
where you import. Any one of them is enough: without a second one, texts that may be wrong are
not pointed out. Nothing is downloaded before you agree to it, and texts you corrected are only
replaced when you say so.

| Model | Download / video memory | Best for |
|---|---|---|
| whisper-large-v3 (default) | 3.1 GB / about 8 GB | The most accurate readings; real voices and everyday speech |
| Qwen3-ASR-1.7B (default cross-check) | 4.7 GB / about 5 GB | Standard kanji and kana; a second opinion |
| anime-whisper | 3.0 GB / about 4 GB | Game and anime voices; writes many words in kana |
| Fun-ASR-Nano | 2.0 GB / about 4 GB | The smallest; more mistakes on game voices |

## Video memory and disk space

The model stays loaded after a generation so the next one starts at once. Click the status at the
top right to unload it, or have **Settings** unload it when idle. Base models and transcription
models you no longer need are deleted in **Settings**, which says what each frees.

Exported files are named after the voice and the time. **Settings** can add the start of the line.

## Where your data is

Run from source, your projects, generations and trained voices are in `backend/data`, and the
downloaded models and compute environment in `backend/.cache`. In an installer you built and
installed, they are the `data` and `resources` folders of the installation folder, kept across
uninstalls and updates. To back up or move everything, copy both folders whole. **Settings**
shows how much space each takes, and can export a diagnostics package (environment, task records
and error logs; no recordings, texts or models) when something goes wrong.

A project from an older version is brought to the current folder layout when it is first opened:
recordings get their file names back (`recordings/`). Its description from before stays beside it
as `project.v1.json`. A project that cannot be updated, or whose folder is gone, is listed with
the reason; the others work on.

## For agents and scripts

This part is for AI agents and script authors. With this section and
[skills/irodori-tts-desktop/SKILL.md](skills/irodori-tts-desktop/SKILL.md) you can generate
speech and train voices without looking up what each parameter means.

### Ways in

| Way | Does | Needs |
|---|---|---|
| MCP server | Generate, batches, tasks; look up tag wordings, check a text, read guides | The app open with **Local API** on in **Settings** for generation; the tag tools need nothing |
| Local HTTP API | Generate, batches, tasks, audio | The same, on `127.0.0.1:7863` |
| `irodori_cli.py` | Inference and training without the app | Run in `backend/` with `.venv/Scripts/python.exe` |

MCP client configuration (`cwd` is this repository's `backend` folder):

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

MCP tools:
- `list_voices`: the voices available.
- `synthesize`: generate one line, wait for it and save the WAV.
- `synthesize_batch`, `get_task`: generate many lines and follow the task.
- `search_tags`: tag wordings the model knows, most frequent first.
- `check_text`: check a text before generating it: broken or rare tags, and whether the number
  of tags suits the situation and length.
- `read_guide`: read a guide by name.

The server hands SKILL.md to the client as its instructions.

### Generating

**Tagging the text matters most**: untagged text comes out flat, even with an emotional Style
caption. The rules, wordings by situation and the index of the vocabulary are in SKILL.md. Run
`check_text` before every generation.

The local API runs one compute task at a time and answers `409` while another runs (a model
download runs beside it); it listens on this computer only and has no password. Settings left
out take the values the app saved for that voice on the Generate page.

| Parameter | Default | Meaning and use |
|---|---|---|
| `text` | required | Japanese text with its tags; up to about 60 seconds of speech |
| `voice_id` | base model | An `id` from `list_voices`; trained voices are listed there too |
| `voice_caption` | the voice's saved one | Who speaks (gender, age, timbre) in one sentence. Leave it out when the user said nothing about the voice. Refused when the voice has reference audio set in the app |
| `style_caption` | the voice's saved one | How the whole line is delivered (emotion, pace, energy); optional |
| `seed` | `-1` (random) | A fixed seed repeats a result. For lines that matter, generate with 2–4 seeds and let the user choose |
| `num_candidates` | `1` | How many takes one generation returns (1–4); not for batches |
| `steps` | `40` | Sampling steps; rarely worth changing. The fast (MeanFlow) model always uses its own |
| `seconds` | `0` (automatic) | Forces the length. Only for an exact duration: too short rushes or cuts words, too long adds silence |
| `duration_scale` | `1.0` | Overall speaking rate; for small corrections, 0.9–1.1 |
| `cfg_text` | `3` | How closely the speech follows the text |
| `cfg_voice` | `3` | How closely it follows `voice_caption` |
| `cfg_style` | `5` | How closely it follows `style_caption` |
| `cfg_tag` | `5` | How closely it follows the tags; raise to 6–7 first when a tag has no effect |
| `cfg_speaker` | `5` | How close the voice stays to the reference audio |
| `speaker_strength` | `1.0` | 1–1.5; above 1 pulls the voice harder toward the reference audio. No effect on the fast model |
| `trim_tail` | `true` | Cuts the silence the model leaves after the speech |

Each `cfg_*` follows its input more closely the higher it is, and sounds less natural: too high
turns harsh or distorted. The defaults are the balance. Change one only for a concrete problem,
one at a time, by about 1, and tell the user what you changed.

Local API endpoints:

| Endpoint | Purpose |
| --- | --- |
| `GET /v1/status` | App version, whether it is busy, whether the speech model is ready |
| `GET /v1/voices` | The voices (`id`, `name`, `base`, `ready`) |
| `POST /v1/generate` | `{"text": "…", "voice_id": null, …}` → `{"task_id": "…"}` |
| `POST /v1/batch` | `{"items": ["…", {"text": "…", "style_caption": "…", "file_name": "a"}], …}` → `{"task_id": "…"}` |
| `GET /v1/tasks/{id}` | Status, progress, and the finished records with their `audio_url` |
| `POST /v1/tasks/{id}/cancel` | Stops the task at its next safe point |
| `GET /v1/audio/{record_id}` | The WAV of a record |

Request bodies are JSON; errors come back as `{"error": "…"}`.

```bash
curl -X POST http://127.0.0.1:7863/v1/generate -H "Content-Type: application/json" -d "{\"text\": \"[gentle, reassuring]大丈夫だよ。\"}"
```

Without the app, infer from the command line. Option names are the parameter names with `--`,
such as `--cfg-scale-tag` or `--num-steps`; `read_guide("running")` explains them all:

```powershell
cd backend
.venv/Scripts/python.exe irodori_cli.py infer --hf-checkpoint Aratako/Irodori-TTS-v5-Small --text "[calm, gentle]こんにちは。" --output-wav out.wav
```

For a trained voice add `--lora-adapter <voice folder>`. A voice trained in the app is a
checkpoint folder under `backend/data/projects/<project>/runs/<run>/checkpoints/` (named like
`checkpoint_0001000`; the highest step is the newest); an imported voice is
`backend/data/voices/<name>/`.

### Training

The simplest way is for the user to train on the app's **Models** page; the local API does not
train. The app transcribes, checks, preprocesses, recommends settings, trains and saves
checkpoints, and the finished voice appears in `list_voices`. Recordings should be one person,
clean, without background music; long recordings are cut at pauses into pieces of 12 seconds or
less.

To train a LoRA from the command line, build a manifest as described under "Prepare the data" in
`read_guide("training")`, then run the command below. Its values are what the app recommends:

```powershell
cd backend
.venv/Scripts/python.exe irodori_cli.py train `
  --config third_party/Irodori-TTS/configs/train_v5_small_lora.yaml `
  --manifest path/to/train_manifest.jsonl `
  --init-checkpoint path/to/Irodori-TTS-v5-Small/model.safetensors `
  --output-dir path/to/run `
  --lr 1e-4 --lr-scheduler cosine `
  --batch-size 1 --gradient-accumulation-steps 8 --gradient-checkpointing `
  --max-steps N --warmup-steps W --save-every S --valid-every 0
```

| Option | Value | Why |
|---|---|---|
| `--max-steps N` | `min(ceil(100 × clips / 8), 3500)` | Each clip is seen about 100 times; a single speaker's loss levels off within a few thousand steps |
| `--warmup-steps W` | about 5% of N | |
| `--save-every S` | about N / 5 | About five checkpoints to compare by ear |
| `--batch-size` × `--gradient-accumulation-steps` | 8 together | With enough video memory the app uses 2×4, 4×2 or 8×1: faster, with slightly different results |
| `--lr 1e-4`, cosine | | The learning rate for the LoRA (r 16, alpha 32, the config's defaults) |
| `--valid-every 0` | | No held-out recordings; checkpoints are chosen by listening |

`--init-checkpoint` is the v5 Small `model.safetensors`. The app's download is in
`backend/.cache/huggingface/hub/models--Aratako--Irodori-TTS-v5-Small/snapshots/<revision>/`;
keep its `tokenizer/` folder beside it. Each checkpoint is a folder that works directly as
`--lora-adapter`. Continue an interrupted run with `--resume <checkpoint folder>`; with
`--stop-file <path>`, creating that file makes the run save a checkpoint and stop.

## Development

Layout, setup, checks and packaging are in [CONTRIBUTING.md](CONTRIBUTING.md). The computation
code lives in the `backend/third_party/Irodori-TTS` submodule, our
[fork](https://github.com/normalllll/Irodori-TTS) of the original project.

## License

This project is licensed under GPL-3.0-only ([LICENSE](LICENSE)). It builds on Aratako's
[Irodori-TTS](https://github.com/Aratako/Irodori-TTS), MIT licensed
(`backend/third_party/Irodori-TTS/LICENSE`). Models and other dependencies keep their own
licenses. The installer carries FFmpeg (GPLv3, `runtime/ffmpeg/LICENSE.txt`) and 7-Zip
(`runtime/7zip/License.txt`).
