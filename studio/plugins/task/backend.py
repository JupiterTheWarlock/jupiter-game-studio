import hashlib

from serve import Board, Problem, task_paths


def initialize(context):
    context.tasks = Board(context.root)


def stamp(board):
    fingerprint = hashlib.sha256()
    for path in sorted(task_paths(board.root)):
        stat = path.stat()
        fingerprint.update(f"{path}:{stat.st_size}:{stat.st_mtime_ns}\n".encode())
    return fingerprint.hexdigest()


def request(context, route, query, payload):
    board = context.tasks
    if route == "badge" and payload is None:
        return {"count": len(list((board.root / "tasks.md/todo").glob("*.md")))}
    if route == "list" and payload is None:
        before = stamp(board)
        return {**board.listing(), "stamp": before}
    if route == "stamp" and payload is None:
        return {"stamp": stamp(board)}
    if route == "save" and payload is not None:
        return board.save(payload)
    raise Problem("接口不存在。", 404)
