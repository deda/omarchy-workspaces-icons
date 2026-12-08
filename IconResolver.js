// Pure icon and desktop-entry resolution helpers for deda.workspaces-icons.
// Mirrors Omarchy 4.6's AppLibrary.qml XDG icon indexing and DockModel.js
// candidate rules so bar icons stay in sync with the dock and launcher.

var KNOWN_AGENT_BINARIES = [
  "agy",
  "amp",
  "claude",
  "codex",
  "commandcode",
  "copilot",
  "crush",
  "cursor-agent",
  "devin",
  "dsh",
  "freebuff",
  "grok",
  "kilo",
  "kimi",
  "kiro-cli",
  "mcode",
  "muse",
  "omp",
  "opencode",
  "ori",
  "pi",
  "qwen"
]

// A window picks its own app id, and the icon lookup doesn't treat it as a
// plain name: QIcon::fromTheme reads an absolute name as a file path, the
// theme loader joins it onto icon directories (so "../" escapes them), and
// Quickshell's icon provider parses "?path=" / "?fallback=" out of it. Only
// let a raw app id through as an icon name when it looks like one.
function isThemeIconName(value) {
  return /^[A-Za-z0-9][A-Za-z0-9._+-]{0,127}$/.test(String(value || ""))
}

// Dot-separated class segments, lowercased (e.g. "md.Obsidian" -> ["md", "obsidian"]).
function classSegments(value) {
  return String(value || "").toLowerCase().split(".").filter(function(s) { return s.length > 0 })
}

// True if `needle` appears as a contiguous, whole-segment run inside `haystack`.
// Segment-based so "obs" doesn't match inside "md.obsidian.obsidian" the way a
// raw substring check would (that's how OBS Studio's StartupWMClass, "obs",
// used to get matched instead of Obsidian's).
function segmentsContain(haystack, needle) {
  if (needle.length === 0 || needle.length > haystack.length) return false
  for (var start = 0; start <= haystack.length - needle.length; start++) {
    var match = true
    for (var j = 0; j < needle.length; j++) {
      if (haystack[start + j] !== needle[j]) { match = false; break }
    }
    if (match) return true
  }
  return false
}

// Omarchy webapps launch via `omarchy-launch-webapp <url>` (Chrome --app
// mode), which has no StartupWMClass at all - Chrome instead generates a
// class embedding the site's hostname (e.g. "chrome-discord.com__..." for
// https://discord.com/...). Extract that hostname from the entry's Exec so
// it can be matched against the live window class.
function webappHostname(entry) {
  var exec = String((entry && entry.execString) || "")
  var execMatch = exec.match(/omarchy-launch-(?:or-focus-)?webapp\s+"?(https?:\/\/[^\s"]+)/)
  if (!execMatch) return ""
  var hostMatch = execMatch[1].match(/^https?:\/\/([^\/]+)/)
  if (!hostMatch) return ""
  return hostMatch[1].replace(/^www\./, "").toLowerCase()
}

// omarchy-launch-tui defaults an unlabeled command's class to
// "org.omarchy.<binary>" (e.g. "org.omarchy.yazi" for `omarchy-launch-tui
// yazi`) unless the caller passes its own --app-id, as omarchy-agent does.
function tuiBinaryName(appId) {
  var match = /^org\.omarchy\.(.+)$/.exec(String(appId || ""))
  return match ? match[1] : ""
}

// Descend up to 5 levels of children from the window's PID looking for a
// known agent binary (the window's own PID is usually the terminal
// emulator's, with the agent CLI running as its child/grandchild).
function agentDetectScript(pid) {
  return "frontier=" + pid + "; for d in 1 2 3 4 5; do "
    + "frontier=$(pgrep -P \"$frontier\" | tr '\\n' ',' | sed 's/,$//'); "
    + "[ -z \"$frontier\" ] && break; "
    + "for p in $(echo \"$frontier\" | tr ',' ' '); do "
    + "c=$(ps -o comm= -p \"$p\" 2>/dev/null); "
    + "case \"$c\" in " + KNOWN_AGENT_BINARIES.join("|") + ") echo \"$c\"; exit 0;; esac; "
    + "done; done"
}

