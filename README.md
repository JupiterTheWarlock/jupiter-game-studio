# Jupiter Game Studio

A universal multi-project local studio workbench plugin for **Cindy**.

Click the top-right titlebar icon or press `Mod+Shift+W` (`Ctrl+Shift+W` on Windows/Linux, `Cmd+Shift+W` on macOS) to open the persistent right-sidebar workbench from any view, register local project folders, and switch projects on the fly.

## Features

- **Top-Right Titlebar Button + Shortcut**: Always available in Cindy's main window titlebar (`window.titlebar`) with shortcut `Mod+Shift+W`. Opens or focuses a global right-sidebar tab that stays alive across conversations.
- **Multi-Project Registry**: Register any local folder with a display name and selected inspection folders (`~/.jupiter-game-studio/projects.json`). Switch, edit, or unregister projects anytime without touching files on disk.
- **Unified Project Inspection Standard**:
  - **Tasks (`tasks.md/todo/` & `tasks.md/done/`)**: Board & list views, `/` search, status filtering, checklist toggling, status updates / archiving, inline Markdown editing, and linked media previews.
  - **Folders**: Browse any configured project subfolder with instant filename search, safe Markdown rendering, image/audio/video/JSON/text inspection, and native open/reveal actions.
  - **Canonical Assets (`Docs/Shared/canonical-registry.json` or `.workbench/canonical-registry.json`)**: Automatic SHA-256 hash verification, missing-file checks, and thumbnail previews.
  - **Embedded Project Workbench (`.workbench/workbench.json` or `tools/workbench/server.py`)**: Automatically starts or reuses a project's dedicated local workbench server and embeds it seamlessly through a loopback proxy (`127.0.0.1:60189`).

## Unified Project Extension Contract (`.workbench/workbench.json`)

Any project can optionally declare a dedicated local workbench at `<project-root>/.workbench/workbench.json`:

```json
{
  "title": "Project Workbench",
  "command": ["py", "-3", "tools/workbench/server.py", "--root", "{root}", "--port", "{port}"],
  "port": 60088,
  "healthPath": "/api/plugins"
}
```

Or connect to an already-running loopback URL:

```json
{
  "title": "Dev Dashboard",
  "url": "http://127.0.0.1:5173/"
}
```

Projects containing `tools/workbench/server.py` are also discovered automatically.

## Permissions

- `mcpApps.host`: Top-right titlebar button, shortcut command, and global sidebar view.
- `network.hosts`: Loopback only (`http://127.0.0.1:60188` and `http://127.0.0.1:60189`). No external network access.
- `node`: On-demand zero-dependency local Node.js worker serving the unified workbench UI and managing optional project workbench processes.
- `pick`: Native OS folder picker for registering project directories.

## License

MIT
