#!/usr/bin/python3
"""Journal-parsing tests pinned to real onedrive CLI message wording.

The fixture files under tests/fixtures/ hold journalctl JSON lines using the
exact message formats emitted by the CLI version named in the file. When a new
CLI version changes its wording, add a fixture for it rather than editing the
existing ones.
"""

import importlib.util
import json
import sys
from pathlib import Path

root = Path(__file__).resolve().parent.parent
spec = importlib.util.spec_from_file_location("omaonedrive_status", root / "onedrive-status.py")
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)

BASE = 1786788000
SERVICE = {
  "serviceAvailable": True,
  "running": True,
  "enabled": True,
  "activeState": "active",
  "serviceFailed": False,
  "resyncRequired": False,
}


def journal_from_text(text, now=None, invocation_id=""):
  module.command_output = lambda command, timeout=4: (0, text)
  return module.journal_state("onedrive.service", now=now, invocation_id=invocation_id)


def journal_from_fixture(name, now=None, invocation_id=""):
  text = (root / "tests" / "fixtures" / name).read_text()
  return journal_from_text(text, now=now, invocation_id=invocation_id)


def journal_from_rows(rows, now=None, invocation_id=""):
  return journal_from_text("\n".join(json.dumps(row) for row in rows), now=now, invocation_id=invocation_id)


def test_transfer_parsing():
  assert module.parse_transfer("Uploading new file ./a/b.txt ... done") == ("Uploading", "b.txt", -1)
  assert module.parse_transfer("Downloading file: ./Media/holiday video.mp4 ... 45%") == \
    ("Downloading", "holiday video.mp4", 45)
  assert module.parse_transfer("Uploading modified file ./x.md") == ("Uploading", "x.md", -1)
  assert module.parse_transfer("Downloading changes from Microsoft OneDrive") is None
  assert module.parse_transfer("Uploading differences of .") is None
  assert module.parse_transfer("Fetching items from the OneDrive API for Drive ID: abc ..") is None


def test_reconciliation_stage_parsing():
  assert module.parse_sync_stage(
    "Performing a full scan of online data to ensure consistent local state"
  ) == "Preparing full reconciliation…"
  assert module.parse_sync_stage(
    "Fetching items from the OneDrive API for Drive ID: abc .."
  ) == "Fetching cloud items…"
  assert module.parse_sync_stage(
    "Processing 71903 applicable JSON items received from Microsoft OneDrive ............"
  ) == "Processing 71,903 cloud items…"
  assert module.parse_sync_stage(
    "Processing 42 applicable changes and items received from Microsoft OneDrive"
  ) == "Processing 42 cloud items…"
  assert module.parse_sync_stage(
    "Performing a database consistency and integrity check on locally stored data ......"
  ) == "Checking local sync database…"
  assert module.parse_sync_stage(
    "Scanning the local file system '/home/user/OneDrive' for new data to upload ......"
  ) == "Scanning local files for uploads…"
  assert module.parse_sync_stage(
    "Performing a last examination of the most recent online data within Microsoft OneDrive to complete the reconciliation process"
  ) == "Finalizing reconciliation…"
  assert module.parse_sync_stage(
    "Fetching items from the OneDrive API for Drive ID: abc ...Internet connectivity to Microsoft OneDrive service has been interrupted .. re-trying in the background"
  ) == "Connection interrupted · retrying…"
  assert module.parse_sync_stage(
    "Retrying the respective Microsoft Graph API call for Internal Thread ID: abc"
  ) == "Connection interrupted · retrying…"
  assert module.parse_sync_stage("unrelated message") == ""


def test_live_reconciliation_status():
  journal = journal_from_fixture("journal-v2.5.11-reconciliation.jsonl")
  assert journal["syncing"] is True
  assert journal["syncStage"] == "Processing 71,903 cloud items…"
  assert journal["transferFile"] == ""
  assert module.status_text(True, True, SERVICE, journal) == "Processing 71,903 cloud items…"


def test_completed_transfers_during_sync():
  lines = (root / "tests" / "fixtures" / "journal-v2.5.11-healthy.jsonl").read_text().splitlines()
  upload = journal_from_text("\n".join(lines[:-1]), now=BASE + 23)
  assert upload["syncing"] is True
  assert upload["transferFile"] == ""
  assert module.status_text(True, True, SERVICE, upload) == "Checking cloud changes…"

  rows = [json.loads(line) for line in lines]
  rows.append({**rows[-1], "MESSAGE": "Downloading file: ./Media/holiday video.mp4 ... 100% | DONE"})
  download = journal_from_rows(rows, now=BASE + 25)
  assert download["syncing"] is True
  assert download["transferFile"] == ""
  assert download["transferDirection"] == ""
  assert download["transferPercent"] == -1
  assert download["lastSyncTs"] == BASE + 10

  rows.append({**rows[-1], "MESSAGE": "Uploading modified file ./Notes/next.md ... 25%"})
  active = journal_from_rows(rows, now=BASE + 25)
  assert module.status_text(True, True, SERVICE, active) == "Uploading next.md · 25%"


