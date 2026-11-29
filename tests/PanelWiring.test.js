const assert = require("node:assert/strict")
const { readFileSync } = require("node:fs")
const path = require("node:path")
const test = require("node:test")

// BarWidget.qml and Panel.qml derive from the bar's own types, so neither can be
// instantiated headless and neither is reachable by the QML harness. A reviewer
// showed what regex assertions cost there: with `assert.match` alone, the broken
// "one missing account dims a healthy bar" expression could be restored, the IPC
// handlers given early returns, and Panel.open()'s selection call wrapped in
// `if (false)` -- all with the entire suite green, because a regex only proves
// the text appears SOMEWHERE.
//
// So these compare the whole decision, exactly. Every rule is tested for real in
// Model.js; what is pinned here is that these two files do nothing but delegate
// to it. That makes them brittle by design: if you change the wiring, change the
// expectation below, and the diff will say what the bar's behaviour now is.

function occurrences(text, needle) {
  let count = 0
  let at = text.indexOf(needle)
  while (at !== -1) {
    count += 1
    at = text.indexOf(needle, at + needle.length)
  }
  return count
}

const root = path.join(__dirname, "..")
const barWidget = readFileSync(path.join(root, "BarWidget.qml"), "utf8")
const panel = readFileSync(path.join(root, "Panel.qml"), "utf8")
const serviceSource = readFileSync(path.join(root, "Service.qml"), "utf8")

// Comments are stripped so wording changes do not break the test; everything
// else -- including an added `if (false)` or an early return -- does.
//
// Both markers must be UNIQUE. A reviewer defeated an earlier version of this
// by adding a string property containing the expected text: indexOf found the
// decoy, the comparison passed, and the live wiring below it was wrong.
function code(source, from, to) {
  assert.equal(occurrences(source, from), 1,
    "marker is not unique, so this test can be spoofed: " + from)
  const start = source.indexOf(from)
  const end = source.indexOf(to, start + from.length)
  assert.notEqual(end, -1, "could not find: " + to)
  assert.equal(occurrences(source.slice(start), to), 1,
    "end marker is not unique after the start: " + to)
  return source
    .slice(start, end)
    .split("\n")
    .map(line => line.replace(/(^|\s)\/\/.*$/, ""))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim()
}

test("the bar's state is Model's answer, unmodified", () => {
  // Nothing may be recomputed, overridden or short-circuited on the way to the
  // icon. Every one of these rules is table-tested in Aggregate.test.js.
  assert.equal(
    code(barWidget, "readonly property var barState:", "readonly property color iconColor:"),
    'readonly property var barState: Model.barState(aggregate) ' +
    'readonly property bool active: barState.active ' +
    'readonly property bool syncing: barState.syncing ' +
    'readonly property bool installed: barState.installed')
})

test("the badge follows the worst account's kind, pause included", () => {
  // Worst-first, pause included -- the user's decision: a paused account
  // anywhere is a state the bar must show, and every account has to be working
  // before it looks normal.
  assert.equal(
    code(barWidget, "readonly property string badgeKind:", "readonly property color badgeColor:"),
    'readonly property string badgeKind: Model.badgeKind(aggregate.kind) ' +
    'readonly property string badgeGlyph: Model.badgeGlyph(badgeKind)')
})

test("the aggregate comes from the service, with a checking placeholder", () => {
  assert.equal(
    code(barWidget, "readonly property var aggregate:", "readonly property int accountCount:"),
    'readonly property var aggregate: service ? service.aggregate ' +
    ': ({ kind: "checking", count: 0, anyActive: false, initialized: false })')
})

test("the IPC account handlers delegate and do nothing else", () => {
  assert.equal(
    code(serviceSource, "function accounts(): string", "function selectAccount(target: string)"),
    'function accounts(): string { ' +
    'return JSON.stringify(Model.accountRows(root.accounts, root.selectedService)) }')
  assert.equal(
    code(serviceSource, "function selectAccount(target: string)", "function openAccount(target: string)"),
    'function selectAccount(target: string): string { ' +
    'var found = Model.resolveAccountTarget(root.accounts, target) ' +
    'if (found === "") return "unknown account: " + target ' +
    // false: automation must not inherit the panel's stale-quota retry, which
    // contacts Microsoft.
    'root.selectAccount(found, false) return "ok" }')
  // The notification click handlers: the daemon delivers a click as a fresh
  // `omarchy-shell <target> openAccount|repairAccount <service>` invocation,
  // so these two ARE the click behaviour. Substance lives in the Service
  // functions the harness drives; here only the delegation is pinned.
  assert.equal(
    code(serviceSource, "function openAccount(target: string)", "function repairAccount"),
    'function openAccount(target: string): string ' +
    // The panel takes the account as it opens, so Panel.open()'s
    // selectBadgedAccount does not run for a popup's account.
    '{ root.openPanel(target) return "ok" }')
  assert.equal(
    code(serviceSource, "function repairAccount(target: string)", "\n  }\n\n  ListModel"),
    'function repairAccount(target: string): string ' +
    '{ root.repairFromNotification(target) return "ok" }')
})

