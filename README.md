# Irodori-TTS-Desktop

[简体中文](README_zh.md)

A Windows desktop app that speaks Japanese with [Irodori-TTS](https://github.com/Aratako/Irodori-TTS)
v5, and trains LoRA models on your own recordings. No code to write and no Python environment
to set up yourself.

## What it does

- **Generate speech**: type Japanese text, pick the base model or a LoRA model, listen and export.
  Reference audio or a voice caption ("a gentle young woman") sets the voice; a style caption
  sets how the line is said ("quietly, shyly").
- **Shape the delivery**: put tone, non-verbal sound and pause tags in the text, such as "gentle, breathy"
  at the start or a sigh or a soft laugh in the middle. The editor offers
  them when you type `[`, lists them by group in an insert panel and flags mistakes at once.
- **Several takes and batches**: generate a few versions of a line to choose from, or many lines
  at once from pasted text or a CSV file. The history can be filtered by text or LoRA model, exported
  many at a time, and its parameters reused.
- **Train LoRA models**: import a folder of recordings; the app transcribes them with speech
  recognition (ASR), marks possible errors for you to review, and recommends training
  parameters for your recordings and graphics card. Follow the progress, stop and resume at any time, and
  compare samples of the checkpoints.
- **Export and share**: audio, LoRA models and whole projects; import LoRA models trained elsewhere.
  Projects and LoRA models can be put into categories.
- English and Simplified Chinese interface, light and dark themes.

## What you need

- Windows 10 or 11, 64-bit
- An NVIDIA graphics card with a current driver. Generating and training both need about
  8 GB of VRAM; with the INT8 quantized model, generating needs about 5 GB. VRAM figures here
  and in the app are for the whole card and leave room for the system
- Disk space: about 2.6 GB for the PyTorch runtime, 4.7 GB for the base model, 2–5 GB per
  ASR model, and room for training results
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

The first start opens **Start**. It checks the computer and downloads the PyTorch
runtime (with CUDA), the base model and the recommended ASR models, in
the background and resuming where a download stopped. If downloads are slow, choose another
source on the same page (Hugging Face, the hf-mirror mirror or ModelScope; for PyTorch, the
official site or mirrors in China). Offline, **Import from files** and **Import wheels** take
models and wheel files downloaded elsewhere.

Then:

1. Try a few lines with the base model on the **Generate** page.
2. To train a LoRA model, click **New project** on the **Models** page and import a folder of
   recordings of one speaker, with CSV or TXT transcripts or without: those are transcribed.
3. Correct the recordings marked **Needs review**.
4. Preprocess them, then start training with the recommended parameters.
5. While it trains, generate samples with its checkpoints. When it is done, choose the LoRA
   model on the **Generate** page.

Use only recordings you have the right to use. The bundled example audio is synthetic.

### Base models

- **Irodori-TTS v5 Small** (about 4.7 GB): for generating and training.
- **INT8 quantized** (about 1.4 GB): the same model with INT8 weights, which needs less VRAM.
  Generates on cards with 6 GB; cannot train.

A LoRA model works with any installed base model of the same architecture, so it keeps working
after a base model update. When its base model is missing, the app says which one to download.

### Speech recognition (ASR) models

They transcribe recordings imported without one. Recordings longer than 12 seconds are
cut at pauses. A long recording imported with a CSV or TXT transcript is cut too: the model only
finds which part of the transcript each piece holds, the text stays as written, and a piece that
does not match is marked for review.

Choose the model that transcribes and, if you like, a second one that cross-checks it, in
**Settings** or where you import. Qwen3-ASR-1.7B is recommended for transcribing and
whisper-large-v3 for the cross-check, and they are the defaults. The other two only have lower
VRAM use in their favor, at the cost of accuracy. Any one model is enough; without the cross-check, possible
recognition errors are not marked. Nothing is downloaded before you agree to it, and texts you
corrected are only replaced when you say so.

| Model | Download / VRAM | Notes |
|---|---|---|
| Qwen3-ASR-1.7B (recommended, default) | 4.7 GB / about 6 GB | Standard kanji and kana; real voices and everyday speech |
| whisper-large-v3 (recommended for the cross-check, default) | 3.1 GB / about 7 GB | Transcribes a second time and marks what differs |
| anime-whisper (not recommended) | 3.0 GB / about 4 GB | Less accurate; writes many words in kana |
| Fun-ASR-Nano (not recommended) | 2.0 GB / about 6 GB | Less accurate; more mistakes on game voices |

## VRAM and disk space

The model stays loaded after a generation so the next one starts at once. Click the status at the
top right to unload it, or have **Settings** unload it when idle. Base models and ASR
models you no longer need are deleted in **Settings**, which says what each frees.

Exported files are named after the LoRA model and the time. **Settings** can add the start of the
text.

A LoRA model is exported as `<name>-LoRA.zip`. The zip holds `adapter_config.json` and
`adapter_model.safetensors`, a standard PEFT LoRA that other tools can read, and, for this app,
`config.json` (the base model's architecture), `lora_model.json` (name, base model, training
step), `inference_settings.json` (its saved parameters, without reference audio) and
`avatar.png` when it has a picture. Zip, 7z and rar packages of PEFT checkpoints and an
`adapter_config.json` beside its weights can be imported.

## Where your data is

Run from source, your projects, generations and LoRA models are in `backend/data`, and the
downloaded models and PyTorch runtime in `backend/.cache`. In an installer you built and
installed, they are the `data` and `resources` folders of the installation folder, kept across
uninstalls and updates. Stop training before you update; the installer checks and asks you to if
it is still running. To back up or move everything, copy both folders whole. **Settings**
shows how much space each takes, and can export a diagnostics package (environment, task records
and error logs; no recordings, texts or models) when something goes wrong.

A project from an older version is brought to the current folder layout when it is first opened:
recordings get their file names back (`recordings/`). Its description from before stays beside it
as `project.v1.json`. A project that cannot be updated, or whose folder is gone, is listed with
the reason; the others work on.

**An updated project cannot be opened by an older version of the app**, and putting
`project.v1.json` back alone does not change that: the recordings have moved. If you want to be
able to go back, copy the whole data folder before you update the app, and with it the folders of
projects you keep elsewhere. To go back, restore those copies.

## Upgrading from a version that called LoRA models "voices"

This is a breaking change for scripts, MCP clients and anything that reads the data folder. The
old names are refused with an error that gives the new one; nothing runs under an old name.

| Where | Before | Now |
|---|---|---|
| MCP tool | `list_voices` | `list_lora_models` (LoRA models only), `list_base_models` |
| MCP and HTTP parameter | `voice_id` | `lora_model_id` |
| HTTP path | `GET /v1/voices` | `GET /v1/lora-models`, `GET /v1/base-models` |
| Answer of the list | `voices[]` with `base`, and an entry with `id: null` for the base model | `lora_models[]` with `base_id`, `base_name`, `project_name`, `step`; no entry for the base model |
| Other parameters | unknown ones were ignored | unknown ones are refused, in the body and in the address |
| Data folder | `voices/<id>/voice.json` | `lora_models/<id>/lora_model.json` |
| `generation.json`, `task.json`, `request.json` | `voice`, `voice_id` | `lora_model`, `lora_model_id` |

`voice_caption`, `voice_captions`, `cfg_voice` and `cfg_scale_voice` keep their names: they
describe the sound of a voice.

Find old names in your scripts, MCP configuration and prompts:

```bash
grep -rnE "list_voices|voice_id|/v1/voices|voice\.json" path/to/your/files
```

```powershell
Get-ChildItem path\to\your\files -Recurse -File | Select-String "list_voices|voice_id|/v1/voices|voice\.json"
```

Update the app and the MCP server together (they are in the same repository) and restart both;
the server refuses an app with another API version.

The data folder is converted once, at the first start. Every file that is rewritten is first
copied to `backup-data-v1` in the data folder. An interrupted conversion goes on at the next
start, and a file another program holds open is tried again then. To go back to the older
version, close the app, rename `lora_models` to `voices`, copy the contents of `backup-data-v1`
over the data folder and delete `data.json`. This brings back LoRA models, generations and
settings but **not projects**: once updated they no longer open in the older version, and only a
copy made before the update brings them back (see [Where your data is](#where-your-data-is)).

A `.irovoice` file exported earlier is an ordinary zip: rename it to `.zip` to import it. The
name and training step recorded in it are lost (the LoRA model takes the name of the file); the
saved parameters and the picture are kept.

## For agents and scripts

This part is for AI agents and script authors. With this section and
[skills/irodori-tts-desktop/SKILL.md](skills/irodori-tts-desktop/SKILL.md) you can generate
speech and train LoRA models without looking up what each parameter means.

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
- `list_lora_models`: the trained and imported LoRA models.
- `list_base_models`: the installed base models and which one is selected.
- `synthesize`: generate one line, wait for it and save the WAV.
- `synthesize_batch`, `get_task`: generate many lines and follow the task.
- `search_tags`: tag wordings the model knows, most frequent first.
- `check_text`: check a text before generating it: broken or rare tags, and whether the number
  of tags suits the situation and length.
- `read_guide`: read a guide by name.

The server hands SKILL.md to the client as its instructions, after a note about the renamed tools
and parameters.

### Generating

**Tagging the text matters most**: untagged text comes out flat, even with an emotional Style
caption. The rules, wordings by situation and the index of the vocabulary are in SKILL.md. Run
`check_text` before every generation.

The local API runs one compute task at a time and answers `409` while another runs (a model
download runs beside it); it listens on this computer only and has no password. Parameters
left out take the values saved for that LoRA model (or the base model) on the Generate page.
Unknown parameters are refused.

| Parameter | Default | Meaning and use |
|---|---|---|
| `text` | required | Japanese text with its tags; up to about 60 seconds of speech |
| `lora_model_id` | none | An `id` from `list_lora_models`. Leave it out to speak with the base model |
| `voice_caption` | the saved one | Voice caption: who speaks (gender, age, timbre) in one sentence. Leave it out when the user said nothing about the voice. Refused when reference audio is set in the app |
| `style_caption` | the saved one | Style caption: how the whole line is delivered (emotion, pace, energy); optional |
| `seed` | `-1` (random) | A fixed seed repeats a result. For lines that matter, generate with 2–4 seeds and let the user choose |
| `num_candidates` | `1` | How many candidates one generation returns (1–4); not for batches |
| `steps` | `40` | Sampling steps; rarely worth changing. The fast (MeanFlow) model always uses its own |
| `seconds` | `0` (automatic) | Forces the length. Only for an exact duration: too short rushes or cuts words, too long adds silence |
| `duration_scale` | `1.0` | Overall speaking rate; for small corrections, 0.9–1.1 |
| `cfg_text` | `3` | CFG scale of the text condition |
| `cfg_voice` | `3` | CFG scale of the voice caption |
| `cfg_style` | `5` | CFG scale of the style caption |
| `cfg_tag` | `5` | CFG scale of the tags; raise to 6–7 first when a tag has no effect |
| `cfg_speaker` | `5` | CFG scale of the speaker condition (reference audio) |
| `speaker_strength` | `1.0` | 1–1.5; above 1 pulls the voice harder toward the reference audio. No effect on the fast model |
| `trim_tail` | `true` | Cuts the silence the model leaves after the speech |

The higher a CFG scale, the more closely the speech follows that condition and the less natural
it sounds; too high a value distorts it. The defaults are the balance. Change one only for a concrete problem,
one at a time, by about 1, and tell the user what you changed.

Local API endpoints:

| Endpoint | Purpose |
| --- | --- |
| `GET /v1/status` | App version, `api_version`, whether it is busy, whether the base model is ready |
| `GET /v1/lora-models` | The LoRA models (`id`, `name`, `project_name`, `step`, `base_id`, `base_name`, `ready`) |
| `GET /v1/base-models` | The installed base models (`id`, `name`, `selected`) |
| `POST /v1/generate` | `{"text": "…", "lora_model_id": "…", …}` → `{"task_id": "…"}` |
| `POST /v1/batch` | `{"items": ["…", {"text": "…", "style_caption": "…", "file_name": "a"}], …}` → `{"task_id": "…"}` |
| `GET /v1/tasks/{id}` | Status, progress, and the finished records with their `audio_url` |
| `POST /v1/tasks/{id}/cancel` | Stops the task at its next safe point |
| `GET /v1/audio/{record_id}` | The WAV of a record |

Request bodies are JSON; errors come back as `{"error": "…"}`. A client that
depends on this API should check `api_version`, which is raised with every breaking change.

```bash
curl -X POST http://127.0.0.1:7863/v1/generate -H "Content-Type: application/json" -d "{\"text\": \"[gentle, reassuring]大丈夫だよ。\"}"
```

Without the app, infer from the command line. Option names are the parameter names with `--`,
such as `--cfg-scale-tag` or `--num-steps`; `read_guide("running")` explains them all:

```powershell
cd backend
.venv/Scripts/python.exe irodori_cli.py infer --hf-checkpoint Aratako/Irodori-TTS-v5-Small --text "[calm, gentle]こんにちは。" --output-wav out.wav
```

For a LoRA model add `--lora-adapter <folder>`. One trained in the app is a
checkpoint folder under `backend/data/projects/<project>/runs/<run>/checkpoints/` (named like
`checkpoint_0001000`; the highest step is the newest); an imported one is
`backend/data/lora_models/<name>/`.

### Training

The simplest way is for the user to train on the app's **Models** page; the local API does not
train. The app transcribes, cross-checks, preprocesses, recommends parameters, trains and saves
checkpoints, and the finished LoRA model appears in `list_lora_models`. Recordings should be one person,
clean, without background music; long recordings are cut at pauses into pieces of 12 seconds or
less.

To train a LoRA model from the command line, build a manifest as described under "Prepare the data" in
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
