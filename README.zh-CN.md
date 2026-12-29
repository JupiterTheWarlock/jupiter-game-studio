# Jupiter Game Studio

面向 **Cindy** 的通用多项目游戏工作台插件——随包内置一套完整的零依赖工作台引擎（Python 3 标准库 + 原生 ESM 前端），所有项目共用同一套界面与目录标准。

点击 Cindy 窗口右上角图标，或按快捷键 `Mod+Shift+W`（Windows/Linux 为 `Ctrl+Shift+W`，macOS 为 `Cmd+Shift+W`），即可在任意页面一键打开全局右侧栏工作台。

## 统一项目目录标准

点击工作台左栏顶部的项目名即可切换已注册项目、注册新项目（支持系统文件夹选择器）或调整检视目录（本机注册表保存在 `~/.jupiter-game-studio/projects.json`）。工作台按项目目录内容自动点亮对应模块：

| 模块 | 标准目录 / 文件 | 能力 |
| --- | --- | --- |
| **Task** | `tasks.md/todo/` 与 `tasks.md/done/` | 看板/列表双视图、跨列拖拽、归档校验、勾选完成条件、右侧详情抽屉与源码编辑、原子事务写回与并发冲突保护、关联媒体预览 |
| **Publishing** | `Docs/Shared/Publishing/publishing-manifest.json` | 细分为 **Steam 区**（15 个商店语言选项（含意大利语），1:1 玩家视角详情/推荐/搜索/游戏库/活动/成就预览与对标同屏、物料网格与 SHA-256/SHA-1 回执检查、独立浏览器预览 `O`）、**TapTap 区**（支持未启用态与启用后预览/物料检视）与 **社媒区**（多平台推广文章一键复制、推广视频播放检视、渠道 Steam UTM 追踪链接分发） |
| **Folders** | 项目注册的指定子目录（如 `Docs`、`Experiments`） | 目录树浏览、文件名过滤、Markdown / 图片 / 视频 / 音频 / JSON 检视与定位 |
| **真源抽屉** | `Docs/Shared/canonical-registry.json` 或 `.workbench/canonical-registry.json` | 左下角真源状态圆点与右侧滑出校验抽屉，自动核验路径与 SHA-256 哈希 |

## 运行要求与权限

- **运行环境**：本机 Python 3.10+（仅用标准库，无需安装第三方包）。
- `mcpApps.host`：窗口右上角按钮、快捷键命令、全局右侧栏视图。
- `network.hosts`：仅限本机回环地址（`http://127.0.0.1:60188`）。
- `node`：按需启动的 Node 托管进程，负责拉起与回收随包的 `studio/server.py`。
- `pick`：注册项目时呼出系统原生目录选择器。

## 许可协议

MIT
