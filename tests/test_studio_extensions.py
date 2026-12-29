import json
import tempfile
import unittest
from pathlib import Path

from studio import registry, server


class StudioExtensionsTest(unittest.TestCase):
    def test_steam_heading_spacing(self):
        from studio.plugins.publishing import backend

        copy = "Intro\n\n## Title\n\nFirst\n\nSecond\n\n[GIF 1]\n\n## Features\n\n- Item"
        self.assertEqual(
            backend._copy_bbcode(copy, ["clip"]),
            '[p]Intro[/p][h2]Title[/h2][p]First[/p][p]Second[/p]'
            '[p][img src="{STEAM_APP_IMAGE}/extras/clip"][/img][/p]'
            '[h2]Features[/h2][list]\n[*]Item\n[/list]',
        )

    def test_steam_locale_resources(self):
        from studio.plugins.publishing import backend

        steam = Path(backend.__file__).parent / "web" / "steam"
        flags = json.loads((steam / "account-flags.json").read_text("utf-8"))
        self.assertEqual(backend.LOCALES["italian"], "it")
        self.assertEqual(set(flags), set(backend.LOCALES))
        for lang in backend.LOCALES:
            with self.subTest(lang=lang):
                template = json.loads((steam / f"{lang}.json").read_text("utf-8"))
                self.assertIn("game_description_snippet", template["summary"])
                self.assertTrue(template["labels"]["GameAction_Download"])
                self.assertTrue(flags[lang]["ranking"])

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

    def _files(self, root):
        import inventory  # same module object the plugin backends import
        from studio.serve import ProjectFiles
        inventory.CACHE_HOME = Path(self.cache.name)
        files = ProjectFiles(root)
        files.active_project = {"id": "test", "name": "Test", "root": str(root), "capabilities": {"exists": True}}
        inventory.get(files).refresh(wait=True)
        return files

    def setUp(self):
        self.cache = tempfile.TemporaryDirectory()

    def tearDown(self):
        self.cache.cleanup()

    def test_audio_and_art_scan_empty_project(self):
        with tempfile.TemporaryDirectory() as temp:
            files = self._files(Path(temp))
            from studio.plugins.audio import backend as audio
            from studio.plugins.art import backend as art
            self.assertEqual(audio.request(files, "assets", {}, None)["total"], 0)
            self.assertEqual(art.request(files, "assets", {}, None)["total"], 0)

    def test_optional_muted_inventory_scopes(self):
        import inventory
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            config = root / ".workbench" / "studio.json"
            config.parent.mkdir()
            config.write_text(json.dumps({"inventory": {"muted": ["Roguelite/Assets", "Experiments\\QA", 3]}}), encoding="utf-8")
            self.assertEqual(inventory.muted_scopes(root), ["Roguelite/Assets", "Experiments/QA"])

    def test_art_guid_alignment_and_audio_status(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            image = root / "Incremental/Assets/__AAASewerKing/Art/icon.png"
            image.parent.mkdir(parents=True)
            image.write_bytes(b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR\0\0\0\x40\0\0\0\x20" + b"\0" * 16)
            (image.with_name(image.name + ".meta")).write_text("guid: abcdef0123456789abcdef0123456789\nTextureImporter:\n  spriteMode: 1\n  maxTextureSize: 2048\n", encoding="utf-8")
            orphan = image.with_name("unused.png")
            orphan.write_bytes(image.read_bytes())
            scene = root / "Incremental/Assets/Scenes/Main.unity"
            scene.parent.mkdir(parents=True)
            scene.write_text("m_Script: {fileID: 0, guid: abcdef0123456789abcdef0123456789, type: 3}", encoding="utf-8")
            audio = root / "Experiments/Audio/test.ogg"
            audio.parent.mkdir(parents=True)
            audio.write_bytes(b"OggS" + b"x" * 20)
            copy = root / "Experiments/Art/icon.png"
            copy.parent.mkdir(parents=True)
            copy.write_bytes(image.read_bytes())
            files = self._files(root)
            from studio.plugins.audio import backend as audio_backend
            from studio.plugins.art import backend as art_backend
            assets = audio_backend.request(files, "assets", {"scope": "@all"}, None)["assets"]
            self.assertEqual(assets[0]["engineStatus"], "experiment-candidate")
            engine = art_backend.request(files, "assets", {}, None)
            self.assertEqual(engine["matched"], 2)  # default scope is engine roots only
            icon = next(item for item in engine["items"] if item["path"].endswith("icon.png"))
            self.assertEqual(icon["referenceCount"], 1)
            self.assertEqual(icon["dimensions"], [64, 32])
            detail = art_backend.request(files, "detail", {"path": icon["path"]}, None)
            self.assertEqual(detail["meta"]["spriteMode"], "1")
            self.assertEqual(detail["references"], ["Incremental/Assets/Scenes/Main.unity"])
            orphans = art_backend.request(files, "assets", {"state": "orphan"}, None)
            self.assertEqual([x["name"] for x in orphans["items"]], ["unused.png"])
            outside = art_backend.request(files, "assets", {"scope": "Experiments"}, None)
            self.assertEqual([x["engineStatus"] for x in outside["items"]], ["outside"])
            paged = art_backend.request(files, "assets", {"scope": "@all", "limit": "1", "offset": "1"}, None)
            self.assertEqual((paged["matched"], len(paged["items"])), (3, 1))
            scopes = {s["id"] for s in engine["facets"]["scopes"]}
            self.assertEqual(scopes, {"Incremental/Assets", "Experiments/Art"})

    def test_audio_use_status_and_folders(self):
        import struct
        def wav(path, seconds):
            rate = 8000
            data = b"\0\0" * int(rate * seconds)
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(b"RIFF" + struct.pack("<I", 36 + len(data)) + b"WAVEfmt " + struct.pack("<IHHIIHH", 16, 1, 1, rate, rate * 2, 2, 16) + b"data" + struct.pack("<I", len(data)) + data)
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            used = root / "Incremental/Assets/Audio/theme.wav"
            wav(used, 25)
            used.with_name("theme.wav.meta").write_text("guid: 0123456789abcdef0123456789abcdef\nAudioImporter:\n  loadType: 2\n", encoding="utf-8")
            idle = root / "Incremental/Assets/Audio/click.wav"
            wav(idle, 0.5)
            idle.with_name("click.wav.meta").write_text("guid: fedcba9876543210fedcba9876543210\nAudioImporter:\n  loadType: 0\n", encoding="utf-8")
            prefab = root / "Incremental/Assets/Prefabs/Music.prefab"
            prefab.parent.mkdir(parents=True)
            prefab.write_text("m_audioClip: {fileID: 8300000, guid: 0123456789abcdef0123456789abcdef, type: 3}", encoding="utf-8")
            wav(root / "Experiments/Audio/batch-1/take.wav", 1.0)
            (root / "Experiments/Audio/batch-1/song.odb").write_bytes(b"odb")
            files = self._files(root)
            from studio.plugins.audio import backend as audio
            status = {a["name"]: a["engineStatus"] for a in audio.request(files, "assets", {}, None)["assets"]}
            self.assertEqual(status, {"theme.wav": "engine-used", "click.wav": "unreferenced", "take.wav": "experiment-candidate", "song.odb": "project"})
            page = audio.request(files, "assets", {"use": "music"}, None)
            self.assertEqual([a["name"] for a in page["assets"]], ["theme.wav"])
            self.assertAlmostEqual(page["assets"][0]["duration"], 25, places=1)
            self.assertEqual(page["facets"]["uses"], {"music": 1, "sound": 2, "daw": 1})
            used_only = audio.request(files, "assets", {"state": "engine-used"}, None)
            self.assertEqual(used_only["matched"], 1)
            batch = audio.request(files, "assets", {"prefix": "Experiments/Audio"}, None)
            self.assertEqual(sorted(a["name"] for a in batch["assets"]), ["song.odb", "take.wav"])
            tree = audio.request(files, "folders", {"prefix": "Experiments/Audio"}, None)
            self.assertEqual(tree["folders"], [{"name": "batch-1", "path": "Experiments/Audio/batch-1", "count": 2}])

    def test_index_cache_reloads_without_rescan(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            (root / "Assets").mkdir()
            (root / "Assets" / "a.wav").write_bytes(b"RIFF")
            files = self._files(root)
            import inventory  # same module object the plugin backends import
            fresh = inventory.ProjectIndex(files.root)
            self.assertEqual(fresh.state, "cached")
            self.assertIn("Assets/a.wav", fresh.entries)

    def test_project_icon_must_stay_inside_root(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            (root / "icon.png").write_bytes(b"\x89PNG")
            self.assertEqual(registry.normalize_icon(root.resolve(), "icon.png"), "icon.png")
            self.assertIsNone(registry.normalize_icon(root.resolve(), ""))
            with self.assertRaises(ValueError):
                registry.normalize_icon(root.resolve(), "../outside.png")


if __name__ == "__main__":
    unittest.main()
