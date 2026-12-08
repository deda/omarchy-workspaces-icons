# Omarchy 4.6 Icon Theming Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Adapt `deda.workspaces-icons` to mirror Omarchy 4.6's live icon theming (dock/launcher parity) across theme switches, icon-set switches (`papercraft`, `arcade`, `original`, custom), app installs, and all Omarchy coding agents.

**Architecture:** Extract pure icon/desktop-entry matching, candidate building, revision parsing, and XDG icon scan command generation into `IconResolver.js` (unit-tested with Node). Wrap the `FileView` watcher (`icons.revision`), non-login `Process` XDG scan, and debounced `DesktopEntries` rescan in `IconIndex.qml` (mirroring Omarchy's `AppLibrary.qml` and delegating to `bar.shell.appLibrary` if ever exposed). Render each window icon via `WindowIcon.qml` (HiDPI `sourceSize`, `mipmap: true`, two-layer crossfade swap mirroring `DockWindow.qml`) and wire both into `Workspaces.qml`.

**Tech Stack:** QML (QtQuick / Quickshell / `qs.Commons` / `qs.Ui`), JavaScript (QML JS), Bash/awk (non-login XDG icon index scan), Node built-in `node:test` for unit tests, `omarchy plugin validate` and `omarchy agent look plugin` for shell verification.

**Spec:** `docs/superpowers/specs/2026-12-08-icon-theming-design.md`

## Global Constraints

- Keep the plugin a pure `bar-widget` (`manifest.json` kinds unchanged) with no symlinks inside the plugin folder; `omarchy plugin validate` must exit 0.
- Do not rely on `bar.shell.appLibrary` being non-null in Omarchy 4.6; delegate to it only when present.
- Validate any untrusted raw `appId` with `isThemeIconName` (`/^[A-Za-z0-9][A-Za-z0-9._+-]{0,127}$/`) before passing it to icon lookups.
- Run XDG icon scans in a non-login shell (`bash -c`, never `bash -lc`).
- Do not spawn subprocesses on `draw_rev`-only theme switches; only increment `themeRevision` to cache-bust `?theme=<rev>` URLs under `userIconsPath`.
- Use `Style.duration(ms)` and `Easing.OutCubic` (under 300ms) for any custom QML animation.
- Keep scope strictly on icon theming (do not change `monitors/workspaces` path, active badge styling, or add settings toggles).

## Review Focus

1. **Switching `papercraft` → `original` in a running shell:** deleting user symlinks under `~/.local/share/icons/hicolor/scalable/apps/` must immediately resolve the system hicolor icon on rescan rather than keeping a dead symlink or broken Qt cache entry. (Pinned in Task 1.)
2. **Prototype-key or malicious `appId` values (`__proto__`, `toString`, `../../etc/passwd`, `foo?path=/etc/passwd`):** must never match `Object.prototype` entries in `iconIndex` or escape into file/query paths. (Pinned in Task 1.)
3. **Dedicated 4.6 agent launchers vs desktop apps (`org.omarchy.claude` alongside `claude-desktop`):** matching raw `windowClass` before stripping `org.omarchy.` must pick `omarchy-agent-claude.desktop` rather than `claude-desktop.desktop`. (Pinned in Task 1.)
4. **Action-icon collision (`zoom` in `actions/` vs `apps/`):** the XDG `find` + `awk` pipeline must ignore `actions/` and only index `apps/`, `devices/`, `/usr/share/pixmaps`, and `mimetypes/application-x-executable.png`. (Pinned in Task 1.)
5. **Initial load of `icons.revision` and missing `icons.revision` file:** startup must not double-scan or bump `themeRevision` unnecessarily, and a missing `icons.revision` must still allow subsequent theme switches to reload cleanly. (Pinned in Task 2.)

---

### Task 1: Pure Icon Resolution & XDG Scan Logic (`IconResolver.js`)

**Files:**
- Create: `IconResolver.js`
- Test: `tests/icon-resolver.test.mjs`

**Interfaces:**
- Consumes: none (pure JS module imported by QML as `import "IconResolver.js" as IconResolver`).
- Produces:
  - `KNOWN_AGENT_BINARIES` (`string[]`): all Omarchy 4.6 agent CLI binaries (`agy`, `amp`, `claude`, `codex`, `commandcode`, `copilot`, `crush`, `cursor-agent`, `devin`, `dsh`, `freebuff`, `grok`, `kilo`, `kimi`, `kiro-cli`, `mcode`, `muse`, `omp`, `opencode`, `ori`, `pi`, `qwen`).
  - `isThemeIconName(value) -> boolean`
  - `classSegments(value) -> string[]`
  - `segmentsContain(haystack, needle) -> boolean`
  - `webappHostname(entry) -> string`
  - `tuiBinaryName(appId) -> string`
  - `agentDetectScript(pid) -> string`
  - `findDesktopEntry(appId, entries, fallbackLookup) -> object|null`
  - `agentIconCandidates(detectedBinary) -> string[]`
  - `iconCandidatesForWindow(windowClass, detectedAgentBinary, desktopEntry) -> string[]`
  - `parseIconsRevision(rawText) -> { drawRev: string, linksRev: string }`
  - `indexIconLine(index, line) -> void`
  - `resolveIconSource(candidates, iconIndex, userIconsPath, themeRevision, fileUrlFn, fallbackIconPathFn) -> string`
  - `iconIndexScanCommand() -> string`

- [ ] **Step 1: Write the failing unit tests in `tests/icon-resolver.test.mjs`**

Load `IconResolver.js` in a `vm` context (no module boilerplate that breaks QML `import`) and write `node:test` cases covering:
- `isThemeIconName` accepts valid names (`firefox`, `com.mitchellh.ghostty`, `omarchy-agent-claude`, `org.gnome.Nautilus+1`) and rejects empty strings, `/etc/passwd`, `../foo`, `foo?path=/bar`, `foo/bar`, and >128-char names.
- `findDesktopEntry` matches raw `org.omarchy.claude` to `omarchy-agent-claude.desktop` even when `claude-desktop.desktop` (`StartupWMClass=Claude`) appears earlier in `entries`; matches `md.obsidian.Obsidian` to `md.Obsidian`; matches Omarchy webapp hostnames (`chrome-discord.com__...`); unwraps `org.omarchy.yazi` to `yazi` only when raw `org.omarchy.yazi` has no desktop entry.
- `iconCandidatesForWindow` returns `["omarchy-agent-codex", "omarchy-agent"]` for `org.omarchy.agent` + `"codex"`, `["omarchy-agent"]` when undetected, `[entry.icon]` when a desktop entry has `icon`, `[binary, "omarchy"]` for unmatched `org.omarchy.<binary>`, `[windowClass]` for safe raw `windowClass`, `["application-x-executable"]` for unsafe non-empty `windowClass`, and `[]` for empty `windowClass`.
- `parseIconsRevision` parses `"12345\t67890\n"` → `{ drawRev: "12345", linksRev: "67890" }`, single-field `"12345"` → `{ drawRev: "12345", linksRev: "" }`, empty → `{ drawRev: "", linksRev: "" }`.
- `resolveIconSource` appends `?theme=<rev>` for paths under `userIconsPath` (both indexed and absolute paths), does not append `?theme=` for system paths or `file://`/`image://`, ignores `Object.prototype` keys (`toString`, `constructor`, `__proto__`), tries candidates in order, falls back to `fallbackIconPathFn`, and falls back to `application-x-executable`.
- `iconIndexScanCommand()` executed via `bash -c` against a temporary fake `HOME` / `XDG_DATA_HOME` / `XDG_DATA_DIRS` verifies:
  1. User themed SVG overrides system PNG/SVG.
  2. Deleting the user symlink (`papercraft → original`) and re-running immediately returns the system hicolor icon.
  3. Action icons under `actions/zoom.svg` are ignored while `apps/zoom.png` and `devices/printer.svg` and `mimetypes/application-x-executable.png` are indexed.
  4. SVG beats PNG and larger PNG beats smaller PNG in the same directory/tier.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/icon-resolver.test.mjs`
Expected: FAIL (`ENOENT` on `IconResolver.js`)

- [ ] **Step 3: Implement `IconResolver.js`**

Implement all exported functions listed in `Interfaces`, matching `AppLibrary.qml`'s `iconIndexScanCommand()` and `iconSource()` semantics verbatim while preserving `Workspaces.qml`'s `isThemeIconName`, `segmentsContain`, `webappHostname`, and `agentDetectScript` behavior.

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test tests/icon-resolver.test.mjs`
Expected: PASS (0 failures)

- [ ] **Step 5: Commit**

```bash
git add IconResolver.js tests/icon-resolver.test.mjs
git commit -m "Add IconResolver.js with Omarchy 4.6 XDG icon resolution and tests"
```

---

### Task 2: `IconIndex.qml` and `WindowIcon.qml` Components

**Files:**
- Create: `IconIndex.qml`
- Create: `WindowIcon.qml`

**Interfaces:**
- Consumes: `IconResolver.js`, `qs.Commons` (`Util`, `Style`), `Quickshell` (`Quickshell.env`, `Quickshell.iconPath`, `DesktopEntries`), `Quickshell.Io` (`FileView`, `Process`, `SplitParser`).
- Produces:
  - `IconIndex`:
    - `property var appLibrary: null` (optional future shell `appLibrary` fast path)
    - `function iconSource(candidates) -> string` (reactive on `iconIndex`, `themeRevision`, and `appLibrary`)
    - `function refreshIcons() -> void`
  - `WindowIcon`:
    - `property url source`
    - `property real iconSize: 16`
    - `readonly property bool ready` (`current.status === Image.Ready || previous.status === Image.Ready`)

- [ ] **Step 1: Create `IconIndex.qml`**

Implement `IconIndex` mirroring `/usr/share/omarchy/shell/services/AppLibrary.qml`:
- Watch `home + "/.local/state/omarchy/current/icons.revision"` via `FileView` (`watchChanges: true`, `preload: true`, `printErrors: false`).
- On first `onLoaded` (`!iconsRevisionInitialized`), record `lastLinksRevision` and set `iconsRevisionInitialized = true` without incrementing `themeRevision` or double-scanning; on `onLoadFailed`, set `iconsRevisionInitialized = true`.
- On subsequent `onLoaded`, increment `themeRevision++`, and call `refreshIcons()` only when `linksRev === ""`, `linksRev !== lastLinksRevision`, or `Object.keys(iconIndex).length === 0`.
- Run `Process` with `["bash", "-c", IconResolver.iconIndexScanCommand()]` on `Component.onCompleted` (unless `appLibrary` is provided), coalescing concurrent requests via `iconRescanQueued`, and swapping `iconIndex = pendingIconIndex` on exit.
- Debounce `DesktopEntries.applications.onValuesChanged` with a 750ms `Timer` calling `refreshIcons()`.
- `iconSource(candidates)` delegates to `appLibrary.iconSource(candidates)` when `appLibrary` is non-null; otherwise calls `IconResolver.resolveIconSource(candidates, root.iconIndex, root.userIconsPath, root.themeRevision, Util.fileUrl, function(name) { return Quickshell.iconPath(name, true) })`.

- [ ] **Step 2: Create `WindowIcon.qml`**

Implement `WindowIcon` mirroring `DockWindow.qml`'s `AppIcon`:
- Two `Image` layers (`previous` and `current`) with `anchors.fill: parent`, `fillMode: Image.PreserveAspectFit`, `asynchronous: true`, `smooth: true`, `mipmap: true`.
- `sourceSize` computed as `Qt.size(Math.max(1, Math.ceil(root.iconSize * Math.max(2, Screen.devicePixelRatio || 1))), Math.max(1, Math.ceil(root.iconSize * Math.max(2, Screen.devicePixelRatio || 1))))`.
- `onSourceChanged`: stop `fadeIn`; if `current.status === Image.Ready`, copy `current.source` to `previous.source`; set `current.opacity = previous.source.toString() !== "" ? 0 : 1`; assign `current.source = root.source`; call `reveal()`.
- `reveal()`: when `current.status !== Image.Loading && previous.source.toString() !== ""`, restart `fadeIn` (`NumberAnimation` on `current.opacity` to `1`, `duration: Style.duration(180)`, `easing.type: Easing.OutCubic`, `onFinished: previous.source = ""`).
- Expose `readonly property bool ready: current.status === Image.Ready || previous.status === Image.Ready`.

- [ ] **Step 3: Syntax-check both QML files and validate plugin**

Run: `omarchy plugin validate /home/megavolt/.config/omarchy/plugins/deda.workspaces-icons`
Expected: exit 0

- [ ] **Step 4: Commit**

```bash
git add IconIndex.qml WindowIcon.qml
git commit -m "Add IconIndex and flicker-free WindowIcon QML components"
```

---

### Task 3: Integrate Live Icon Theming into `Workspaces.qml` and Verify Visually

**Files:**
- Modify: `Workspaces.qml`

**Interfaces:**
- Consumes: `IconResolver.js`, `IconIndex.qml`, `WindowIcon.qml`.
- Produces: updated `Workspaces.qml` bar widget with live Omarchy 4.6 icon theming.

- [ ] **Step 1: Wire `IconResolver`, `IconIndex`, and `WindowIcon` into `Workspaces.qml`**

- Add `import "IconResolver.js" as IconResolver`.
- Instantiate `IconIndex { id: iconIndex; appLibrary: root.bar && root.bar.shell && root.bar.shell.appLibrary ? root.bar.shell.appLibrary : null }`.
- Remove the superseded inline helper functions/properties (`classSegments`, `segmentsContain`, `webappHostname`, `agentIconsPath`, `knownAgentBinaries`, `agentIconNameFor`, `tuiBinaryName`, `isThemeIconName`, `agentDetectScript`, `findDesktopEntry`).
- Replace the `Image` delegate inside the `icons` `Repeater` with `WindowIcon`:
  - `desktopEntry: IconResolver.findDesktopEntry(windowClass, DesktopEntries.applications.values || [], function(id) { return DesktopEntries.byId(id) || DesktopEntries.heuristicLookup(id) })`
  - `iconCandidates: IconResolver.iconCandidatesForWindow(windowClass, detectedAgentBinary, desktopEntry)`
  - `source: iconCandidates.length > 0 ? iconIndex.iconSource(iconCandidates) : ""`
  - `width: cell.iconSize; height: cell.iconSize; iconSize: cell.iconSize; visible: ready`
  - Keep `tooltipHovered: hoverArea.containsMouse`, `Process` using `IconResolver.agentDetectScript(icon.windowPid)`, and `MouseArea` hover/click handlers unchanged.

- [ ] **Step 2: Run unit tests and plugin validator**

Run:
```bash
node --test tests/icon-resolver.test.mjs
omarchy plugin validate /home/megavolt/.config/omarchy/plugins/deda.workspaces-icons
```
Expected: all unit tests pass (0 failures) and `omarchy plugin validate` exits 0.

- [ ] **Step 3: Visually inspect and check QML logs with `omarchy agent look plugin`**

Run: `omarchy agent look plugin /home/megavolt/.config/omarchy/plugins/deda.workspaces-icons`
Expected: zero QML errors logged; inspect the rendered screenshot image to confirm workspace numbers and window icons render crisply.

- [ ] **Step 4: Commit**

```bash
git add Workspaces.qml
git commit -m "Adapt Workspaces.qml to Omarchy 4.6 live icon theming"
```
