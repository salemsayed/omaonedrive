# Changelog

## 1.9.4 - 2026-12-22

- Keep the newest files in the recent list, in the right order, when several
  change within the same second.
  Thanks to @GeoJang5 for reporting [#29](https://github.com/salemsayed/omaonedrive/issues/29).

## 1.9.3 - 2026-12-21

- Stop showing completed uploads and downloads while the sync pass continues.
  Thanks to @GeoJang5 for reporting [#28](https://github.com/salemsayed/omaonedrive/issues/28).

## 1.9.2 - 2026-12-16

- Use Omarchy’s palette explicitly so colors resolve correctly on Qt 6.12.

## 1.9.1 - 2026-12-06

- Discard deferred discovery and cloud reconciliation callbacks when a shell reload has already removed the service.

## 1.9.0 - 2026-11-29

- Stop the bar redrawing every monitor at full refresh rate while an account
  syncs. The syncing badge faded with a continuous animation, which kept the
  GPU busy for the whole sync; it now blinks with a slow timer, stops when the
  badge is hidden or reduced motion is on, and returns to full brightness when
  syncing ends. The panel's spinners run only while the panel is open.
- Clear a stuck "syncing" state after the service restarts or a sync is
  aborted, recover errors that a later upload retry fixed, and keep
  "Connection interrupted · retrying…" visible while the client retries.
- Honour the "Recent files" setting. The panel listed at most five entries,
  and finished-sync events could take some of those places.
- Treat empty or invalid status output as a failed check instead of "not
  installed", show the real error when a cloud check or service command fails,
  and stop a failed timed pause from resuming an account that was already
  paused.
- Keep "5m ago" and other relative times current while the panel is open and
  when the bar tooltip is shown, wait for the first check before saying the
  OneDrive client is missing, and show "Paused" next to a switched-off toggle.

## 1.8.0 - 2026-11-26

- Run polling, notifications and the IPC target once on a machine with several
  monitors. The bar draws the widget once per monitor, and each copy did this
  work itself, so every notification arrived once per monitor. A plugin service
  now does it, and every monitor's widget shows its state, under the built-in
  bar and under replacement bars.
- Open the panel on the focused monitor for the `open`, `show`, `toggle` and
  `openAccount` IPC calls and for notification clicks, as Omarchy's own panel
  hotkeys do. The selected account is shared across monitors.

## 1.7.1 - 2026-10-14

- Keep the service's error text out of the "sync failed" desktop
  notification. The error can name a private sync folder, and notification
  text passes through process arguments that other local users can read,
  including in Omarchy's own notification service. The notification now says
  to open the panel, which still shows the full error.

## 1.7.0 - 2026-10-13

- Discover accounts set up the way the OneDrive client's multi-account guide
  describes. Copied user units named `onedrive-<name>.service` and system units
  (`onedrive@<user>.service`, `onedrive-<name>@<user>.service`) were ignored
  before, so a machine configured from that guide showed none of its accounts.
- Only units that run the `onedrive` client count as accounts, and only system
  units that run as the current user.
- Read system units from the system manager and journal. Pause and resume them
  through `systemctl` without `--user`, which asks polkit for permission. Timed
  pauses fall back to an untimed pause and explain why.
- Give each copied unit its own resume timer, `omaonedrive-resume-<name>`, so it
  cannot collide with an `onedrive@<name>` account.
- Keep account names unique. When two units would share a name, the existing
  `onedrive@<name>` account keeps it and the other is named after its unit. If
  a unit exists as both a user and a system unit, the one in use is shown.
- Add a Support section to the README.

## 1.6.2 - 2026-09-15

- Run combined storage and sync-status checks sequentially for each account.
  Concurrent OneDrive client commands could contend for the same database and
  report a failed cloud check even when the account was up to date.
- Complete real two-account transfer, pause isolation, automatic resume,
  shell-restart, and desktop verification. See the live verification report.

## 1.6.1 - 2026-09-15

- Return `busy` when an IPC pause, timed pause, resume, or toggle cannot start
  during an account refresh or another control. Previously these requests
  returned `ok` even when they did nothing, including immediately after
  `selectAccount`. Scripts can now retry and distinguish acceptance from rejection.
- Report unavailable services, invalid pause durations, and account requirements
  through the same IPC control replies.

## 1.6.0 - 2026-09-15

- Fix panel dismissal on Omarchy 4.0.3 by using the bar API setter and hiding
  before any bar API call, so an API error cannot trap keyboard focus.
- Preserve clickable notifications across notification daemons and reveal files
  through the desktop file manager when using multiple accounts.
- Discover every configured OneDrive account -- the plain service and any
  `onedrive@<instance>` template units -- and show them all: one badge
  aggregated worst-first across the fleet, per-account tabs in the panel, and
  every action (pause, timed pause, resume, reauthentication, resync repair,
  folder, storage) running against the selected account's own service, config
  directory, and resume timer. A machine with one account keeps the
  existing controls and layout.
- Poll accounts round-robin on one shared budget with a startup ramp, run at
  most one cloud check at a time across the fleet, and coalesce each polling
  burst into a single desktop notification that names its account and opens
  the one it is about.
- Add `accounts` and `selectAccount` IPC functions so scripts can target a
  specific account; notification clicks use the new `openAccount` and
  `repairAccount` functions with the account carried in the persisted exec
  hint.
- Survive a helper, `systemctl`, or `systemd-run` that fails to start, hangs,
  or exits without reporting: every spawned process settles exactly once, with
  watchdogs, so one wedged command can no longer freeze polling or disable
  Pause for the session.
- Stamp every helper reply with the config directory it actually read and
  refuse mismatches, so the startup poll can never attach one account's data
  to another account's name.

## 1.5.8 - 2026-09-09

- Reveal files through the desktop FileManager1 ShowItems interface instead of launching a hard-coded Nautilus process.

## 1.5.7 - 2026-09-06

- Make actionable notifications clickable under notification daemons other
  than Omarchy's own. The click command travelled only in Omarchy's
  `omarchy-exec-argv` hint, which no other daemon reads, so under a
  replacement service such as omapager clicking "OneDrive failed" did nothing
  at all. A clickable toast now also registers a real libnotify `default`
  action, served by the new `omaonedrive-click` helper, which stays on the bus
  for as long as the toast is on screen because an action exists only while
  its sender does. Omarchy's own service still reads the hint, which it checks
  first, so a toast never runs its command twice.

## 1.5.6 - 2026-08-31

- Make actionable notifications compatible with Omarchy 4.0.1 by placing
  `--exec` after the title and body and preserving the click command as
  separate argv elements.
- Render filenames, folders, and helper output as literal plain text so
  markup-shaped data cannot be interpreted by the shell, including the shared
  Omarchy 4.0.1 bar tooltip and panel hero.
- Make the partial-output timeout regression reliable on the single-vCPU
  Omarchy compatibility VM instead of depending on a 50 ms cold Python start.

## 1.5.5 - 2026-08-31

- Make repair and open-panel notification clicks survive shell and plugin
  reloads by using Omarchy's persisted, fixed-command `--exec` hint.
- Validate the plugin against current Omarchy Quattro and run its isolated test
  suite in CI.

## 1.5.4 - 2026-08-26

- Keep the panel's IPC target available while moving its bar slot.
