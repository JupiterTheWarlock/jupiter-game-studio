import json
import tempfile
import unittest
from pathlib import Path

from studio import registry, server


class StudioExtensionsTest(unittest.TestCase):
    def test_project_plugin_discovery_and_isolation(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            plugin = root / ".workbench" / "plugins" / "notes"
            (plugin / "web").mkdir(parents=True)
            (plugin / "plugin.json").write_text(json.dumps({"label": "Notes", "entry": "view.js"}), encoding="utf-8")
            (plugin / "web" / "view.js").write_text("export function mount() {}", encoding="utf-8")
            builtins = server.discover(Path(server.HERE) / "plugins")
            loaded = server.discover_project_plugins(root, builtins)
            self.assertIn("notes", loaded)
            self.assertTrue(loaded["notes"][2].resolve().is_relative_to((root / ".workbench" / "plugins").resolve()))
            other = Path(temp) / "other"
            other.mkdir()
            self.assertEqual(server.discover_project_plugins(other, builtins), {})

    def test_project_plugin_rejects_path_escape(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            plugin = root / ".workbench" / "plugins" / "bad"
            plugin.mkdir(parents=True)
            (plugin / "plugin.json").write_text(json.dumps({"entry": "../outside.js"}), encoding="utf-8")
            builtins = server.discover(Path(server.HERE) / "plugins")
            self.assertEqual(server.discover_project_plugins(root, builtins), {})

    def test_audio_and_art_scan_empty_project(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            board = registry  # keep this test independent of the user registry
            from studio.serve import ProjectFiles
            files = ProjectFiles(root)
            files.active_project = {"id": "test", "name": "Test", "root": str(root), "capabilities": {"exists": True}}
            from studio.plugins.audio import backend as audio
            from studio.plugins.art import backend as art
            self.assertEqual(audio.request(files, "assets", {}, None)["total"], 0)
            self.assertEqual(art.request(files, "assets", {}, None)["total"], 0)

    def test_art_guid_alignment_and_audio_status(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            image = root / "Incremental/Assets/__AAASewerKing/Art/icon.png"
            image.parent.mkdir(parents=True)
            image.write_bytes(b"\x89PNG\r\n\x1a\n" + b"\0" * 32)
            (image.with_name(image.name + ".meta")).write_text("guid: abcdef0123456789abcdef0123456789\nTextureImporter:\n  spriteMode: 1\n  maxTextureSize: 2048\n", encoding="utf-8")
            scene = root / "Incremental/Assets/Scenes/Main.unity"
            scene.parent.mkdir(parents=True)
            scene.write_text("m_Script: {fileID: 0, guid: abcdef0123456789abcdef0123456789, type: 3}", encoding="utf-8")
            audio = root / "Experiments/Audio/test.ogg"
            audio.parent.mkdir(parents=True)
            audio.write_bytes(b"OggS" + b"x" * 20)
            from studio.serve import ProjectFiles
            files = ProjectFiles(root)
            from studio.plugins.audio import backend as audio_backend
            from studio.plugins.art import backend as art_backend
            assets = audio_backend.scan(files)
            self.assertEqual(assets[0]["engineStatus"], "experiment-candidate")
            art = art_backend.collect(files, True)
            icon = next(item for item in art["assets"] if item["path"].endswith("icon.png"))
            self.assertEqual(icon["referenceCount"], 1)
            self.assertEqual(icon["meta"]["spriteMode"], "1")


if __name__ == "__main__":
    unittest.main()
