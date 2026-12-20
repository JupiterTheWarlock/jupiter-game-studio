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
                {"编号": "P-002", "序列号类型与标签": "Press", "Steam序列号": "GGGGG-HHHHH-IIIII", "当前状态": "未分配"},
            ])
        return path

    def test_load_mask_and_summary(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            path = self.make_ledger(root)
            result = backend.key_ledger(FakeBoard(root))
            self.assertEqual(result["state"], "ready")
            self.assertEqual(len(result["rows"]), 3)
            self.assertEqual(result["rows"][0]["maskedKey"], "AAAAA-•••••-CCCCC")
            self.assertEqual(result["summary"]["reserved"], 1)
            self.assertEqual(result["summary"]["byType"]["Giveaway"]["unissued"], 1)
            self.assertTrue(path.read_bytes().startswith(b"\xef\xbb\xbf"))

    def test_edit_round_trip_and_optimistic_revision(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            path = self.make_ledger(root)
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

    def test_activation_fields_and_summary(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            path = self.make_ledger(root)
            with path.open("r", encoding="utf-8-sig", newline="") as file:
                reader = csv.DictReader(file)
                fields = list(reader.fieldnames or [])
                rows = list(reader)
            fields.extend(["激活状态", "激活时间", "最近核查时间"])
            rows[0].update({"激活状态": "已激活", "激活时间": "2026-12-19T15:02:59+00:00", "最近核查时间": "2026-12-20T00:00:00+08:00"})
            with path.open("w", encoding="utf-8-sig", newline="") as file:
                writer = csv.DictWriter(file, fieldnames=fields, lineterminator="\n")
                writer.writeheader()
                writer.writerows(rows)
            result = backend.key_ledger(FakeBoard(root))
            row = result["rows"][0]
            self.assertEqual(row["activationStatus"], "activated")
            self.assertEqual(row["activationStatusLabel"], "已激活")
            self.assertEqual(result["summary"]["activated"], 1)
            self.assertEqual(result["summary"]["byType"]["Giveaway"]["activated"], 1)

    def test_server_allocates_and_respects_revision(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            path = self.make_ledger(root)
            board = FakeBoard(root)
            before = backend.key_ledger(board)
            result = backend.issue_keys(board, {
                "revision": before["revision"], "type": "Giveaway", "mode": "send",
                "recipient": "tester", "fields": {"channel": "unit"},
            })
            self.assertEqual(result["issued"][0]["id"], "G-001")
            self.assertEqual(result["issued"][0]["status"], "sent")
            self.assertEqual(result["rows"][0]["status"], "sent")
            from datetime import date
            self.assertEqual(result["rows"][0]["sentAt"], date.today().isoformat())
            self.assertIn("已发", path.read_text(encoding="utf-8-sig"))
            row = next(item for item in result["rows"] if item["id"] == "G-001")
            self.assertEqual(row["recipient"], "tester")
            self.assertEqual(row["channel"], "unit")
            before_reserve = backend.key_ledger(board)
            reserved = backend.issue_keys(board, {"revision": before_reserve["revision"], "type": "Press", "mode": "reserve", "recipient": "reserve-user"})
            self.assertEqual(next(item for item in reserved["rows"] if item["id"] == "P-002")["status"], "reserved")
            self.assertEqual(next(item for item in reserved["rows"] if item["id"] == "P-002")["sentAt"], "")
            self.assertIn("预留", path.read_text(encoding="utf-8-sig"))
            with self.assertRaises(backend.Problem) as error:
                backend.issue_keys(board, {"revision": before["revision"], "type": "Giveaway"})
            self.assertEqual(error.exception.status, 409)

    def test_batch_issue_keeps_per_line_contact_and_checks_stock(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            path = self.make_ledger(root)
            board = FakeBoard(root)
            before = backend.key_ledger(board)
            with self.assertRaises(backend.Problem) as error:
                backend.issue_keys(board, {"revision": before["revision"], "type": "Press", "mode": "send",
                                           "recipients": [{"recipient": "a"}, {"recipient": "b"}]})
            self.assertEqual(error.exception.status, 409)  # only one unissued Press key
            result = backend.issue_keys(board, {"revision": before["revision"], "type": "Press", "mode": "send",
                                                "recipients": [{"recipient": "media", "contact": "m@example.com"}],
                                                "fields": {"method": "邮件"}})
            self.assertEqual(result["issued"][0]["recipient"], "media")
            row = next(item for item in result["rows"] if item["id"] == "P-002")
            self.assertEqual((row["contact"], row["method"], row["status"]), ("m@example.com", "邮件", "sent"))
            # Revoking through the normal update path writes the Chinese unissued value.
            undone = backend.key_ledger(board, {"revision": result["revision"], "updates": [{"id": "P-002", "fields": {"status": "unissued", "recipient": "", "sentAt": ""}}]})
            self.assertEqual(next(item for item in undone["rows"] if item["id"] == "P-002")["status"], "unissued")
            self.assertIn("未发", path.read_text(encoding="utf-8-sig"))


if __name__ == "__main__":
    unittest.main()
