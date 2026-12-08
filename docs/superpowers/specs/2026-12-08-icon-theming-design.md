# Omarchy 4.6 Icon Theming Adaptation

**Branch:** `icon-theming`
**Size:** Small change (1 new QML helper + updates to `Workspaces.qml`)

## Intent & Why

Omarchy 4.6 introduced live icon theming (`papercraft`, `arcade`, `original`, and user icon sets under `~/.config/omarchy/icons/`), rendered into `~/.local/state/omarchy/current/icons/` and linked into `~/.local/share/icons/hicolor/scalable/apps/`, with `~/.local/state/omarchy/current/icons.revision` (`<draw_rev>\t<links_rev>`) signaling redraws and link changes.

Today `Workspaces.qml` resolves icons through `Quickshell.iconPath(...)` (which caches icon lookups for the shell's lifetime) and hardcodes `/usr/share/omarchy/shell/plugins/agents/assets/{claude,codex}.svg` for `org.omarchy.agent`. As a result, workspace icons stay stuck on startup icons across theme switches, icon-set switches, and app installs instead of matching Omarchy's dock and launcher.

## Goals

- Mirror Omarchy's dock and launcher icon resolution automatically — no extra user toggles.
- Reflect theme switches (`draw_rev`) live with zero subprocesses by cache-busting user-icon `file://` URLs with `?theme=<rev>`.
- Reflect icon-set switches (`links_rev`, including `papercraft` ↔ `arcade` ↔ `original`) and newly installed/removed apps (`DesktopEntries.applications.onValuesChanged`) live without restarting `omarchy-shell`.
- Resolve `org.omarchy.agent` (and dedicated 4.6 `org.omarchy.<agent>` launchers) through the same themed icon resolver (`omarchy-agent-<binary>` → `omarchy-agent`), covering all 21 Omarchy agent harnesses in both themed sets and `original`.
- Render crisp icons at HiDPI (`sourceSize`, `mipmap: true`) without flickering or collapsing bar width while a theme redraw reloads.

## Non-Goals

- Plugin-specific icon settings (opt-out toggle, `-logo` titlebar-variant override, custom icon pack picker).
- Changing the active workspace badge styling.
- Unrelated Omarchy 4.6 `omarchy.workspaces` changes (such as the `monitors/workspaces` state path or workspace layout mode glyphs) — keep this branch focused on icon theming.

## Anti-Goals

- Breaking icons when switching from `papercraft`/`arcade` to `original` in a running shell (stale Qt symlink cache).
- Spawning subprocesses on every theme color switch (`draw_rev`-only change) or polling on timers.
- Introducing unsafe/unvalidated icon names or symlinks inside the plugin folder (`omarchy plugin validate` must pass).

## Constraints

- Third-party `bar-widget` plugins do not receive `shell.appLibrary` in Omarchy 4.6 (`shell.qml` only injects it for `"menu"` plugins), so the plugin must index icons itself (and may optionally delegate to `bar.shell.appLibrary` if Omarchy exposes it in the future).
- Keep the plugin a pure `bar-widget` (no manifest `kind` change) so `omarchy plugin validate` and `omarchy agent look plugin` continue to work unchanged.
- Keep untrusted window `appId` validation (`isThemeIconName`) before passing raw app IDs to any icon lookup.
- Avoid login shells (`bash -lc`) for icon scans; match `AppLibrary.qml`'s non-login `bash -c` scan so tools like `mise` don't trigger watcher loops.

## Approaches Considered

### 1. Full `AppLibrary`-style XDG icon index *(Picked)*
Port `AppLibrary.qml`'s XDG icon scan (`~/.icons`, `~/.local/share/icons`, `$XDG_DATA_DIRS/icons`, `/usr/share/pixmaps`; `apps/`, `devices/`, `application-x-executable.png`; user dir > system dir, SVG > largest PNG, Adwaita/hicolor preference) plus its `icons.revision` watcher and debounced `DesktopEntries` rescan.

- **Pros:** True 1:1 parity with dock/launcher across every icon set (including `original`), immune to Qt's stale startup symlink cache on `papercraft → original`, picks up newly installed apps live, avoids `zoom`-style action-icon collisions.
- **Trade-offs:** ~100–150 lines of index/watcher code and a startup `find`/`awk` scan.

### 2. Lightweight user-icons-only watcher + `Quickshell.iconPath` fallback
Watch `icons.revision` and scan only `~/.local/share/icons/`, falling back to `Quickshell.iconPath` for everything else.

- **Pros:** Smaller diff and lighter startup scan (~180 files).
- **Trade-offs:** Vulnerable to broken icons when switching `papercraft → original` in a running shell (Qt's cached `Quickshell.iconPath` can keep returning a deleted symlink), misses newly installed system apps until restart, and can disagree with the dock on non-themed icons.

**Why Approach 1:** It directly matches the goal of mirroring the dock/launcher automatically without the `papercraft → original` cache hazard.

## Decided Design

1. **Icon resolver helper** (separate QML file beside `Workspaces.qml`):
   - Mirrors `AppLibrary.qml`'s XDG `find` + `awk` scan, `icons.revision` `FileView` (`draw_rev` bumps `themeRevision`; `links_rev` change triggers rescan), and 750ms debounced rescan on `DesktopEntries.applications.onValuesChanged`.
   - `iconSource(candidates)` checks `file://` / `image://` / absolute paths, then `iconIndex[name]` (appending `?theme=<revision>` when under `userIconsPath`), then `Quickshell.iconPath(name, true)`, falling back to `application-x-executable`.
   - If `bar.shell.appLibrary` is ever exposed in a future Omarchy release, prefer it transparently.
2. **Desktop entry & agent resolution in `Workspaces.qml`:**
   - Try matching the raw `windowClass` first (so 4.6 dedicated agent launchers like `org.omarchy.claude` match `omarchy-agent-claude.desktop` before falling back to stripping `org.omarchy.`).
   - For `org.omarchy.agent`, expand `knownAgentBinaries` to Omarchy 4.6's harness list and resolve `["omarchy-agent-" + detectedAgentBinary, "omarchy-agent"]` (or `["omarchy-agent"]` when undetected) through the icon resolver, removing the hardcoded `/usr/share/omarchy/shell/plugins/agents/assets/` path.
   - Preserve `isThemeIconName` sanitization for raw/unmatched window classes.
3. **Flicker-free HiDPI icon rendering:**
   - Render each window icon with `sourceSize` scaled by `Screen.devicePixelRatio` (or `2x` logical size, matching `DockWindow.qml`/`Menu.qml`), `mipmap: true`, and a two-layer previous/current `Image` swap so theme redraws crossfade smoothly without collapsing icon visibility or bar width.

## Left to the Builder

- Exact file name and structure of the icon helper (e.g., `IconResolver.qml` + whether to share one index across monitors via a local QML helper/singleton or keep it per-widget if singletons complicate `omarchy agent look plugin` reloading).
- Exact crossfade animation details (using `Style.duration(...)` and `Easing.OutCubic` per Omarchy motion rules) and whether `README.md` / `manifest.json` version notes should be updated.
- Verification via `omarchy plugin validate` and `omarchy agent look plugin` across icon sets and theme switches.