function matchDesktopEntryOnce(appId, entries, fallbackLookup) {
  if (!appId) return null

  var lower = String(appId).toLowerCase()
  var appSegments = classSegments(appId)
  var values = entries || []
  var i, startupClass, hostname

  // 1. Exact StartupWMClass match.
  for (i = 0; i < values.length; i++) {
    startupClass = String((values[i] && values[i].startupClass) || "").toLowerCase()
    if (startupClass !== "" && startupClass === lower) return values[i]
  }

  // 2. StartupWMClass as a contiguous run of segments within the live app id
  // (e.g. Obsidian ships "md.Obsidian" but the live window reports
  // "md.obsidian.Obsidian").
  for (i = 0; i < values.length; i++) {
    startupClass = String((values[i] && values[i].startupClass) || "")
    if (startupClass === "") continue
    var startupSegments = classSegments(startupClass)
    if (segmentsContain(appSegments, startupSegments) || segmentsContain(startupSegments, appSegments))
      return values[i]
  }

  // 3. Omarchy webapp hostname match (Discord, WhatsApp, etc.).
  for (i = 0; i < values.length; i++) {
    hostname = webappHostname(values[i])
    if (hostname !== "" && lower.indexOf(hostname) !== -1) return values[i]
  }

  return fallbackLookup ? (fallbackLookup(appId) || null) : null
}

// Match a running window back to the same desktop entry the app launcher and
// dock show for it. Try the raw app id first so Omarchy 4.6 dedicated agent
// launchers (e.g. StartupWMClass=org.omarchy.claude) beat desktop apps with
// the bare name (e.g. claude-desktop), then unwrap org.omarchy.<binary> for
// unlabeled TUI launches.
function findDesktopEntry(appId, entries, fallbackLookup) {
  if (!appId) return null

  var direct = matchDesktopEntryOnce(appId, entries, fallbackLookup)
  if (direct) return direct

  if (appId !== "org.omarchy.agent" && String(appId).indexOf("org.omarchy.") === 0) {
    var unwrapped = tuiBinaryName(appId)
    if (unwrapped !== "") return matchDesktopEntryOnce(unwrapped, entries, fallbackLookup)
  }

  return null
}

function agentIconCandidates(detectedBinary) {
  var binary = String(detectedBinary || "").trim()
  if (binary !== "" && isThemeIconName(binary)) {
    return ["omarchy-agent-" + binary, "omarchy-agent"]
  }
  return ["omarchy-agent"]
}

function iconCandidatesForWindow(windowClass, detectedAgentBinary, desktopEntry) {
  var rawClass = String(windowClass || "")
  if (rawClass === "org.omarchy.agent") {
    return agentIconCandidates(detectedAgentBinary)
  }

  var entryIcon = desktopEntry && desktopEntry.icon ? String(desktopEntry.icon).trim() : ""
  if (entryIcon !== "") return [entryIcon]

  if (rawClass.indexOf("org.omarchy.") === 0) {
    var names = []
    if (isThemeIconName(rawClass)) names.push(rawClass)
    var suffix = tuiBinaryName(rawClass)
    if (suffix !== "" && suffix !== "omarchy" && isThemeIconName(suffix) && names.indexOf(suffix) === -1)
      names.push(suffix)
    names.push("omarchy")
    return names
  }

  if (isThemeIconName(rawClass)) return [rawClass]
  if (rawClass !== "") return ["application-x-executable"]
  return []
}

function parseIconsRevision(rawText) {
  var parts = String(rawText || "").trim().split(/\s+/).filter(function(s) { return s.length > 0 })
  return {
    drawRev: parts.length >= 1 ? parts[0] : "",
    linksRev: parts.length >= 2 ? parts[1] : ""
  }
}

function indexIconLine(index, line) {
  var value = String(line || "").trim()
  if (value.length === 0) return
  var slash = value.lastIndexOf("/")
  var file = slash >= 0 ? value.slice(slash + 1) : value
  var dot = file.lastIndexOf(".")
  var name = dot > 0 ? file.slice(0, dot) : file
  if (name.length > 0 && !Object.prototype.hasOwnProperty.call(index, name))
    index[name] = value
}