test("opening the panel selects the badged account first, then refreshes", () => {
  // Order matters: the panel's bindings and its refresh both read the selection.
  assert.equal(
    code(panel, "function open() {", "Qt.callLater"),
    'function open() { root.controller.show() ' +
    'var accountTarget = oneDrive.openTarget ' +
    'var fromNotification = accountTarget !== "" ' +
    'if (fromNotification) oneDrive.openFromNotification(accountTarget) ' +
    'else oneDrive.selectBadgedAccount() oneDrive.refreshSelected() ' +
    'if (!fromNotification) oneDrive.retryStaleQuotaOnOpen()')
})

test("every IPC control routes to the coordinator, and none of them to another one", () => {
  // A reviewer changed IPC `resync()` to call pause() and the whole suite stayed
  // green: only five hand-picked regions were pinned, and this was not one. The
  // fix is to pin the WHOLE handler -- fourteen one-line delegations, each of
  // which is a command a script can run against the user's real account.
  const handler = code(serviceSource, "IpcHandler {", "\n  }\n\n  ListModel")
  assert.equal(handler,
    'IpcHandler { target: Commands.IPC_TARGET ' +
    'function open(): void { root.openPanel("") } ' +
    'function close(): void { root.shell.hide(Commands.IPC_TARGET) } ' +
    'function show(): void { root.openPanel("") } ' +
    'function hide(): void { root.shell.hide(Commands.IPC_TARGET) } ' +
    'function toggle(): void { root.shell.toggle(Commands.IPC_TARGET) } ' +
    'function refresh(): string { root.refresh(false) return "ok" } ' +
    'function check(): string { root.checkQuota() return "ok" } ' +
    'function fullStatus(): string { root.checkFullStatus() return "ok" } ' +
    'function pause(): string { return root.pause() } ' +
    'function pauseFor(minutes: int): string { return root.pauseFor(minutes) } ' +
    'function resume(): string { return root.resume() } ' +
    'function toggleSync(): string { return root.toggleRunning() } ' +
    'function folder(): string { root.openFolder() return "ok" } ' +
    'function web(): string { root.openWeb() return "ok" } ' +
    'function resync(): string { root.repairResync() return "ok" } ' +
    'function status(): string { return root.statusText } ' +
    'function accounts(): string { ' +
    'return JSON.stringify(Model.accountRows(root.accounts, root.selectedService)) } ' +
    'function selectAccount(target: string): string { ' +
    'var found = Model.resolveAccountTarget(root.accounts, target) ' +
    'if (found === "") return "unknown account: " + target ' +
    'root.selectAccount(found, false) return "ok" } ' +
    'function openAccount(target: string): string ' +
    '{ root.openPanel(target) return "ok" } ' +
    'function repairAccount(target: string): string ' +
    '{ root.repairFromNotification(target) return "ok" }')
})

test("a composed notification reaches Commands.notify with its own account", () => {
  // Upstream pinned its durable-click call site with a static test that runs in
  // CI (node-only, no Qt); the harness equivalent is skipped wherever qml6 is
  // absent, so without this pin a mutation that drops the behaviour or the
  // account from the exec hint -- or swaps summary and body, or hardcodes the
  // urgency -- keeps CI green. The harness still proves the behaviour end to
  // end; this makes the CI tier see it too.
  const service = readFileSync(path.join(root, "Service.qml"), "utf8")
  const at = service.indexOf("function flushTransitions()")
  assert.notEqual(at, -1)
  const body = service.slice(at, service.indexOf("\n  }", at))
    .split("\n").map(line => line.replace(/(^|\s)\/\/.*$/, "")).join(" ")
    .replace(/\s+/g, " ").trim()
  assert.ok(body.endsWith(
    "Quickshell.execDetached(Commands.notify( " +
    "composed.urgency, composed.summary, composed.body, " +
    "composed.action, composed.service, clickHelperPath))"), body)
})

