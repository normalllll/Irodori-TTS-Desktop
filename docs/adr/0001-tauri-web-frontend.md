# ADR 0001：桌面界面改用 Tauri + Web 前端，Python 只做后端

- 状态：已采纳
- 日期：2026-12-10

## 背景

- 桌面界面现在是 PySide6 Qt Widgets 加 PySide6-Fluent-Widgets，界面、QtMultimedia 播放和任务调度都在同一个进程里。界面进程一旦在原生层崩溃，整个应用直接退出。
- 接入 Irodori-TTS v5 后，生成页需要一个能编辑 tag 的文本编辑器：用中文标签显示英文 tag，提供补全、插入面板、成对标记包裹和实时检查，同时保证文本原文就是模型输入的格式。
- 界面要按设计稿还原，而且看起来要像为这个产品设计的桌面软件，而不是套用组件库默认样式的后台系统。
- 计算部分（codec、推理运行时、训练、worker 子进程）已经和界面分开运行，通过任务事件通信。`backend/irodori_tts/desktop/api.py` 已经提供了本地 HTTP 接口。

## 决策

界面用 Tauri 2 加 Web 前端重写。Python 只作为后端进程，负责数据、任务调度和计算，不再包含任何界面代码。

### 进程与通信

- Tauri 启动时用 sidecar 拉起 Python 后端。后端只监听本机地址，所有请求都要带上 Tauri 启动时生成并传给后端的令牌。
- 后端用 FastAPI + uvicorn。普通操作走 HTTP，任务进度（生成、训练、下载、预处理）走 WebSocket 推送，内容就是 worker 现有的任务事件。
- 推理、训练和预处理继续在独立的 worker 子进程里运行，现有的进程模型保持不变。
- 前端的接口类型由 FastAPI 生成的 OpenAPI 描述，经 openapi-typescript 自动生成，不手写。
- 文件对话框、拖入文件、打开文件夹、窗口状态、单实例运行和自动更新，都用 Tauri 官方插件实现。

### 前端技术栈

| 用途 | 选型 |
| --- | --- |
| 外壳 | Tauri 2（Windows 上使用 WebView2） |
| 语言与构建 | TypeScript（strict）、React 19、Vite、Bun |
| 路由 | TanStack Router |
| 组件行为 | Base UI，按 shadcn/ui 的方式把组件源码放进仓库自行维护 |
| 样式 | Tailwind CSS v4，颜色、字号、间距、圆角用项目自己的设计变量，不用 shadcn 默认主题 |
| 图标 | Fluent UI System Icons |
| 字体 | 界面用系统字体（Segoe UI Variable、Microsoft YaHei UI）；日文内容用随应用打包的 Noto Sans JP，并标注 `lang="ja"` |
| tag 编辑器 | CodeMirror 6 |
| 服务端数据 | TanStack Query |
| 界面状态 | Zustand |
| 表单与校验 | React Hook Form + Zod |
| 长列表 | TanStack Virtual |
| 波形与播放 | wavesurfer.js 7 |
| 图表 | ECharts，按需引入 |
| 动效 | 只用 CSS 过渡和 Base UI 的状态属性 |
| 多语言 | i18next + react-i18next，支持中文和英文 |
| 代码检查 | ESLint（flat config，含 react-hooks、jsx-a11y）+ Prettier |
| 测试 | `bun test` + happy-dom + Testing Library；端到端用 `playwright-core` 驱动系统自带的 Edge，由 `bun test` 运行，对着模拟后端 |

### 后端

- Python 3.12，与 Irodori-TTS v5 上游代码的要求一致；打包的 runtime 使用同一版本。
- 继续用 ruff 做检查，后端测试沿用现有的 unittest 测试。

### 仓库与打包

- 仓库根目录只放文档和两个子目录：前端在 `app/`（Web 源码和 `src-tauri/`）；Python 后端全部在 `backend/`（`pyproject.toml`、`irodori_tts/` 包、测试、脚本和示例，fork 子模块在 `backend/third_party/Irodori-TTS`）。Qt 界面代码全部删除。
- 安装包用 Tauri 的 NSIS 打包，Python runtime 和 ffmpeg 作为资源一起打进去。

## 理由

- **崩溃隔离**：WebView2 的页面渲染在独立进程里运行，页面崩溃不会让窗口直接消失，可以重新加载。音频播放改由浏览器完成，原生多媒体组件不再跑在应用进程里。
- **按设计稿还原**：设计稿本身就是 HTML/CSS，前端用的是同一套技术，阴影、模糊、排版和动效都能按原样实现。
- **tag 编辑器**：CodeMirror 6 直接编辑原文，标签只是显示效果。补全、成对标记、整体跳过和删除、实时检查都有现成的扩展点，存进去的文本就是模型要的格式，不需要来回转换。
- **组件可控**：Base UI 只负责焦点、键盘、无障碍和弹层定位等行为，外观全部由项目样式决定。组件源码放在仓库里，上游改版不会直接改变界面。Base UI 是 shadcn/ui 默认的组件底层，维护活跃，自带组合框、数字输入框和抽屉，生成页和训练页都要用到。
- **不像后台系统**：外观由项目自己的设计变量决定，配合 Fluent 图标和系统字体，界面读起来是 Windows 桌面软件，而不是通用组件库的默认样子。
- **接口一致**：后端的数据结构是字段定义的唯一来源，前端类型从它生成。两边字段名不一致时，构建阶段就会失败。
- **长期维护**：选型都是各自领域里维护活跃的主流方案。ECharts 由 Apache 维护；ESLint 的 React 和无障碍规则插件最完整。

## 考虑过的其他方案

- **继续用 Qt，只把 Fluent-Widgets 换成原生控件**：改动最小。但做不到对崩溃的进程隔离，设计稿还原度也有限，tag 标签要靠 `QTextObjectInterface` 自己绘制。
- **Electron**：自带 Chromium，各平台渲染完全一致，但安装包和内存占用都大得多。Windows 上的 WebView2 已经是 Chromium 内核。
- **Svelte 5 或 Solid**：运行时更轻，但组件库、编辑器集成和现成答案都比 React 少，长期维护的风险更高。
- **组件底层用 Radix UI**：仍有维护，但更新明显放慢，也缺少组合框和数字输入框。
- **组件底层用 React Aria**：无障碍和国际化最完整，但体积最大，这些优势在桌面应用里大多用不上。
- **成套组件库（MUI、Ant Design、Fluent UI React）**：自带一套外观，要还原设计稿就得反复覆盖样式。
- **TipTap、Lexical 这类富文本编辑器**：内部有自己的文档结构，需要和 tag 原文互相转换，存取时容易出现格式差异。
- **uPlot**：更轻，但基本由一位作者维护。
- **Biome**：只有一个工具、速度快，但 React Hooks 和无障碍相关的规则覆盖不如 ESLint 插件全。

## 影响

- 现有约 1.3 万行 Qt 界面代码要用 TypeScript 重写，相应的 Qt 界面测试改为 `bun test` 和 Playwright 测试。
- `backend/irodori_tts/desktop/api.py` 扩展成覆盖所有界面操作的 FastAPI 服务，任务事件通过 WebSocket 推送。
- 翻译从 Qt 的 `.ts`/`.qm` 文件迁移到 i18next 的 JSON 文件。
- 构建需要 Rust 和 Bun 工具链，再加上 Python runtime。
- 界面布局要随窗口大小自适应：任何尺寸下都不出现横向滚动，按钮和单行文字不被截断；中文、英文和超长名称下都要检查。
