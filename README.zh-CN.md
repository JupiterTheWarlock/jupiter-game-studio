# Jupiter Game Studio

一款面向 **Cindy** 的通用多项目本地工作台插件。

点击 Cindy 窗口右上角图标，或按快捷键 `Mod+Shift+W`（Windows/Linux 为 `Ctrl+Shift+W`，macOS 为 `Cmd+Shift+W`），即可在任意页面一键打开右侧栏全局工作台，注册本地项目目录并在多个项目间自由切换。

## 核心能力

- **右上角原生入口 + 快捷键**：挂载在 Cindy 主窗口标题栏右上角（`window.titlebar`），并绑定 `Mod+Shift+W`。打开的是全局右侧栏页签，切换对话不丢失，支持最大化与独立弹窗。
- **多项目注册与切换**：支持按「项目名 + 本地文件夹路径 + 指定检视子目录」注册多个项目（保存在本机 `~/.jupiter-game-studio/projects.json`），随时切换、调整目录或移除注册（不删硬盘文件）。
- **统一项目目录检视标准**：
  - **任务看板（`tasks.md/todo/` 与 `tasks.md/done/`）**：看板/列表双视图、`/` 搜索、状态筛选、直接勾选完成项、状态流转与归档、源码编辑及关联媒体预览。
  - **指定目录检视**：按项目配置的文件夹列表提供目录树浏览、文件名过滤、Markdown 渲染、图片/音频/视频/JSON/文本预览，以及系统定位/打开。
  - **真源资产校验（`Docs/Shared/canonical-registry.json` 或 `.workbench/canonical-registry.json`）**：自动校验资产文件存在性与 SHA-256 哈希，支持缩略图预览与文件定位。
  - **项目自带工作台托管（`.workbench/workbench.json` 或 `tools/workbench/server.py`）**：自动探活或按需拉起项目专属本地工作台，通过本机回环代理（`127.0.0.1:60189`）无缝嵌入侧边栏。

## 统一扩展工作台协议（`.workbench/workbench.json`）

任意项目都可在根目录放置 `.workbench/workbench.json` 来接入专属本地工作台：

```json
{
  "title": "项目工作台",
  "command": ["py", "-3", "tools/workbench/server.py", "--root", "{root}", "--port", "{port}"],
  "port": 60088,
  "healthPath": "/api/plugins"
}
```

或指向本机已运行的回环服务地址：

```json
{
  "title": "本地控制台",
  "url": "http://127.0.0.1:5173/"
}
```

仓库内若存在标准路径 `tools/workbench/server.py`，无需额外配置也会自动识别。

## 声明权限

- `mcpApps.host`：窗口右上角按钮、快捷键命令、全局右侧栏视图。
- `network.hosts`：仅限本机回环地址（`http://127.0.0.1:60188`、`http://127.0.0.1:60189`），不访问公网。
- `node`：零依赖按需本地 Node 工作进程，负责运行通用工作台服务与按需托管项目工作台。
- `pick`：注册项目时呼出系统原生目录选择器。

## 许可协议

MIT