function resolveIconSource(candidates, iconIndex, userIconsPath, themeRevision, fileUrlFn, fallbackIconPathFn) {
  function withThemeRevision(path) {
    var url = fileUrlFn(path)
    if (!url) return ""
    return userIconsPath && path.indexOf(userIconsPath) === 0 ? url + "?theme=" + themeRevision : url
  }

  function indexedUrl(name) {
    var path = iconIndex && Object.prototype.hasOwnProperty.call(iconIndex, name) ? iconIndex[name] : ""
    return path ? withThemeRevision(path) : ""
  }

  function lookup(name) {
    var value = String(name || "")
    if (value.length === 0) return ""
    if (value.indexOf("file://") === 0 || value.indexOf("image://") === 0) return value
    if (value.charAt(0) === "/") return withThemeRevision(value)
    var found = indexedUrl(value)
    if (found) return found
    return fallbackIconPathFn ? (fallbackIconPathFn(value) || "") : ""
  }

  var list = Array.isArray(candidates) ? candidates : [candidates]
  for (var i = 0; i < list.length; i++) {
    var resolved = lookup(list[i])
    if (resolved.length > 0) return resolved
  }

  return indexedUrl("application-x-executable")
    || (fallbackIconPathFn ? (fallbackIconPathFn("application-x-executable") || "") : "")
}

// Mirrors Omarchy 4.6 AppLibrary.qml's iconIndexScanCommand():
// lists one winning app/device icon per basename across the XDG icon dirs and
// /usr/share/pixmaps, keeping SVG ahead of PNG, preserving XDG directory
// precedence (user ~/.icons and ~/.local/share/icons first), preferring
// Adwaita/AdwaitaLegacy/hicolor over unrelated themes within a directory, and
// picking the largest PNG size.
function iconIndexScanCommand() {
  return [
    'dirs=("$HOME/.icons" "${XDG_DATA_HOME:-$HOME/.local/share}/icons");',
    'IFS=":" read -ra xdg_dirs <<< "${XDG_DATA_DIRS:-/usr/local/share:/usr/share}";',
    'for d in "${xdg_dirs[@]}"; do [[ -n $d ]] && dirs+=("$d/icons"); done;',
    '{',
    '  for base in "${dirs[@]}"; do',
    '    [[ -d $base ]] && find "$base" \\( \\( -path "*/apps/*" -o -path "*/devices/*" \\) \\( -name "*.svg" -o -name "*.png" \\) -o \\( -path "*/mimetypes/*" -name "application-x-executable.png" \\) \\) 2>/dev/null;',
    '    echo;',
    '  done;',
    '  find /usr/share/pixmaps -maxdepth 1 \\( -name "*.svg" -o -name "*.png" \\) 2>/dev/null;',
    '} | awk \'',
    '!length { dir++; next }',
    '{',
    '  name = $0; sub(/^.*\\//, "", name); sub(/\\.[^.]+$/, "", name);',
    '  if (!length(name)) next;',
    '  is_png = !/\\.svg$/;',
    '  tier = ($0 ~ /\\/(Adwaita|AdwaitaLegacy|hicolor)\\//) ? 0 : ($0 ~ /\\/HighContrast\\//) ? 2 : 1;',
    '  sz = is_png && match($0, /\\/[0-9]+x[0-9]+[@\\/]/) ? substr($0, RSTART + 1) + 0 : 0;',
    '  if (!(name in best)) {',
    '    order[++count] = name;',
    '    best[name] = $0; best_png[name] = is_png; best_dir[name] = dir; best_tier[name] = tier; best_sz[name] = sz;',
    '  } else if (!is_png) {',
    '    if (best_png[name] || (dir == best_dir[name] && tier < best_tier[name])) { best[name] = $0; best_png[name] = 0; best_dir[name] = dir; best_tier[name] = tier; best_sz[name] = 0 }',
    '  } else if (best_png[name] && (dir < best_dir[name] || (dir == best_dir[name] && (tier < best_tier[name] || (tier == best_tier[name] && sz > best_sz[name]))))) {',
    '    best[name] = $0; best_dir[name] = dir; best_tier[name] = tier; best_sz[name] = sz;',
    '  }',
    '}',
    'END {',
    '  for (i = 1; i <= count; i++) if (!best_png[order[i]]) print best[order[i]];',
    '  for (i = 1; i <= count; i++) if (best_png[order[i]]) print best[order[i]];',
    '}\''
  ].join(' ')
}
