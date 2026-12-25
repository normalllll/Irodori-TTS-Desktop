# Contributing

## Layout

- `app/`: the desktop app. `app/src` is the React frontend (TypeScript, Vite, Bun);
  `app/src-tauri` is the Tauri shell, which starts the Python backend with a one-time token,
  keeps it and its workers in a Windows job object, and restarts it on request.
- `backend/`: the Python backend. `irodori_tts/server` is the FastAPI service the frontend calls
  (HTTP, plus task events over a WebSocket); generation, transcription, preprocessing and
  training run in worker processes (`irodori_tts/desktop/worker.py`). The data, task and model
  logic lives in `irodori_tts/desktop`; speech recognition is the package `asr` in it. A LoRA
  model is a `lora_model` in the code, the routes and the files; `voice` is only the sound of a
  voice (`voice_caption`, `cfg_scale_voice`), as upstream has it.
- `backend/third_party/Irodori-TTS`: [our fork](https://github.com/normalllll/Irodori-TTS) of
  the original project, a pinned submodule. Change computation code there, as commits that
  could each be a pull request to the original project, in its commit style. Do not copy its
  files here.
- `backend/irodori_tts/__init__.py` adds the submodule's package and scripts to the import
  path. Do not add import hooks or monkey patches.
- To update the fork: rebase its `desktop-support` branch on the original project, then update
  the submodule and `UPSTREAM_COMMIT` in `backend/irodori_tts/upstream.py`, and run
  `backend/scripts/build_tag_vocabulary.py` so the tag vocabulary and the agent guide's pages
  follow the fork's `docs/tags.csv` (a test fails while they are stale).
- `backend/irodori_cli.py infer|train` runs the fork's command-line tools.
- `skills/irodori-tts-desktop`: the agent guide and its tag vocabulary pages, which the MCP
  server (`backend/irodori_tts/mcp_server.py`) serves. `backend/scripts/build_tag_vocabulary.py`
  writes the pages and `backend/irodori_tts/desktop/tags/vocabulary.json`.
- The root `.git` also holds the absorbed submodule metadata; keep it when rewriting history.

## Setup

Needs [uv](https://docs.astral.sh/uv/), [Bun](https://bun.sh/) (no Node) and Rust with the MSVC
toolchain.

```powershell
git submodule update --init --recursive
cd backend
. ./local-env.ps1
uv sync --locked --python 3.12 --extra cu128 --extra dev
cd ../app
bun install
```

`local-env.ps1` keeps uv's cache and the model downloads inside `backend/.cache`.

`backend/uv.lock` pins every package, so each checkout gets the versions the app is tested
with; most requirements in `pyproject.toml` have no upper bound, and an unlocked install takes
whatever is newest. After changing a requirement, run `uv lock` and commit the lock with it.
`uv lock --upgrade-package <name>` moves one package forward.

## Running

```powershell
cd app
bun tauri dev
```

The window starts the backend with `backend/.venv/Scripts/python.exe -m irodori_tts.server`
in `backend/`, with its data in `backend/data`. `IRODORI_PYTHON` and `IRODORI_BACKEND_DIR`
point it elsewhere; with `IRODORI_BACKEND_URL` and `IRODORI_BACKEND_TOKEN` set, it starts no
backend and talks to one already running (`python -m irodori_tts.server --port <n> --token
<t>` prints the port it listens on).

Without a backend:

- `bun run tauri:mock` opens the window on the frontend's mock backend.
- `bun run dev:mock` serves the same in a browser.

The backend's routes are the only source of the API types: after changing a route or its
models, run `bun run gen:api`, which writes `app/src/api/schema.d.ts` from the backend's
OpenAPI description; `bun run check:api` fails when it is out of date.

## Checks

Backend, from `backend/`:

```powershell
.venv/Scripts/python.exe -m ruff check irodori_cli.py irodori_tts scripts tests
.venv/Scripts/python.exe -m ruff format --check irodori_cli.py irodori_tts scripts tests
.venv/Scripts/python.exe -m tests.run --timeout 600 unittest discover -s tests -t .
```

`tests.run` runs each test process in its own Windows job object, so workers and their children
are always reaped, and a test that leaves processes behind fails. To run some tests only, name
their modules instead of `discover` (`unittest tests.test_server tests.test_task_manager`).

Frontend, from `app/`:

```powershell
bun run lint
bun run typecheck
bun test
bun run e2e
```

`bun run e2e` builds the mock frontend and drives the system's Edge with `playwright-core`;
screenshots go to `app/e2e/output`.

Tauri shell, from `app/src-tauri/`:

```powershell
cargo clippy --all-targets -- -D warnings
cargo test
```

## Translations

Every string the user sees has a key in `backend/irodori_tts/locales/en/<namespace>.json` and
`backend/irodori_tts/locales/zh-CN/<namespace>.json`, where the namespace is the first part of the
key. The frontend and the backend read the same files. The backend answers errors as a key and
its parameters, and the frontend translates them; the backend renders text itself only for logs
and the local API, which answers in English. After adding or removing a namespace file, run
`bun run gen:locales` in `app/` (`bun run lint` checks it). Keep user data (names, inputs,
model IDs) out of the catalogs.

`bun run lint` also fails when a key is missing in one language, named in the code but not
written, or written but never used. It looks for keys as whole strings (`'page_models.step'`)
and as templates with something after the namespace (`` `page_models.step_${step}` ``), so write
them that way. Texts of a page go into the `page_*` namespace of that page. Records on disk keep
the keys they were written with: when you rename one a record may hold, add it to
`backend/irodori_tts/desktop/moved_messages.py`.

Do not write an ellipsis in interface texts, in either language: it reads as text that was cut
off. `bun run lint` refuses it in the locale files and in texts written in the code; the files
that may hold one, for Japanese lines, are listed in `app/scripts/check-locales.ts`.

Use the terms that PyTorch, Hugging Face, similar tools and upstream Irodori-TTS use. Do not coin
colloquial names, and do not invent a word to make a label shorter: when there is no common term,
describe the thing in full. Training parameters show their English name beside the Chinese one.

| Thing | English | Chinese |
|---|---|---|
| A trained or imported adapter | LoRA model | LoRA 模型 |
| What holds recordings and training runs | Project | 项目 |
| The checkpoint everything builds on | Base model | 基础模型 |
| A model that transcribes recordings | Speech recognition (ASR) model; the action is "transcribe" | 语音识别（ASR）模型；动作叫“转写” |
| A second ASR model that compares the text | Cross-check | 交叉校验（人工检查叫“校对”） |
| `cfg_scale_*` | CFG scale, with its condition: text, voice caption, speaker, style, tags | CFG 引导强度，写明对应的条件 |
| `voice_caption`, `style_caption` | Voice caption, Style caption | 声音描述、风格描述 |
| Bracketed instructions in the text | Tag; scope tag for `<slow>…</slow>` | 标签；范围标签 |
| `seed` | Seed | 随机种子（Seed） |
| Sampling and training steps | Sampling steps, Training steps | 采样步数、训练步数 |
| Batch size, warmup | Batch size, Warmup steps | 批大小（Batch Size）、预热步数（Warmup） |
| A state saved during training | Checkpoint | 检查点（Checkpoint） |
| The downloaded PyTorch files | PyTorch runtime | PyTorch 运行环境 |
| The `low_vram` base model | INT8 quantized (lower VRAM use) | INT8 量化（显存占用低） |
| The `fast` base model | MeanFlow (4 sampling steps) | MeanFlow（4 步采样） |

## Data folder

`DATA_VERSION` in `backend/irodori_tts/desktop/data_upgrade.py` is the version of the data
folder's names. The server converts an older folder when it starts, before anything reads it;
no other code knows the old names. Each step finds what is left to do by itself, rewritten files
are first copied to `backup-data-v1`, and `data.json` records the version once nothing is left.
That copy does not cover projects.
The frontend's own stored state is converted by `app/src/stores/upgrade.ts`.

## Local API

`API_VERSION` in `backend/irodori_tts/api_changes.py` is the version of the local API and the MCP
tools. Raise it with every breaking change and add the renamed names there: the API and the MCP
server refuse them with the new name. The MCP server refuses an app with another version.

## Project folders

`PROJECT_VERSION` in `backend/irodori_tts/desktop/storage.py` is the version of a project's
folder layout. An older project is upgraded by `project_upgrade.py` when it is first read,
and so is a project in an imported archive. The upgrade writes its plan first, only renames
files, can be taken up again after any interruption, and replaces `project.json` last, keeping
the old one as `project.v1.json`. Paths that older runs and tasks recorded are resolved when
they are read, so those files are not rewritten. A project another task is using is upgraded later.

Names of recordings and exported files all come from `file_names.py`.

## Models and add-ons

The codec, watermark and speech recognition model files are checked against
`backend/irodori_tts/desktop/model_pins.json`. After changing a pinned revision or file list, run
`python -m scripts.pin_models`; `python -m scripts.pin_models --check --offline` fails when the
file is out of date.

Base speech models are not pinned. The catalog in `backend/irodori_tts/desktop/base_models.py`
names their repositories, and the app downloads the latest commit and records it in the
resource folder's `base-models.json`. A base is identified by the architecture in its
checkpoint's `config_json` metadata, and LoRA models are matched to bases by it. Keep the
`tokenizer/` folder beside every base checkpoint: without it the runtime fetches the tokenizer
from the text encoder's repository.

The speech recognition models are listed everywhere in the order of `BACKENDS` in
`backend/irodori_tts/desktop/asr/catalog.py`; an unchosen default that is not installed gives way
in that order too. Only Qwen3-ASR-1.7B (main) and whisper-large-v3 (cross-check) are recommended:
`recommended_as` marks them, whatever the user chose. The other two use less VRAM but are less
accurate. The defaults are written to `settings.json`, so when they change, `EARLIER_DEFAULTS`
keeps the old ones from counting as the user's choice.

Qwen3-ASR and Fun-ASR need packages that conflict with the app's own. They are installed as
add-ons under `<cache>/addons` and put in front of `PYTHONPATH` only in the worker that uses
them; the app environment is never changed.

## Building the installer

From `backend/`:

```powershell
.venv/Scripts/python.exe -m scripts.build_desktop
```

The build stages the installed layout in `backend/build/desktop/stage`, then runs `bun tauri
build` with that folder as the app's resources. The NSIS installer lands in
`app/src-tauri/target/release/bundle/nsis`. The stage holds:

- `python/`: the uv-managed CPython 3.12 that `backend/.venv` was made from, with the
  environment's packages except those only the `dev` group needs and except `torch` and
  `torchaudio` (their own dependencies stay). A `.pth` file puts `backend/` on its path, so the
  installed app runs it in isolated mode (`-I`); another puts `resources/pytorch/` on it once
  that folder exists.
- `backend/`: the backend code and examples, the fork exported from Git at the pinned commit,
  and `pytorch-manifest.json`, the PyTorch wheels this release needs. The build stops unless
  the submodule is clean at that commit.
- `runtime/ffmpeg`, `runtime/7zip`: FFmpeg, without which audio cannot be read or written, and
  7-Zip's console program, which imports 7z model packages.
- `resources/addons`: the transcription add-ons installed in `backend/.cache/addons`; a missing
  one is downloaded, or left out with `--offline`.

Models and PyTorch are not included; the app downloads or imports them. Bytecode is compiled into the stage,
so the first start compiles nothing. The build writes `backend/package-manifest.json` with the
size and SHA-256 of every staged file.

- `--stage-only <dir>` stages and checks the layout without building the installer: the staged
  Python must import the server and the worker in isolated mode from outside the backend folder
  and start the server without PyTorch, and, with a layer folder linked from the checkout's own
  `torch` and `torchaudio`, a worker-style process must import them from it and see CUDA.
- `--ffmpeg <zip>` unpacks an FFmpeg 8 or older win64 `shared` build zip (for example from
  [BtbN/FFmpeg-Builds](https://github.com/BtbN/FFmpeg-Builds/releases)) into
  `backend/runtime/ffmpeg`, which later builds and source checkouts use. That build is GPLv3:
  when you hand out the installer, also offer the FFmpeg source of the same version.
- 7-Zip must be installed (`7z.exe` on `PATH` or in Program Files).
- The stage is about 1.4 GB, and Tauri copies the resources next to the release executable as
  well; plan disk space for both.

`python -m scripts.verify_desktop --package "<installed folder>"` checks an installed copy
against the manifest, without starting the app.

The installer's texts and checks are in `app/src-tauri/installer`:

- Stop training before updating. Training goes on after the app is closed and runs from the
  installed `python/python.exe`; the installer and the uninstaller check for it before changing
  any file (`hooks.nsh`). The wizard asks to stop it and retry; a silent run (`/S`) exits
  with code 1. The app itself is closed, after a confirmation in the wizard.
- The wizard is in English or Simplified Chinese, after the Windows display language, and in
  English for any other language. `English.nsh` and `SimpChinese.nsh` replace Tauri's own texts
  as a whole: when a Tauri update adds a string, add it to both.

### PyTorch on first run

PyTorch is 4 GB of the environment and rarely changes, so it is not in the installer. The Start
page lists it as the first required item, the compute environment; until it is installed,
tasks whose worker imports torch (generating, samples, transcribing, preprocessing, training)
are refused. Its wheels (`torch` and `torchaudio`, about 2.6 GB) are downloaded from the site
chosen in the PyTorch download source setting (on the compute environment's row and in
Settings; until one is chosen, the Aliyun mirror for the Chinese interface and
download.pytorch.org for any other), falling back through the manifest's other sites in
order. Each request asks for the file uncompressed, so a stopped download resumes by byte
range from any site. The files are checked against the size and SHA-256 in
`pytorch-manifest.json` and unpacked into
`resources/pytorch/`, `.dist-info` folders kept. Wheel files fetched elsewhere can be imported
instead. The folder records the installed version; an update that needs another version
unpacks it beside the old one and swaps it in while no worker runs, at the latest when the
backend next starts. The installer removes only the files it installed, so the folder survives
updates. `backend/irodori_tts/desktop/pytorch_layer.py` holds the logic.

The manifest comes from `backend/irodori_tts/desktop/pytorch_wheels.json`, and the build stops
unless it pins the torch and torchaudio versions of `backend/.venv`. Its `mirrors` are the base
addresses of the sites that serve the wheels (the official index first); a mirror is added
with one line there and a name in the `pytorch` locale files (without one the page shows its
host). After changing PyTorch in `pyproject.toml` or the mirrors, rewrite the file from the
official index page; every site must serve each wheel at the same size (no wheel is
downloaded):

```powershell
.venv/Scripts/python.exe -m scripts.pin_pytorch
```

A source checkout uses the torch of its virtual environment and needs none of this.

### The installed layout

The installed app keeps the backend's layout: the Tauri shell starts `python/python.exe -I -m
irodori_tts.server` in `backend/`, with no `PYTHONHOME`, `PYTHONPATH` or user site packages,
`IRODORI_CACHE`, `HF_HOME` and `TORCH_HOME` under `resources/`, and the data in `data/`, all
beside `Irodori-TTS-Desktop.exe` (`app/src-tauri/src/paths.rs`). It installs per user because it
writes there. A training worker leaves the app's job object, so training goes on when the window
closes.