def test_healthy_journal_with_benign_errors():
  journal = journal_from_fixture("journal-v2.5.11-healthy.jsonl")
  assert journal["syncing"] is True
  assert journal["lastSyncTs"] == BASE + 10
  assert journal["transferDirection"] == "Downloading"
  assert journal["transferFile"] == "holiday video.mp4"
  assert journal["transferPercent"] == 45
  assert journal["lastError"] == ""
  assert journal["reauthRequired"] is False
  kinds = [event["kind"] for event in journal["events"]]
  assert "error" not in kinds, "benign WebSocket/notSupported errors must not become activity rows"
  assert "sync" in kinds
  assert module.status_text(True, True, SERVICE, journal) == "Downloading holiday video.mp4 · 45%"


def test_reauth_journal_with_merged_error_details():
  journal = journal_from_fixture("journal-v2.5.11-reauth.jsonl")
  assert journal["syncing"] is True
  assert journal["reauthRequired"] is True
  assert "--reauth" in journal["lastError"]
  errors = [event for event in journal["events"] if event["kind"] == "error"]
  assert len(errors) == 2
  merged = min(errors, key=lambda event: event["ts"])
  assert "401 (Unauthorized)" in merged["text"], "detail lines must merge into the error event"
  assert module.status_text(True, True, SERVICE, journal) == "Reauthentication required"


def test_network_error_recovered_by_later_sync():
  journal = journal_from_fixture("journal-v2.5.11-network-recovery.jsonl")
  assert journal["syncing"] is True
  assert journal["syncStage"] == "Connection interrupted · retrying…"
  assert journal["lastError"] == ""
  errors = [event for event in journal["events"] if event["kind"] == "error"]
  assert len(errors) == 1
  assert errors[0]["recovered"] is True
  assert "Failed sending data to the peer" in errors[0]["text"]


def test_live_inotify_upload_shows_transfer():
  journal = journal_from_fixture("journal-v2.5.11-inotify-upload-live.jsonl", now=1787159315)
  assert journal["syncing"] is True
  assert journal["transferDirection"] == "Uploading"
  assert journal["transferFile"] == "all-hands recording.mp4"
  assert journal["transferPercent"] == 66
  assert journal["syncStage"] == "", "a finished pass's stage must not linger over a live upload"
  assert module.status_text(True, True, SERVICE, journal) == "Uploading all-hands recording.mp4 · 66%"


def test_live_inotify_upload_completion_settles():
  journal = journal_from_fixture("journal-v2.5.11-inotify-upload-done.jsonl", now=1787159330)
  assert journal["syncing"] is False
  assert journal["transferFile"] == ""
  assert journal["lastSyncTs"] == 1787159319, "a finished live upload must refresh the synced-ago meta"
  assert module.status_text(True, True, SERVICE, journal) == "Monitoring"


def test_stale_live_upload_is_not_syncing():
  journal = journal_from_fixture("journal-v2.5.11-inotify-upload-live.jsonl", now=1787159311 + 3600)
  assert journal["syncing"] is False, "an hour-old abandoned progress line must not pin the syncing state"


def test_integrity_failure_recovered_and_dbus_noise_hidden():
  journal = journal_from_fixture("journal-v2.5.11-integrity-recovery.jsonl", now=1787160180)
  assert journal["syncing"] is False
  assert journal["lastError"] == ""
  errors = [event for event in journal["events"] if event["kind"] == "error"]
  assert len(errors) == 1, "the newest kept error must be the integrity failure"
  assert errors[0]["recovered"] is True
  assert "integrity failure" in errors[0]["text"].lower()
  assert not any("d-bus" in event["text"].lower() for event in journal["events"]), \
    "the client's notification-daemon complaint is environment noise, not a sync error"
  assert module.status_text(True, True, SERVICE, journal) == "Monitoring"


def test_interruption_stage_outranks_frozen_transfer():
  journal = {
    "syncing": True,
    "syncStage": "Connection interrupted · retrying…",
    "transferFile": "board-review recording.mp4",
    "transferDirection": "Uploading",
    "transferPercent": 50,
    "reauthRequired": False,
    "lastError": "",
  }
  assert module.status_text(True, True, SERVICE, journal) == "Connection interrupted · retrying…", \
    "a live interruption must not hide behind a stale progress percentage"


def test_live_retry_and_same_second_integrity_order():
  lines = (root / "tests" / "fixtures" / "journal-v2.5.11-integrity-recovery.jsonl").read_text().splitlines()

  retrying = journal_from_text("\n".join(lines[:8]), now=1787160100)
  assert retrying["syncing"] is True
  assert retrying["syncStage"] == "Connection interrupted · retrying…"
  assert "CurlException" in retrying["lastError"]
  assert module.status_text(True, True, SERVICE, retrying) == "Connection interrupted · retrying…", \
    "active retry must not be masked by the preceding error"
  failed_service = {**SERVICE, "serviceFailed": True}
  assert module.status_text(True, True, failed_service, retrying) == "Attention needed"

  recovered = journal_from_text("\n".join(lines[:10]), now=1787160106)
  assert recovered["syncing"] is False
  assert recovered["lastError"] == "", "a completed live upload must clear the earlier retry error"
  recovered_errors = [event for event in recovered["events"] if event["kind"] == "error"]
  assert len(recovered_errors) == 1 and recovered_errors[0]["recovered"] is True
  assert module.status_text(True, True, SERVICE, recovered) == "Monitoring"

  integrity = journal_from_text("\n".join(lines[:11]), now=1787160106)
  assert integrity["syncing"] is False
  assert "integrity failure" in integrity["lastError"].lower(), \
    "same-second integrity failure after '... done' must stay unrecovered"
  integrity_errors = [event for event in integrity["events"] if event["kind"] == "error"]
  assert integrity_errors[0]["recovered"] is False
  assert integrity_errors[1]["recovered"] is True
  assert module.status_text(True, True, SERVICE, integrity) == "Attention needed"