test("the notification exec target and the IPC registration are the same name", () => {
  // Commands.js bakes the omarchy-shell target into every notification's exec
  // hint, Service.qml registers the IpcHandler and summons the panel under it,
  // and the shell finds that panel by BarWidget.qml's moduleName. If they ever
  // drift, every notification click silently reaches nothing.
  const commands = readFileSync(path.join(root, "Commands.js"), "utf8")
  const constant = commands.match(/var IPC_TARGET = "([^"]+)"/)
  assert.ok(constant, "Commands.js must declare IPC_TARGET")
  assert.match(barWidget,
    new RegExp('moduleName: "' + constant[1].replace(/\./g, "\\.") + '"'))
})

test("no surface renders helper or file data as rich text", () => {
  // From upstream 1.5.6, widened to our extra files: every Text in the
  // presentation layer declares PlainText, so markup-shaped filenames cannot
  // execute as markup anywhere -- not only at the boundaries inheritedPlainText
  // already guards.
  for (const name of ["Panel.qml", "StatusBadge.qml", "BarWidget.qml"]) {
    const source = readFileSync(path.join(root, name), "utf8")
    const textItems = source.match(/\bText\s*\{/g) || []
    const plainTexts = source.match(/\bText\s*\{\s*\n\s*textFormat:\s*Text\.PlainText\b/g) || []
    assert.equal(plainTexts.length, textItems.length,
      name + ": every Text must declare textFormat: Text.PlainText")
    const headers = source.match(/\bPanelSectionHeader\s*\{/g) || []
    const plainHeaders = source.match(/\bPanelSectionHeader\s*\{\s*\n\s*textFormat:\s*Text\.PlainText\b/g) || []
    assert.equal(plainHeaders.length, headers.length,
      name + ": every PanelSectionHeader must declare textFormat: Text.PlainText")
  }
  const panel = readFileSync(path.join(root, "Panel.qml"), "utf8")
  assert.ok((panel.match(/\bText\s*\{/g) || []).length >= 20,
    "the Panel sweep must actually be sweeping something")
  // QML launches the detached helper; only Commands.js constructs notify-send.
  for (const name of ["Service.qml", "BarWidget.qml"]) {
    const source = readFileSync(path.join(root, name), "utf8")
    assert.ok(!source.includes('"notify-send"'), name + " bypasses the click helper")
  }
  const service = readFileSync(path.join(root, "Service.qml"), "utf8")
  assert.match(service, /readonly property string clickHelperPath: Model\.filePath\(/)

})

test("a widget pushes only the settings its bar gave it, never the bar type's empty default", () => {
  assert.match(barWidget, /^  moduleName: "io\.github\.salemsayed\.omaonedrive"\n  settings: null\n/m)
  assert.equal(
    code(barWidget, "function pushSettings()", "function loadPanel()"),
    "function pushSettings() { if (root.service && root.settings) root.service.settings = root.settings }")
})

test("the widget asks the shell for its service, and ServiceLink.js only when the shell has none", () => {
  assert.equal(
    code(barWidget, "readonly property var service:", "function followServiceLink()"),
    "readonly property var service: (bar && bar.shell ? bar.shell.serviceFor(moduleName) : null) || linkedService")
})

test("release metadata stays synchronized", () => {
  // Verbatim from upstream 1.5.5: the manifest version must have a dated
  // changelog entry.
  const manifest = JSON.parse(readFileSync(path.join(root, "manifest.json"), "utf8"))
  const changelog = readFileSync(path.join(root, "CHANGELOG.md"), "utf8")
  assert.match(manifest.version, /^\d+\.\d+\.\d+$/)
  assert.match(changelog, new RegExp(
    "^## " + manifest.version.replaceAll(".", "\\.") + " - \\d{4}-\\d{2}-\\d{2}$", "m"))
})

test("every bar gesture points at the badged account before acting", () => {
  // Left-click was fixed; middle-click and right-click were not, so middle-click
  // opened the folder of whichever account happened to be selected -- at cold
  // boot, the first discovered one -- while the badge was about another, and
  // right-click spent the single 30-second cloud slot on the wrong account.
  assert.equal(
    code(barWidget, "onPressed: function(buttonCode) {", "\n    }\n  }\n}"),
    'onPressed: function(buttonCode) { ' +
    'if (root.service) root.service.selectBadgedAccount() ' +
    'if (buttonCode === Qt.RightButton && root.service) root.service.checkQuota() ' +
    'else if (buttonCode === Qt.MiddleButton && root.service) root.service.openFolder() ' +
    'else root.togglePanel()')
})


test("bar tooltip refreshes on hover and state change with zero idle timers", () => {
  assert.doesNotMatch(barWidget, /\bTimer\s*\{/)
  assert.equal(
    code(barWidget, "property real tooltipNowMs:", "readonly property bool opened:"),
    'property real tooltipNowMs: Date.now() ' +
    'readonly property string tooltipText: { void(aggregate) ' +
    'return service ? Model.aggregateTooltip(service.accounts, tooltipNowMs) ' +
    ': "Checking OneDrive…" }')
  assert.match(barWidget, /^\s*onAggregateChanged: tooltipNowMs = Date\.now\(\)$/m)
  assert.match(barWidget,
    /^\s*onTooltipHoveredChanged: if \(tooltipHovered\) root\.tooltipNowMs = Date\.now\(\)$/m)
})

test("panel relative times bind to nowMs with an opened-only 60s timer", () => {
  assert.equal(
    code(panel, "Timer {", "BarIconButton {"),
    'Timer { id: clockTimer interval: 60000 repeat: true running: root.opened ' +
    'onTriggered: root.nowMs = Date.now() }')
  assert.equal(
    code(panel, "onOpenedChanged: {", "onPanelStyleChanged:"),
    'onOpenedChanged: { cursorActive = false cursorItem = null ' +
    'if (opened) { nowMs = Date.now() if (panelScroll) panelScroll.contentY = 0 } }')
  assert.equal(occurrences(panel, "Date.now()"), 3)
  const calls = panel.match(/Model\.(?:relativeTime|checkedText|syncMeta|activityMeta)\([^)]*\)/g) || []
  assert.equal(calls.length, 9)
  for (const call of calls) {
    assert.ok(call.includes(", root.nowMs)"), "missing root.nowMs in: " + call)
  }
  assert.match(panel, /oneDrive\.resumeAt > root\.nowMs \/ 1000/)
})

test("missing-client row waits for initialized and header checks paused before syncing", () => {
  assert.equal(
    code(panel, 'ActionRow {\n            visible: oneDrive.initialized', 'ActionRow {\n            id: loginAction'),
    'ActionRow { visible: oneDrive.initialized && !oneDrive.installed width: parent.width ' +
    'title: "OneDrive CLI is not installed" subtitle: "Install the abraunegg OneDrive client first" ' +
    'icon: "󰅟" actionIcon: "" actionEnabled: false }')
  assert.equal(
    code(panel, 'text: oneDrive.activeState === "activating"', 'ToggleSwitch {'),
    'text: oneDrive.activeState === "activating" ? "Starting" ' +
    ': (!oneDrive.active ? "Paused" : (oneDrive.syncing ? "Syncing" : "Monitoring")) ' +
    'color: root.dim font.family: hero.fontFamily font.pixelSize: Style.font.caption }')
})

test("bar widget has no VSync animations and StatusBadge pulses via gated Timer", () => {
  const statusBadge = readFileSync(path.join(root, "StatusBadge.qml"), "utf8")
  assert.doesNotMatch(barWidget, /\b\w*Animation\b/)
  assert.equal(
    code(barWidget, "Rectangle {", "StatusBadge {"),
    'Rectangle { width: Style.space(4) height: width radius: width / 2 ' +
    'anchors.right: parent.right anchors.bottom: parent.bottom ' +
    'anchors.bottomMargin: Style.space(3) color: root.iconColor ' +
    'visible: root.active && root.badgeKind === "" }')
  assert.doesNotMatch(statusBadge, /\b\w*Animation\b/)
  assert.equal(
    code(statusBadge, "readonly property bool pulseActive:", "Rectangle {"),
    'readonly property bool pulseActive: root.pulsing && root.visible && !Style.reduceMotion ' +
    'property bool _pulseDim: false width: badgeSize height: badgeSize ' +
    'opacity: pulseActive && _pulseDim ? 0.4 : 1.0 ' +
    'onPulseActiveChanged: if (!pulseActive) _pulseDim = false')
  assert.equal(
    code(statusBadge, "Timer {", "\n}"),
    'Timer { interval: root.pulseInterval repeat: true running: root.pulseActive ' +
    'onTriggered: root._pulseDim = !root._pulseDim }')
})

test("panel spinners share GlyphSpinner gated on opened, visibility and reduceMotion", () => {
  assert.equal(occurrences(panel, "RotationAnimation"), 1)
  assert.equal(occurrences(panel, "GlyphSpinner {"), 3)
  assert.equal(
    code(panel, "component GlyphSpinner: RotationAnimation {", "component ActionRow:"),
    'component GlyphSpinner: RotationAnimation { ' +
    'property Item glyph: null property bool active: false ' +
    'target: glyph property: "rotation" ' +
    'running: active && root.opened && glyph !== null && glyph.visible && !Style.reduceMotion ' +
    'from: 0 to: 360 duration: 900 loops: Animation.Infinite ' +
    'onRunningChanged: if (!running && glyph) glyph.rotation = 0 }')
})
