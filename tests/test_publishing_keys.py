import csv
import hashlib
import importlib.util
import sys
import tempfile
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "studio"))
spec = importlib.util.spec_from_file_location("publishing_backend", ROOT / "studio/plugins/publishing/backend.py")
backend = importlib.util.module_from_spec(spec)
spec.loader.exec_module(backend)


class FakeBoard:
    def __init__(self, root):
        import threading

        self.root = root
        self.lock = threading.RLock()


class PublishingKeysTests(unittest.TestCase):
    def make_ledger(self, directory):
        path = directory / ".workbench" / "steam-keys-test.csv"
        path.parent.mkdir()
        fields = ["编号", "序列号类型与标签", "Steam序列号", "当前状态", "领取人昵称", "分配活动/渠道", "主页链接", "联系方式与互动状态", "派发方式", "实际发送时间", "备注"]
        with path.open("w", encoding="utf-8-sig", newline="") as file:
            writer = csv.DictWriter(file, fieldnames=fields, lineterminator="\n")
            writer.writeheader()
            writer.writerows([
                {"编号": "G-001", "序列号类型与标签": "Giveaway", "Steam序列号": "AAAAA-BBBBB-CCCCC", "当前状态": "未分配"},
                {"编号": "P-001", "序列号类型与标签": "Press", "Steam序列号": "DDDDD-EEEEE-FFFFF", "当前状态": "预留锁定"},
            ])
        return path

    def test_load_mask_and_summary(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            path = self.make_ledger(root)
            result = backend.key_ledger(FakeBoard(root))
            self.assertEqual(result["state"], "ready")
            self.assertEqual(len(result["rows"]), 2)
            self.assertEqual(result["rows"][0]["maskedKey"], "AAAAA-•••••-CCCCC")
            self.assertEqual(result["summary"]["reserved"], 1)
            self.assertEqual(result["summary"]["byType"]["Giveaway"]["unissued"], 1)
            self.assertTrue(path.read_bytes().startswith(b"\xef\xbb\xbf"))

    def test_edit_round_trip_and_optimistic_revision(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            self.make_ledger(root)
            board = FakeBoard(root)
            before = backend.key_ledger(board)
            after = backend.key_ledger(board, {"revision": before["revision"], "updates": [{"id": "G-001", "fields": {"status": "sent", "recipient": "tester", "sentAt": "2026-12-20", "notes": "local test"}}]})
            row = next(row for row in after["rows"] if row["id"] == "G-001")
            self.assertEqual(row["status"], "sent")
            self.assertEqual(row["recipient"], "tester")
            self.assertEqual(row["sentAt"], "2026-12-20")
            self.assertEqual(row["steamKey"], "AAAAA-BBBBB-CCCCC")
            with self.assertRaises(backend.Problem) as error:
                backend.key_ledger(board, {"revision": before["revision"], "updates": []})
            self.assertEqual(error.exception.status, 409)


if __name__ == "__main__":
    unittest.main()