def test_pass_syncing_scoped_to_invocation_id():
  rows = [
    {"MESSAGE": "Sync with Microsoft OneDrive is complete", "__REALTIME_TIMESTAMP": str(BASE * 1_000_000), "_SYSTEMD_INVOCATION_ID": "inv-1"},
    {"MESSAGE": "Starting a sync with Microsoft OneDrive", "__REALTIME_TIMESTAMP": str((BASE + 10) * 1_000_000), "_SYSTEMD_INVOCATION_ID": "inv-1"},
    {"MESSAGE": "Downloading file: ./big.bin ... 30%", "__REALTIME_TIMESTAMP": str((BASE + 15) * 1_000_000), "_SYSTEMD_INVOCATION_ID": "inv-1"},
  ]
  restarted = journal_from_rows(rows, now=BASE + 20, invocation_id="inv-2")
  assert restarted["syncing"] is False
  assert restarted["transferFile"] == ""
  assert restarted["lastSyncTs"] == BASE, "prior invocation completions must keep lastSyncTs"
  assert module.status_text(True, True, SERVICE, restarted) == "Monitoring"

  current = journal_from_rows(rows, now=BASE + 20, invocation_id="inv-1")
  assert current["syncing"] is True
  assert current["transferFile"] == "big.bin"

  # Fixtures without _SYSTEMD_INVOCATION_ID still parse when invocation_id is set.
  no_inv = journal_from_fixture("journal-v2.5.11-reconciliation.jsonl", invocation_id="inv-2")
  assert no_inv["syncing"] is True


def test_pass_syncing_ends_on_explicit_abort_or_sigterm():
  cases = [
    ("Sync aborted due to unrecoverable error", True),
    ("Application was interrupted (SIGTERM)", False),
    ("FATAL: Database corruption detected", True),
  ]
  for message, is_error in cases:
    rows = [
      {"MESSAGE": "Starting a sync with Microsoft OneDrive", "__REALTIME_TIMESTAMP": str((BASE + 10) * 1_000_000)},
      {"MESSAGE": "Downloading file ./notes.txt ... 40%", "__REALTIME_TIMESTAMP": str((BASE + 10) * 1_000_000)},
      {"MESSAGE": message, "__REALTIME_TIMESTAMP": str((BASE + 10) * 1_000_000)},
    ]
    journal = journal_from_rows(rows, now=BASE + 20)
    assert journal["syncing"] is False, f"{message!r} must end pass_syncing"
    assert journal["transferFile"] == ""
    assert bool(journal["lastError"]) is is_error
    expected_status = "Attention needed" if is_error else "Monitoring"
    assert module.status_text(True, True, SERVICE, journal) == expected_status

  restarted_pass = journal_from_rows([
    {"MESSAGE": "Starting a sync with Microsoft OneDrive", "__REALTIME_TIMESTAMP": str((BASE + 10) * 1_000_000)},
    {"MESSAGE": "Application was interrupted (SIGTERM)", "__REALTIME_TIMESTAMP": str((BASE + 12) * 1_000_000)},
    {"MESSAGE": "Starting a sync with Microsoft OneDrive", "__REALTIME_TIMESTAMP": str((BASE + 15) * 1_000_000)},
  ], now=BASE + 20)
  assert restarted_pass["syncing"] is True


def main():
  tests = [
    test_transfer_parsing,
    test_reconciliation_stage_parsing,
    test_live_reconciliation_status,
    test_completed_transfers_during_sync,
    test_healthy_journal_with_benign_errors,
    test_reauth_journal_with_merged_error_details,
    test_network_error_recovered_by_later_sync,
    test_live_inotify_upload_shows_transfer,
    test_live_inotify_upload_completion_settles,
    test_stale_live_upload_is_not_syncing,
    test_integrity_failure_recovered_and_dbus_noise_hidden,
    test_interruption_stage_outranks_frozen_transfer,
    test_live_retry_and_same_second_integrity_order,
    test_pass_syncing_scoped_to_invocation_id,
    test_pass_syncing_ends_on_explicit_abort_or_sigterm,
  ]
  for test in tests:
    test()
    print(f"ok - {test.__name__}")
  print("Journal tests passed (transfer and reconciliation parsing, benign-error demotion, detail merging)")


if __name__ == "__main__":
  sys.exit(main())
