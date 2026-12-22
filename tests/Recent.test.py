#!/usr/bin/python3
"""scan_recent orders files by when they changed, not by how the folder is walked (#29)."""

import importlib.util
import itertools
import os
import tempfile
from pathlib import Path
from unittest.mock import patch

root = Path(__file__).resolve().parent.parent
spec = importlib.util.spec_from_file_location("omaonedrive_status", root / "onedrive-status.py")
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)

BASE = 1786788000


def test_same_second_files_keep_their_order():
  # Newest first. All in one second, "b" and "a" only a nanosecond apart.
  changed = [("new.txt", 900_000_000), ("b.txt", 100_000_001), ("a.txt", 100_000_000)]
  names = [name for name, _ in changed]
  with tempfile.TemporaryDirectory() as directory:
    for name, nanoseconds in changed:
      path = Path(directory) / name
      path.touch()
      stamp = BASE * 1_000_000_000 + nanoseconds
      os.utime(path, ns=(stamp, stamp))
      assert path.stat().st_mtime_ns == stamp, "this filesystem keeps no nanoseconds"
    for order in itertools.permutations(names):
      with patch.object(module.os, "walk", return_value=[(directory, [], list(order))]):
        for limit in range(1, len(names) + 1):
          rows = module.scan_recent(Path(directory), limit)
          assert [row["name"] for row in rows] == names[:limit], (order, limit, rows)
          # The output keeps whole seconds: the panel and the cache read them.
          assert all(row["modifiedTs"] == BASE for row in rows)


if __name__ == "__main__":
  test_same_second_files_keep_their_order()
  print("ok - test_same_second_files_keep_their_order")
