# Irodori-TTS-Desktop

[English](README.md)

基于 PySide6 和 QFluentWidgets 的日语语音生成与 LoRA 音色训练桌面应用，使用固定版本的
[Irodori-TTS](https://github.com/Aratako/Irodori-TTS)。

## 功能

- 用基础模型或训练好的音色生成语音，可组合声音描述与参考录音；每个模型记住上次用它时的参数。
- 可以同时使用多个基础模型：Irodori-TTS v4.1 Small、v4 Large，以及从本地导入的基础模型。
  音色在与它训练时相同结构的已安装基础模型上运行。
- 长文本自动分段朗读；可以从面板插入模型支持的表情符号标签。
- 可以用更少显存生成，或用 4 步模型更快地生成。
- 没有文本的录音也能导入：一个模型写出文本，第二个模型交叉校对读音，只有两者不一致的录音需要校对。
- 根据录音和显卡推荐训练参数并训练 LoRA 音色；可以停止、继续、在已完成的音色上接着训练，
  训练期间可以试听样例。
- 保存生成历史，导出音频、音色或整个项目。
- 中英文界面，亮色与暗色主题。

## 运行要求

Windows x64、NVIDIA 显卡和较新的驱动。朗读的文本为日语。
请为模型（v4.1 Small 约 3.5 GB，v4 Large 另需约 13 GB，每个转写模型另需 2–5 GB）和训练检查点
预留磁盘空间。

## 使用打包版

解压 `Irodori-TTS-Desktop.7z`（Windows 11 可直接解压，其他系统用 7-Zip），运行其中的
`Irodori-TTS-Desktop.exe`。请保持文件夹完整；包里自带 Python，
不需要另外安装任何东西。

## 从源码运行

```powershell
git submodule update --init --recursive
uv sync --python 3.10 --extra cu128
cd backend
. ./local-env.ps1
.venv/Scripts/python.exe desktop_app.py
```

首次启动会打开 **开始使用**：检查电脑，下载 v4.1 Small 基础模型和推荐的转写模型；下载中断后会从中断处继续。
连不上网时，用 **从文件导入** 导入模型包（.zip 或 .7z；分卷 7z 选 .7z.001，其余分卷放在同一文件夹）或装着模型文件的文件夹，例如别的电脑导出的
模型文件（对方在 **设置 → 导出已下载的模型**）。每个文件都会先校验再使用。
首次启动有一次操作引导，**设置 → 重新开始引导** 可以再看一遍。

1. 在 **生成** 页用默认音色试一下。
2. 在 **模型** 页 **新建模型** 并 **导入语音**，文本会自动转写；已有 CSV 或 TXT 文本的录音也可以导入。
3. 校对标为 **待校对** 的录音。
4. 在 **训练** 标签页采用推荐参数并开始；需要时会先自动预处理。
5. 训练期间在已保存的检查点旁点 **生成样例** 试听，完成后用该音色生成与导出。

请使用有权使用的录音。内置示例是合成语音。

### 基础模型

基础模型按结构识别，即检查点中记录的模型形状。训练好的音色可以在与它训练时结构相同的任何已安装
基础模型上运行，因此基础模型更新到新版本后，音色仍然可用；如果音色是在另一个版本上训练的，生成页
会提示。音色需要的基础模型未安装时，会说明要下载哪个基础模型，或请导入训练它时使用的基础模型。

- **Irodori-TTS v4.1 Small**（约 3.5 GB）：默认，在 **开始使用** 中下载。
- **Irodori-TTS v4 Large**（约 13 GB）：可选；更慢，显存占用大得多（训练需要 16 GB 或以上显存）。
  使用须遵守 [Gemma 使用条款](https://huggingface.co/Aratako/Irodori-TTS-v4-Large/blob/main/GEMMA_TERMS_OF_USE.md)。
- **设置 → 导入基础模型** 可以从文件夹或 `.safetensors` 文件添加基础模型，旁边需要有它的
  `tokenizer/` 文件夹；也接受量化后的检查点。

目录中的基础模型跟随 Hugging Face 仓库的最新提交；有新版本时，**设置** 会提供更新。安装了两个或以上
基础模型时，生成页可以为默认音色选择基础模型；新建训练时选择要训练的基础模型，训练记录会一直保留它。

**设置 → 下载源** 选择模型和更新从哪里下载：Hugging Face 官方；提供相同文件和版本的 hf-mirror.com
镜像；魔搭 ModelScope；或提供 Hugging Face API 的自定义地址。魔搭的提交与 Hugging Face 不同，所以选择
魔搭时仍由 hf-mirror.com 列出文件和版本，SHA-256 一致的大文件从魔搭下载，其余文件来自 hf-mirror.com。
只有 Hugging Face 会收到 Hugging Face 登录信息。**开始使用** 检测的是到所选下载源的连接。

**设置 → 生成模型** 选择生成时使用的变体，对已在 **开始使用** 中下载了该变体的基础模型生效，其他
基础模型使用它们已有的模型：

- **低显存**（Small 约 0.9 GB，Large 约 3.9 GB）：生成短片段时 Small 约占 2.5 GB 显存（标准 3.3 GB），Large 约占 5.3 GB（标准 13.1 GB）。
- **快速（4 步）**（仅 Small，约 3.1 GB）：采样步数从 40 步降到 4 步，步数和引导强度由模型决定。

**开始使用** 把各基础模型的标准模型和变体一起列为语音模型，下载其中任意一项就能生成。它按生成短片段所需显存检查每个模型：显卡放不下的模型会标出所需显存；标准模型放不下、低显存版
放得下时，低显存版标为推荐：4 GB 显卡上是 Small 的（主按钮会改为下载它），8–12 GB 显卡上是 Large 的。
显卡放不下所选模型时，如果已安装的低显存版放得下，生成页会自动改用它并给出提示。训练好的音色一般不需要
参考录音；30 秒的片段带参考录音最多多占约 2.5 GB 显存。

变体可以不装标准模型单独下载：只装了变体的基础模型可以生成，包括用别人在它上面训练的音色生成，但不能训练，**设置** 中显示为“仅生成”。训练好的音色可以使用其基础模型的变体；训练使用基础模型的
标准模型，之后在 **开始使用** 中下载标准模型即可训练。

### 转写模型

超过 12 秒的录音会在停顿处切开。

| 模型 | 下载 / 显存 | 适用场景 |
|---|---|---|
| whisper-large-v3（默认） | 3.1 GB / 约 8 GB | 读音最准确；真人录音和日常日语 |
| Qwen3-ASR-1.7B（默认交叉校对） | 4.7 GB / 约 5 GB | 汉字与假名用字规范；作为第二意见 |
| anime-whisper | 3.0 GB / 约 4 GB | 游戏、动漫语音；很多词写成假名 |
| Fun-ASR-Nano | 2.0 GB / 约 4 GB | 体积最小；游戏语音听错较多 |

## 数据

用户数据默认在 `Irodori-TTS-Desktop.exe` 旁边的 `data` 文件夹（源码运行时在 `desktop_app.py`
旁边），可以用 `--data-dir path/to/data` 指定其他位置。移动或备份项目时请保留整个项目文件夹。

## 本地 API 与 MCP

同一台电脑上的脚本和 AI 客户端可以通过本地 HTTP API 生成语音。在设置中打开“本地 API”
（默认关闭，端口默认 7863）。API 只监听 `127.0.0.1` 且没有密码，请只在可信的电脑上打开。
应用运行时才可用，一次只运行一个任务（已有任务时返回 `409`）。未指定的参数使用所选声音在
“生成”页保存的设置。

| 接口 | 作用 |
| --- | --- |
| `GET /v1/status` | 应用版本、是否忙碌、语音模型是否就绪 |
| `GET /v1/voices` | 默认声音和训练出的声音（`id`、`name`、`base`） |
| `POST /v1/generate` | `{"text": "…", "voice_id": null, "caption": "…", "seed": 1, "steps": 40}` → `{"task_id": "…"}` |
| `POST /v1/batch` | `{"items": [{"text": "…", "caption": "…", "file_name": "a"}], "voice_id": null}` → `{"task_id": "…"}` |
| `GET /v1/tasks/{id}` | 状态、进度，完成后带 `audio_url` 的记录；批量任务中途停止时也返回已完成的记录 |
| `POST /v1/tasks/{id}/cancel` | 在下一个安全点停止任务 |
| `GET /v1/audio/{record_id}` | 生成记录的 WAV |

其他可选参数：`seconds`、`duration_scale`、`cfg_text`、`cfg_caption`、`cfg_speaker`、
`speaker_strength`、`trim_tail`、`num_candidates`（仅单条生成）。出错时返回
`{"error": "…"}`，状态码为 400、404、409、500 或 503。POST 的请求体必须是 JSON
（`Content-Type: application/json`）。

```bash
curl -X POST http://127.0.0.1:7863/v1/generate -H "Content-Type: application/json" -d "{\"text\": \"こんにちは\"}"
```

`backend/irodori_tts/mcp_server.py` 是 stdio 方式的 [MCP](https://modelcontextprotocol.io) 服务器，只用标准库调用
上述 API。工具有 `list_voices`、`synthesize`（等待完成并保存 WAV 文件）、`synthesize_batch`
和 `get_task`。在 MCP 客户端中添加，例如：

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

## 工程结构

`backend/third_party/Irodori-TTS` 是子模块，指向我们对原项目的 [fork](https://github.com/normalllll/Irodori-TTS)；
计算代码的修改都在 fork 里。本仓库只包含桌面应用；`irodori_cli.py infer` 与 `irodori_cli.py train`
运行 fork 中的命令行工具。开发说明见 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 许可

本项目采用 GPL-3.0-only（[LICENSE](LICENSE)），基于 Aratako 的
[Irodori-TTS](https://github.com/Aratako/Irodori-TTS)（MIT，见 `backend/third_party/Irodori-TTS/LICENSE`）。
模型和其他依赖遵循各自的许可。安装包附带 FFmpeg（GPLv3，见 `runtime/ffmpeg/LICENSE.txt`）和
7-Zip（见 `runtime/7zip/License.txt`）。
