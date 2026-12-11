# Irodori-TTS-Desktop

[English](README.md)

基于固定版本 [Irodori-TTS](https://github.com/Aratako/Irodori-TTS) v5 的 Windows 桌面应用，用于日语语音生成和 LoRA 模型训练。

## 功能

- 用基础模型或训练好的模型生成语音。声音来自参考音频或一段声音描述，另一段描述决定这句话怎么说。
- 在 tag 编辑器里写语气、声音和停顿 tag：tag 按界面语言显示为标签，输入 `[` 补全，插入面板按分组列出，选中的文字可以用范围 tag 包起来，输入时实时检查。保存的文本就是模型读到的原文。
- 每次可以生成多个候选；历史记录可以筛选，可以把以前的参数填回来；可以把粘贴的多行文本或 CSV 文件批量生成。
- 没有文本的录音也能导入：一个转写模型写出文本，另一个交叉校对读音，只有两者不一致的录音需要校对。
- 根据录音和显卡推荐训练参数并训练 LoRA；训练时看 loss 曲线，可以停止、继续，试听已保存检查点的样例，也可以把任一检查点单独保存为模型。
- 导出音频、训练好的模型和整个项目，导入别人导出的模型。
- 中文和英文界面，亮色和暗色主题。

## 运行要求

Windows 10 或 11 x64，NVIDIA 显卡和较新的驱动。朗读的文本为日语。请为模型（v5 Small 约 4.7 GB，它的低显存模型约 1.4 GB，每个转写模型另需 2–5 GB）和训练检查点预留磁盘空间。

## 安装

运行 `Irodori TTS Desktop_<版本>_x64-setup.exe`。它为当前用户安装，不需要管理员权限；应用自带 Python，不需要另外安装任何东西。数据和下载的模型都放在安装文件夹里（见[数据](#数据)）。

## 从源码运行

需要 [uv](https://docs.astral.sh/uv/)、[Bun](https://bun.sh/) 和 Rust（MSVC 工具链）。

```powershell
git submodule update --init --recursive
cd backend
uv sync --python 3.12 --extra cu128
cd ../app
bun install
bun tauri dev
```

应用用 `backend/.venv` 启动后端。开发说明见 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 开始使用

第一次启动会打开**开始使用**：检查这台电脑，下载计算环境（带 CUDA 的 PyTorch，约 2.6 GB，应用更新后无需重新下载）、基础模型和推荐的转写模型。下载在后台进行，中断后从断点继续。没有网络时，用**从文件导入**导入基础模型文件夹，或旁边带 `tokenizer/` 文件夹的 `.safetensors` 文件；用**从 wheel 文件导入**导入计算环境列出的 `torch` 和 `torchaudio` wheel 文件。

1. 在**生成**页先试试基础模型。
2. 在**模型**页**新建模型**，导入一个录音文件夹，文本会自动写出。带 CSV 或 TXT 文本的录音也可以导入。
3. 检查标为**待校对**的录音。
4. 开始训练；需要时会先预处理。
5. 训练期间用已保存的检查点生成样例试听，训练完成后用这个模型生成并导出。

请使用你有权使用的录音。附带的示例音频是合成的。

### 基础模型

基础模型按结构（检查点记录的模型形状）识别。训练好的模型可以在任何同结构的已安装基础模型上运行，所以基础模型更新后，原来的模型都能继续用。如果模型需要的基础模型没有安装，界面会写明要下载哪个，或者要求导入训练时用的那个。

- **Irodori-TTS v5 Small**（约 4.7 GB）：在**开始使用**里下载。生成短句约需 5.6 GB 显存，训练约需 6 GB。
- **低显存**（约 1.4 GB，int8 权重）：生成约需 3 GB 显存。也能用训练好的模型生成，但不能训练；只装了它的基础模型在设置里标为“仅生成”。
- 设置里的**导入基础模型…**可以从文件夹，或旁边带 `tokenizer/` 文件夹的 `.safetensors` 文件导入。

目录里的基础模型跟随其 Hugging Face 仓库的最新提交。

**模型下载源**（在**开始使用**和**设置**里）决定模型和更新从哪里下载：Hugging Face；hf-mirror.com 镜像，文件和版本与 Hugging Face 相同；魔搭 ModelScope，用于大文件；或者一个提供 Hugging Face API 的自定义地址。**PyTorch 下载源**决定计算环境从哪里下载：PyTorch 官网，或阿里云、南京大学、上海交通大学的镜像；下载失败时会依次换用其他站点。

### 转写模型

超过 12 秒的录音会在停顿处切开。

| 模型 | 下载 / 显存 | 适用 |
|---|---|---|
| whisper-large-v3（默认） | 3.1 GB / 约 8 GB | 读音最准；真人和日常语音 |
| Qwen3-ASR-1.7B（默认交叉校对） | 4.7 GB / 约 5 GB | 汉字和假名规范；作为第二意见 |
| anime-whisper | 3.0 GB / 约 4 GB | 游戏和动画语音；很多词写成假名 |
| Fun-ASR-Nano | 2.0 GB / 约 4 GB | 最小；游戏语音错得较多 |

## 数据

安装后的应用把用户数据放在 `Irodori-TTS-Desktop.exe` 旁边的 `data` 文件夹，下载的模型和 PyTorch 放在 `resources`；卸载和更新时两者都会保留。源码运行时用 `backend/data` 和 `backend/.cache`。移动或备份项目时请保持项目文件夹完整。**设置**里可以看到各个文件夹和每一项占用的空间，也可以导出诊断包（运行环境、任务记录和崩溃日志，不含录音、文本或模型）。

## 本地 API 和 MCP

同一台电脑上的脚本和 AI 客户端可以通过本地 HTTP API 生成语音。在设置里打开**本地 API**（默认关闭，端口默认 7863）。API 只监听 `127.0.0.1`，没有密码，请只在你信任的电脑上打开。它只在应用打开时工作，一次只运行一个任务（有其他任务时返回 `409`）。省略的参数使用所选模型在生成页保存的参数。

| 接口 | 用途 |
| --- | --- |
| `GET /v1/status` | 应用版本、是否忙、语音模型是否就绪 |
| `GET /v1/voices` | 基础模型和训练好的模型（`id`、`name`、`base`、`ready`） |
| `POST /v1/generate` | `{"text": "…", "voice_id": null, "voice_caption": "…", "seed": 1}` → `{"task_id": "…"}` |
| `POST /v1/batch` | `{"items": [{"text": "…", "style_caption": "…", "file_name": "a"}], "voice_id": null}` → `{"task_id": "…"}` |
| `GET /v1/tasks/{id}` | 状态、进度，以及已完成记录和 `audio_url`（批量中途停止时已完成的也在内） |
| `POST /v1/tasks/{id}/cancel` | 在下一个安全点停止任务 |
| `GET /v1/audio/{record_id}` | 生成记录的 WAV |

其他可选参数：`style_caption`、`steps`、`num_candidates`（仅单条生成）、`seconds`、`duration_scale`、`cfg_text`、`cfg_voice`、`cfg_style`、`cfg_tag`、`cfg_speaker`、`speaker_strength`、`trim_tail`。错误为英文的 `{"error": "…"}`，状态码为 400、404、409、422、500 或 503。POST 请求体必须是 JSON（`Content-Type: application/json`）。

```bash
curl -X POST http://127.0.0.1:7863/v1/generate -H "Content-Type: application/json" -d "{\"text\": \"こんにちは\"}"
```

`backend/irodori_tts/mcp_server.py` 是一个 stdio [MCP](https://modelcontextprotocol.io) 服务器，只用标准库调用上述 API。工具有 `list_voices`、`synthesize`（等待完成并保存 WAV 文件）、`synthesize_batch` 和 `get_task`，这些需要应用打开；另有三个帮 Agent 写文本的工具，不需要应用：`search_tags`（查模型训练数据里的 tag 说法，常见的在前）、`check_text`（检查写错或少见的 tag，以及 tag 数量是否符合场景和时长）和 `read_guide`。服务器会把 Agent 使用说明 [skills/irodori-tts-desktop/SKILL.md](skills/irodori-tts-desktop/SKILL.md) 交给客户端，在源码目录里工作的 Agent 也可以直接读它。在 MCP 客户端里这样添加：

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

## 项目结构

- `app/`：桌面应用，Tauri 2 加 React 前端。它启动 Python 后端，通过 `127.0.0.1` 上的 HTTP 和 WebSocket 与后端通信。
- `backend/`：Python 后端（`irodori_tts/server`）、负责生成、预处理和训练的 worker 进程，以及调用 fork 命令行工具的 `irodori_cli.py infer|train`。
- `skills/irodori-tts-desktop`：Agent 使用说明和按类别分页的 tag 词表。`backend/scripts/build_tag_vocabulary.py` 从 fork 的 `docs/tags.csv` 生成这些分页和 `backend/irodori_tts/desktop/tags/vocabulary.json`。
- `backend/third_party/Irodori-TTS`：子模块，存放我们对原项目的 [fork](https://github.com/normalllll/Irodori-TTS)，计算代码的改动都在这里。

## 许可

本项目采用 GPL-3.0-only 许可（[LICENSE](LICENSE)）。它基于 Aratako 的 [Irodori-TTS](https://github.com/Aratako/Irodori-TTS)，MIT 许可（`backend/third_party/Irodori-TTS/LICENSE`）。模型和其他依赖保留各自的许可。安装后的应用附带 FFmpeg（GPLv3，`runtime/ffmpeg/LICENSE.txt`）和 7-Zip（`runtime/7zip/License.txt`）。
