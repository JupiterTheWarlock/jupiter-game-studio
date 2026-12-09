# Jupiter Game Studio

A unified multi-project game studio workbench plugin for **Cindy**, powered by a single bundled zero-dependency Python 3 + native ESM workbench engine.

Click the top-right titlebar icon or press `Mod+Shift+W` (`Ctrl+Shift+W` on Windows/Linux, `Cmd+Shift+W` on macOS) to open the global right-sidebar workbench from any view.

## Unified Project Directory Standard

Register any local project folder (persisted per machine in `~/.jupiter-game-studio/projects.json`). The workbench automatically enables modules matching the project's folders:

| Module | Project Path Convention | Capabilities |
| --- | --- | --- |
| **Task** | `tasks.md/todo/` & `tasks.md/done/` | Kanban & list views, drag-and-drop status changes, archive validation, checklist toggling, Markdown editor, conflict-safe atomic writes, linked media previews |
| **Publishing** | `Docs/Shared/Publishing/publishing-manifest.json` | 14-locale 1:1 Steam Store / Discover / Search / Library / Events / Achievements previews, TapTap preview, asset grid & inspector, slot SHA-256 / SHA-1 checks, standalone browser preview (`O`), optional `Docs/Shared/Publishing/benchmarks/<lang>.json` competitor comparisons |
| **Folders** | Any registered subfolders (e.g. `Docs`, `Experiments`) | Tree browser, filename filter, Markdown / image / video / audio / JSON inspection, reveal & open |
| **SSOT Drawer** | `Docs/Shared/canonical-registry.json` or `.workbench/canonical-registry.json` | Bottom-left status dot & slide-out canonical asset hash verification drawer |

Click the project name in the top-left of the workbench sidebar to switch projects, register a new project (via native folder picker or path), or adjust inspected folders.

## Requirements & Permissions

- **Runtime**: Python 3.10+ (standard library only, no `pip install`).
- `mcpApps.host`: Top-right titlebar button, shortcut command, global right-sidebar view.
- `network.hosts`: Loopback only (`http://127.0.0.1:60188`).
- `node`: On-demand Node.js launcher that starts and supervises the bundled `studio/server.py`.
- `pick`: Native OS folder picker for registering projects.

## License

MIT
