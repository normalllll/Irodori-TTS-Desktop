# Contributing

## Layout

- `app/`: the desktop app. `app/src` is the React frontend (TypeScript, Vite, Bun);
  `app/src-tauri` is the Tauri shell, which starts the Python backend with a one-time token,
  keeps it and its workers in a Windows job object, and restarts it on request.
- `backend/`: the Python backend. `irodori_tts/server` is the FastAPI service the frontend calls
  (HTTP, plus task events over a WebSocket); generation, transcription, preprocessing and
  training run in worker processes (`irodori_tts/desktop/worker.py`). The data, task and model
  logic lives in `irodori_tts/desktop`.
- `backend/third_party/Irodori-TTS`: [our fork](https://github.com/normalllll/Irodori-TTS) of
  the original project, a pinned submodule. Change computation code there, as commits that
  could each be a pull request to the original project, in its commit style. Do not copy its
  files here.
- `backend/irodori_tts/__init__.py` adds the submodule's package and scripts to the import
  path. Do not add import hooks or monkey patches.
- To update the fork: rebase its `desktop-support` branch on the original project, then update
  the submodule and `UPSTREAM_COMMIT` in `backend/irodori_tts/upstream.py`.
- `backend/irodori_cli.py infer|train` runs the fork's command-line tools.
- The root `.git` also holds the absorbed submodule metadata; keep it when rewriting history.

## Setup

Needs [uv](https://docs.astral.sh/uv/), [Bun](https://bun.sh/) (no Node) and Rust with the MSVC
toolchain.

```powershell
git submodule update --init --recursive
cd backend
. ./local-env.ps1
uv sync --python 3.12 --extra cu128 --extra dev
cd ../app
bun install
```

`local-env.ps1` keeps uv's cache and the model downloads inside `backend/.cache`.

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

## Models and add-ons

The codec, watermark and speech recognition model files are checked against
`backend/irodori_tts/desktop/model_pins.json`. After changing a pinned revision or file list, run
`python -m scripts.pin_models`; `python -m scripts.pin_models --check --offline` fails when the
file is out of date.

Base speech models are not pinned. The catalog in `backend/irodori_tts/desktop/base_models.py`
names their repositories, and the app downloads the latest commit and records it in the
resource folder's `base-models.json`. A base is identified by the architecture in its
checkpoint's `config_json` metadata, and voices are matched to bases by it. Keep the
`tokenizer/` folder beside every base checkpoint: without it the runtime fetches the tokenizer
from the text encoder's repository.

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
  environment's packages except those only the `dev` group needs. A `.pth` file puts
  `backend/` on its path, so the installed app runs it in isolated mode (`-I`).
- `backend/`: the backend code and examples, and the fork exported from Git at the pinned
  commit. The build stops unless the submodule is clean at that commit.
- `runtime/ffmpeg`, `runtime/7zip`: FFmpeg, without which audio cannot be read or written, and
  7-Zip's console program, which imports 7z model packages.
- `resources/addons`: the transcription add-ons installed in `backend/.cache/addons`; a missing
  one is downloaded, or left out with `--offline`.

Models are not included; the app downloads or imports them. Bytecode is compiled into the stage,
so the first start compiles nothing. The build writes `backend/package-manifest.json` with the
size and SHA-256 of every staged file.

- `--stage-only <dir>` stages and checks the layout without building the installer: the staged
  Python must import the server and the worker in isolated mode from outside the backend folder.
- `--ffmpeg <zip>` unpacks an FFmpeg 8 or older win64 `shared` build zip (for example from
  [BtbN/FFmpeg-Builds](https://github.com/BtbN/FFmpeg-Builds/releases)) into
  `backend/runtime/ffmpeg`, which later builds and source checkouts use. That build is GPLv3:
  when you hand out the installer, also offer the FFmpeg source of the same version.
- 7-Zip must be installed (`7z.exe` on `PATH` or in Program Files).
- The stage is about 5.5 GB, and Tauri copies the resources next to the release executable as
  well; plan disk space for both.

`python -m scripts.verify_desktop --package "<installed folder>"` checks an installed copy
against the manifest, without starting the app.

The installed app keeps the backend's layout: the Tauri shell starts `python/python.exe -I -m
irodori_tts.server` in `backend/`, with no `PYTHONHOME`, `PYTHONPATH` or user site packages,
`IRODORI_CACHE`, `HF_HOME` and `TORCH_HOME` under `resources/`, and the data in `data/`, all
beside `Irodori-TTS-Desktop.exe` (`app/src-tauri/src/paths.rs`). It installs per user because it
writes there. A training worker leaves the app's job object, so training goes on when the window
closes.
