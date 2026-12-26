# Irodori-TTS-Desktop

[English](README.md)

一个 Windows 桌面应用：用 [Irodori-TTS](https://github.com/Aratako/Irodori-TTS) v5 生成日语语音，也可以用自己的录音训练 LoRA 模型。不需要写代码，也不需要自己配置 Python 环境。

## 能做什么

- **生成语音**：输入日语文本，选择基础模型或 LoRA 模型，生成后可以试听和导出。用参考音频或声音描述（比如"温柔的年轻女性"）指定嗓音，用风格描述指定说话方式（比如"小声地、害羞地"）。
- **控制语气**：在文本里插入语气、非语言声音和停顿标签，比如开头写"温柔、带气声"，句中加一声叹气或轻笑。编辑器用中文显示标签，输入 `[` 会给出建议，插入面板按分类列出，写错时立即提示。
- **多个候选和批量生成**：同一条文本可以生成多个候选；也可以粘贴多行文本或导入 CSV 批量生成。历史记录可以按文本和 LoRA 模型筛选、多选导出，也可以复用当时的参数。
- **训练 LoRA 模型**：导入一个文件夹的录音，应用用语音识别（ASR）转写，并标出可能的识别错误供你校对；再根据录音数量和显卡推荐训练参数。训练时能看到进度，可以随时停止和继续，也可以用各个检查点生成样例对比。
- **导出和分享**：导出音频、LoRA 模型和整个项目，也可以导入别处训练的 LoRA 模型。项目和 LoRA 模型可以分类管理。
- 中文和英文界面，亮色和暗色主题。

## 需要什么

- Windows 10 或 11（64 位）
- NVIDIA 显卡和较新的驱动。生成和训练都约需 8 GB 显存；用 INT8 量化模型生成约需 5 GB。本文和应用里的显存数字都指显卡的总显存，已留出系统占用。
- 磁盘空间：PyTorch 运行环境约 2.6 GB，基础模型约 4.7 GB，每个 ASR 模型 2–5 GB，并为训练结果预留空间。
- 要朗读的文本是日语；界面是中文或英文。

## 运行

目前没有发布安装包，需要从源码运行。先安装 [uv](https://docs.astral.sh/uv/)、[Bun](https://bun.sh/) 和 Rust（MSVC 工具链），然后：

```powershell
git clone --recursive https://github.com/normalllll/Irodori-TTS-Desktop.git
cd Irodori-TTS-Desktop/backend
uv sync --locked --python 3.12 --extra cu128
cd ../app
bun install
bun tauri dev
```

以后再启动，只需要在 `app` 文件夹里运行 `bun tauri dev`。想自己打一个安装包，见 [CONTRIBUTING.md](CONTRIBUTING.md#building-the-installer)。

## 第一次使用

第一次启动会打开**开始使用**页面。它会检查这台电脑，然后下载 PyTorch 运行环境（含 CUDA）、基础模型和推荐的 ASR 模型。下载在后台进行，断了会从断点继续。下载慢可以在同一页换下载源（Hugging Face、hf-mirror 镜像、魔搭 ModelScope；PyTorch 可选官网或国内镜像）。没有网络时，可以用**从文件导入**导入已经下好的模型或 wheel 文件。

之后：

1. 在**生成**页用基础模型试几句。
2. 训练 LoRA 模型：在**模型**页**新建项目**，导入同一个说话人的录音文件夹（可以带 CSV 或 TXT 文本）。没有文本的录音会自动转写。
3. 检查标为**待校对**的录音，改正错误的文本。
4. 预处理，然后用推荐参数开始训练。
5. 训练中可以用检查点生成样例试听。训练完成后，在**生成**页选择这个 LoRA 模型。

请只使用你有权使用的录音。附带的示例音频是合成的。

### 基础模型

- **Irodori-TTS v5 Small**（约 4.7 GB）：生成和训练都用它。
- **INT8 量化**（约 1.4 GB）：权重为 INT8 的同一模型，显存占用低。显存 6 GB 的显卡可以用它生成，不能训练。

LoRA 模型可以在任何相同架构的基础模型上使用，所以基础模型更新后仍能继续使用。缺少需要的基础模型时，界面会提示下载哪个。

### 语音识别（ASR）模型

用来转写没有文本的录音。超过 12 秒的录音会在停顿处切开；带 CSV 或 TXT 文本的长录音也会切开，ASR 模型只用来找出每段对应原文的哪一部分，文本仍是原文，对不上的标为待校对。

在**设置**里或导入录音的地方，可以选择转写用的模型，以及是否用第二个模型交叉校验。推荐用 Qwen3-ASR-1.7B 转写、whisper-large-v3 交叉校验，这也是默认设置。另外两个模型的优势只有显存占用较低，识别效果较差。只安装一个也能用；不使用交叉校验时，不会标出可能的识别错误。下载模型前会先征得你的同意，人工修改过的文本也只在你同意后才会被替换。

| 模型 | 下载 / 显存 | 说明 |
|---|---|---|
| Qwen3-ASR-1.7B（推荐，默认） | 4.7 GB / 约 6 GB | 汉字和假名写法规范；适合真人和日常说话 |
| whisper-large-v3（推荐作交叉校验，默认） | 3.1 GB / 约 7 GB | 再转写一次，标出不一致的地方 |
| anime-whisper（不推荐） | 3.0 GB / 约 4 GB | 识别效果较差；很多词写成假名 |
| Fun-ASR-Nano（不推荐） | 2.0 GB / 约 6 GB | 识别效果较差；游戏配音错得较多 |

## 显存和磁盘空间

生成后模型会留在显存里，下一句可以马上开始。点右上角的状态可以卸载它，也可以在**设置**里让它闲置一段时间后自动卸载。不再需要的基础模型和 ASR 模型在**设置**里删除，删除前会说明能释放多少空间。

导出的文件以 LoRA 模型名和时间命名，**设置**里可以加上台词开头。

LoRA 模型导出为 `<名称>-LoRA.zip`。其中 `adapter_config.json` 和 `adapter_model.safetensors` 是标准的 PEFT LoRA 格式，其他工具可以直接读取；其余文件供本应用使用：`config.json`（基础模型的架构）、`lora_model.json`（名称、基础模型、训练步数）、`inference_settings.json`（保存的生成参数，不含参考音频），有头像时还有 `avatar.png`。可以导入包含 PEFT 检查点的 zip、7z、rar，也可以选择权重旁边的 `adapter_config.json`。

## 数据放在哪里

从源码运行时，你的项目、生成记录和 LoRA 模型在 `backend/data`，下载的模型和 PyTorch 运行环境在 `backend/.cache`。自己打包并安装后，它们分别是安装文件夹里的 `data` 和 `resources`，卸载和更新时都会保留。更新前先停止训练；安装程序会检查，仍在训练时会提示。备份或迁移时整个复制这两个文件夹。**设置**里能看到每个文件夹占用的空间；遇到问题可以在那里导出诊断包，里面只有运行环境、任务记录和错误日志，不含录音、文本或模型。

旧版本的项目会在第一次打开时换成新的文件夹结构，录音恢复原来的文件名（在 `recordings/` 里），之前的项目说明保留为同一文件夹里的 `project.v1.json`。无法更新或找不到文件夹的项目会在列表里写明原因，不影响其他项目。

**项目升级后不能再用旧版本打开**，单独放回 `project.v1.json` 也不行，因为录音文件已经移动。如果想保留退路，请在升级应用之前完整复制数据文件夹；放在别处的项目，连同它们的文件夹一起复制。需要退回时，用这些副本恢复。

## 从把 LoRA 模型称为 voice 的版本升级

对脚本、MCP 客户端和直接读取数据文件夹的程序来说，这是破坏性变更。使用旧名会返回错误并给出新名，不会执行任何操作。

| 位置 | 以前 | 现在 |
|---|---|---|
| MCP 工具 | `list_voices` | `list_lora_models`（只列 LoRA 模型）、`list_base_models` |
| MCP 和 HTTP 参数 | `voice_id` | `lora_model_id` |
| HTTP 路径 | `GET /v1/voices` | `GET /v1/lora-models`、`GET /v1/base-models` |
| 列表的返回内容 | `voices[]`，含 `base`，并有一项 `id: null` 表示基础模型 | `lora_models[]`，含 `base_id`、`base_name`、`project_name`、`step`，不再包含基础模型 |
| 其他参数 | 未知参数被忽略 | 请求体和网址里的未知参数都报错 |
| 数据文件夹 | `voices/<id>/voice.json` | `lora_models/<id>/lora_model.json` |
| `generation.json`、`task.json`、`request.json` | `voice`、`voice_id` | `lora_model`、`lora_model_id` |

`voice_caption`、`voice_captions`、`cfg_voice` 和 `cfg_scale_voice` 指声音描述，名称不变。

在你的脚本、MCP 配置和提示词里查找旧名：

```bash
grep -rnE "list_voices|voice_id|/v1/voices|voice\.json" path/to/your/files
```

```powershell
Get-ChildItem path\to\your\files -Recurse -File | Select-String "list_voices|voice_id|/v1/voices|voice\.json"
```

应用和 MCP 服务器在同一个仓库里，请一起更新并重启；API 版本不一致时，MCP 服务器会拒绝操作。

数据文件夹在第一次启动时转换一次。改写的每个文件都会先复制到数据文件夹里的 `backup-data-v1`。转换中断后，下次启动会继续；被其他程序占用的文件也会在下次启动时重试。要退回旧版本，请关闭应用，把 `lora_models` 改名为 `voices`，用 `backup-data-v1` 的内容覆盖数据文件夹，再删除 `data.json`。这样只能恢复 LoRA 模型、生成记录和设置，**不包括项目**：项目升级后旧版本打不开，只能用升级前的副本恢复（见[数据放在哪里](#数据放在哪里)）。

以前导出的 `.irovoice` 是普通 zip，把后缀改成 `.zip` 即可导入。包内记录的名称和训练步数会丢失（LoRA 模型以文件名命名），保存的参数和头像会保留。

## 给 Agent 和脚本

这一部分写给 AI Agent 和写脚本的人。读完这一节和 [skills/irodori-tts-desktop/SKILL.md](skills/irodori-tts-desktop/SKILL.md)，就可以生成语音和训练 LoRA 模型，不需要再去查每个参数是什么意思。

### 接入方式

| 方式 | 能做什么 | 条件 |
|---|---|---|
| MCP 服务器 | 生成、批量生成、查任务；查标签写法、检查文本、读指南 | 生成需要应用开着，并在**设置**里打开**本地 API**；标签工具不需要 |
| 本地 HTTP API | 生成、批量生成、查任务、取音频 | 同上，地址为 `127.0.0.1:7863` |
| 命令行 `irodori_cli.py` | 不开应用直接推理或训练 | 在 `backend/` 里用 `.venv/Scripts/python.exe` 运行 |

MCP 客户端配置（`cwd` 指向本仓库的 `backend` 文件夹）：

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

MCP 工具：
- `list_lora_models`：列出训练和导入的 LoRA 模型。
- `list_base_models`：列出已安装的基础模型和当前选用的一个。
- `synthesize`：生成一句，等它完成并保存 WAV。
- `synthesize_batch`、`get_task`：批量生成，并查询任务状态。
- `search_tags`：按关键词查模型认识的标签写法，常见的在前。
- `check_text`：生成前检查文本：标签有没有写错、是否少见，数量是否符合场景和时长。
- `read_guide`：按名字读一份指南。

服务器启动时会把改名说明和 SKILL.md 作为说明交给客户端。

### 生成语音

**最重要的一步是给文本加标签**：不加标签的文本读出来是平的，即使风格描述写了情绪也一样。规则、按场景分类的写法和词表索引都在 SKILL.md 里。每次生成前都用 `check_text` 检查一遍。

本地 API 一次只运行一个计算任务，有计算任务在运行时会返回 `409`（模型下载在旁边进行，不受影响）；只监听本机，没有密码。省略的参数使用生成页里为该 LoRA 模型（或基础模型）保存的值；未知参数会报错。

| 参数 | 默认 | 含义和用法 |
|---|---|---|
| `text` | 必填 | 日语文本，带标签。一次最长约 60 秒语音 |
| `lora_model_id` | 无 | `list_lora_models` 返回的 `id`。省略时使用基础模型 |
| `voice_caption` | 保存的值 | 声音描述：用一句话说明说话人（性别、年龄、音色）。用户没有提到嗓音时不要写。应用里已设置参考音频时，传入会被拒绝 |
| `style_caption` | 保存的值 | 风格描述：整句的说话方式（情绪、语速、力度），可选 |
| `seed` | `-1`（随机） | 随机种子，固定后可以复现同一结果。重要的句子用 2–4 个不同的随机种子生成，让用户挑选 |
| `num_candidates` | `1` | 一次生成返回几个候选（1–4），批量生成不支持 |
| `steps` | `40` | 采样步数，一般不用改；MeanFlow 模型固定使用自己的步数 |
| `seconds` | `0`（自动） | 强制时长。只有确实需要精确时长时才设：太短会赶、会截断，太长会留空白 |
| `duration_scale` | `1.0` | 整体语速，只用于 0.9–1.1 的小幅修正 |
| `cfg_text` | `3` | 文本条件的 CFG 引导强度 |
| `cfg_voice` | `3` | 声音描述的 CFG 引导强度 |
| `cfg_style` | `5` | 风格描述的 CFG 引导强度 |
| `cfg_tag` | `5` | 标签的 CFG 引导强度。标签没有效果时可以先提高到 6–7 |
| `cfg_speaker` | `5` | 说话人条件（参考音频）的 CFG 引导强度 |
| `speaker_strength` | `1.0` | 1–1.5；大于 1 时增强参考音频的影响，对 MeanFlow 模型无效 |
| `trim_tail` | `true` | 切掉结尾多余的静音 |

CFG 引导强度越高，结果越贴近对应的条件，但越不自然，过高会失真。默认值较为均衡：只在有具体问题时一次改一个，每次改 1 左右，并告诉用户改了什么。

本地 API 的接口：

| 接口 | 用途 |
| --- | --- |
| `GET /v1/status` | 应用版本、`api_version`、是否忙、基础模型是否就绪 |
| `GET /v1/lora-models` | LoRA 模型（`id`、`name`、`project_name`、`step`、`base_id`、`base_name`、`ready`） |
| `GET /v1/base-models` | 已安装的基础模型（`id`、`name`、`selected`） |
| `POST /v1/generate` | `{"text": "…", "lora_model_id": "…", …}` → `{"task_id": "…"}` |
| `POST /v1/batch` | `{"items": ["…", {"text": "…", "style_caption": "…", "file_name": "a"}], …}` → `{"task_id": "…"}` |
| `GET /v1/tasks/{id}` | 状态、进度，以及完成的记录和 `audio_url` |
| `POST /v1/tasks/{id}/cancel` | 在下一个安全点停止任务 |
| `GET /v1/audio/{record_id}` | 生成结果的 WAV |

请求体是 JSON；出错时返回英文的 `{"error": "…"}`。依赖这个 API 的客户端应检查 `api_version`，每次破坏性变更都会提高它。

```bash
curl -X POST http://127.0.0.1:7863/v1/generate -H "Content-Type: application/json" -d "{\"text\": \"[gentle, reassuring]大丈夫だよ。\"}"
```

不开应用时，可以用命令行推理。选项名就是参数名加上 `--`，比如 `--cfg-scale-tag`、`--num-steps`；完整说明用 `read_guide("running")` 查看：

```powershell
cd backend
.venv/Scripts/python.exe irodori_cli.py infer --hf-checkpoint Aratako/Irodori-TTS-v5-Small --text "[calm, gentle]こんにちは。" --output-wav out.wav
```

使用 LoRA 模型时，加上 `--lora-adapter <文件夹>`。应用里训练的是 `backend/data/projects/<项目>/runs/<训练>/checkpoints/` 下的检查点文件夹（`checkpoint_0001000` 这样的名字，最新的步数最大），导入的在 `backend/data/lora_models/<名字>/`。

### 训练 LoRA 模型

最省事的方法是让用户在应用的**模型**页操作，本地 API 不提供训练。应用会自动完成转写、交叉校验、预处理、推荐参数、训练和保存检查点，训练好的 LoRA 模型会出现在 `list_lora_models` 里。录音最好是同一个人、干净、没有背景音乐；长录音会在停顿处自动切成 12 秒以内的片段。

用命令行训练（LoRA）时，先按 `read_guide("training")` 里"Prepare the data"一节生成 manifest，然后运行下面的命令。这里的数值就是应用推荐的做法：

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

| 选项 | 取值 | 原因 |
|---|---|---|
| `--max-steps N` | `min(ceil(100 × 录音段数 / 8), 3500)` | 每段录音大约训练 100 次；单个说话人的 loss 在几千步内就趋于平稳 |
| `--warmup-steps W` | 约 N 的 5% | |
| `--save-every S` | 约 N 的 1/5 | 保存约 5 个检查点，用来对比试听 |
| `--batch-size` × `--gradient-accumulation-steps` | 合计 8 | 显存够时应用会改用 2×4、4×2 或 8×1，更快，但结果会略有不同 |
| `--lr 1e-4`，cosine | | LoRA（r 16，alpha 32，配置文件里的默认值）的学习率 |
| `--valid-every 0` | | 不留出验证集；检查点靠试听来挑 |

`--init-checkpoint` 用 v5 Small 的 `model.safetensors`。应用下载的那份在 `backend/.cache/huggingface/hub/models--Aratako--Irodori-TTS-v5-Small/snapshots/<版本>/`，旁边要保留 `tokenizer/` 文件夹。每个检查点都是一个文件夹，可以直接作为 `--lora-adapter` 使用。中断后加上 `--resume <检查点文件夹>` 继续；加 `--stop-file <路径>` 后，创建这个文件就能让训练存好检查点再停下。

## 开发

项目结构、开发环境、检查和打包见 [CONTRIBUTING.md](CONTRIBUTING.md)。计算代码在子模块 `backend/third_party/Irodori-TTS` 里，也就是我们对原项目的 [fork](https://github.com/normalllll/Irodori-TTS)。

## 许可

本项目采用 GPL-3.0-only 许可（[LICENSE](LICENSE)）。它基于 Aratako 的 [Irodori-TTS](https://github.com/Aratako/Irodori-TTS)，MIT 许可（`backend/third_party/Irodori-TTS/LICENSE`）。模型和其他依赖保留各自的许可。安装包附带 FFmpeg（GPLv3，`runtime/ffmpeg/LICENSE.txt`）和 7-Zip（`runtime/7zip/License.txt`）。
