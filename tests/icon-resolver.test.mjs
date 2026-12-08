import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import vm from "node:vm"
import { execFileSync } from "node:child_process"
import { fileURLToPath } from "node:url"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const resolverPath = path.resolve(__dirname, "..", "IconResolver.js")

function loadResolver() {
  const source = fs.readFileSync(resolverPath, "utf8")
  const context = vm.createContext({})
  vm.runInContext(source, context, { filename: resolverPath })
  return context
}

function fileUrl(p) {
  if (!p) return ""
  return "file://" + String(p).split("/").map(encodeURIComponent).join("/")
}

test("isThemeIconName accepts safe icon names and rejects traversal/query/empty inputs", () => {
  const r = loadResolver()

  for (const valid of [
    "firefox",
    "com.mitchellh.ghostty",
    "omarchy-agent-claude",
    "org.gnome.Nautilus+1",
    "1password",
    "a".repeat(128)
  ]) {
    assert.equal(r.isThemeIconName(valid), true, `expected valid: ${valid}`)
  }

  for (const invalid of [
    "",
    null,
    undefined,
    "/etc/passwd",
    "../secret",
    "foo/bar",
    "foo?path=/etc/passwd",
    "foo?fallback=bar",
    ".hidden",
    "-leading-dash",
    "has space",
    "a".repeat(129)
  ]) {
    assert.equal(r.isThemeIconName(invalid), false, `expected invalid: ${String(invalid)}`)
  }
})

test("findDesktopEntry matches raw org.omarchy.claude before unwrapping to claude", () => {
  const r = loadResolver()
  const entries = [
    { id: "claude-desktop", startupClass: "Claude", icon: "claude-desktop", execString: "claude-desktop" },
    { id: "omarchy-agent-claude", startupClass: "org.omarchy.claude", icon: "omarchy-agent-claude", execString: "omarchy-agent --agent claude --app-id=org.omarchy.claude" },
    { id: "obsidian", startupClass: "md.Obsidian", icon: "obsidian", execString: "obsidian" },
    { id: "discord", startupClass: "", icon: "omarchy-discord", execString: 'omarchy-launch-webapp "https://discord.com/channels/@me"' },
    { id: "yazi", startupClass: "yazi", icon: "yazi", execString: "yazi" }
  ]

  const agentMatch = r.findDesktopEntry("org.omarchy.claude", entries, () => null)
  assert.equal(agentMatch?.id, "omarchy-agent-claude")

  const obsidianMatch = r.findDesktopEntry("md.obsidian.Obsidian", entries, () => null)
  assert.equal(obsidianMatch?.id, "obsidian")

  const webappMatch = r.findDesktopEntry("chrome-discord.com__channels_@me-Default", entries, () => null)
  assert.equal(webappMatch?.id, "discord")

  const tuiMatch = r.findDesktopEntry("org.omarchy.yazi", entries, () => null)
  assert.equal(tuiMatch?.id, "yazi")

  const fallbackMatch = r.findDesktopEntry("unknown-app", entries, (id) => id === "unknown-app" ? { id: "fallback", icon: "fallback-icon" } : null)
  assert.equal(fallbackMatch?.id, "fallback")
})

test("findDesktopEntry does not match short substring 'obs' against 'md.obsidian.Obsidian'", () => {
  const r = loadResolver()
  const entries = [
    { id: "com.obsproject.Studio", startupClass: "obs", icon: "com.obsproject.Studio", execString: "obs" },
    { id: "obsidian", startupClass: "md.Obsidian", icon: "obsidian", execString: "obsidian" }
  ]

  const match = r.findDesktopEntry("md.obsidian.Obsidian", entries, () => null)
  assert.equal(match?.id, "obsidian")
})

test("iconCandidatesForWindow handles agents, desktop entries, TUI fallback, and unsafe classes", () => {
  const r = loadResolver()

  assert.deepEqual(
    Array.from(r.iconCandidatesForWindow("org.omarchy.agent", "codex", null)),
    ["omarchy-agent-codex", "omarchy-agent"]
  )
  assert.deepEqual(
    Array.from(r.iconCandidatesForWindow("org.omarchy.agent", "agy", null)),
    ["omarchy-agent-agy", "omarchy-agent"]
  )
  assert.deepEqual(
    Array.from(r.iconCandidatesForWindow("org.omarchy.agent", "", null)),
    ["omarchy-agent"]
  )
  assert.deepEqual(
    Array.from(r.iconCandidatesForWindow("org.omarchy.agent", "../evil", null)),
    ["omarchy-agent"]
  )

  assert.deepEqual(
    Array.from(r.iconCandidatesForWindow("org.omarchy.claude", "", { icon: "omarchy-agent-claude" })),
    ["omarchy-agent-claude"]
  )
  assert.deepEqual(
    Array.from(r.iconCandidatesForWindow("org.omarchy.btop", "", null)),
    ["org.omarchy.btop", "btop", "omarchy"]
  )
  assert.deepEqual(
    Array.from(r.iconCandidatesForWindow("firefox", "", null)),
    ["firefox"]
  )
  assert.deepEqual(
    Array.from(r.iconCandidatesForWindow("../../etc/passwd", "", null)),
    ["application-x-executable"]
  )
  assert.deepEqual(
    Array.from(r.iconCandidatesForWindow("foo?path=/etc/passwd", "", null)),
    ["application-x-executable"]
  )
  assert.deepEqual(
    Array.from(r.iconCandidatesForWindow("", "", null)),
    []
  )
})

test("parseIconsRevision handles normal, legacy single-token, and empty inputs", () => {
  const r = loadResolver()

  assert.deepEqual({ ...r.parseIconsRevision("1765100000123456\t1765000000000000\n") }, {
    drawRev: "1765100000123456",
    linksRev: "1765000000000000"
  })
  assert.deepEqual({ ...r.parseIconsRevision("1765100000123456\n") }, {
    drawRev: "1765100000123456",
    linksRev: ""
  })
  assert.deepEqual({ ...r.parseIconsRevision("   \n") }, {
    drawRev: "",
    linksRev: ""
  })
})

test("resolveIconSource mirrors AppLibrary cache-busting, prototype safety, and fallbacks", () => {
  const r = loadResolver()
  const userIconsPath = "/home/user/.local/share/icons/"
  const iconIndex = {
    "firefox": "/home/user/.local/share/icons/hicolor/scalable/apps/firefox.svg",
    "system-app": "/usr/share/icons/hicolor/scalable/apps/system-app.svg",
    "application-x-executable": "/usr/share/icons/Adwaita/48x48/mimetypes/application-x-executable.png"
  }

  // User-themed icon gets ?theme=<rev>
  assert.equal(
    r.resolveIconSource(["firefox"], iconIndex, userIconsPath, 3, fileUrl, () => ""),
    "file:///home/user/.local/share/icons/hicolor/scalable/apps/firefox.svg?theme=3"
  )

  // System icon does NOT get ?theme=<rev>
  assert.equal(
    r.resolveIconSource(["system-app"], iconIndex, userIconsPath, 3, fileUrl, () => ""),
    "file:///usr/share/icons/hicolor/scalable/apps/system-app.svg"
  )

  // Absolute path under userIconsPath gets ?theme=<rev>; outside does not
  assert.equal(
    r.resolveIconSource(["/home/user/.local/share/icons/hicolor/scalable/apps/custom.svg"], iconIndex, userIconsPath, 5, fileUrl, () => ""),
    "file:///home/user/.local/share/icons/hicolor/scalable/apps/custom.svg?theme=5"
  )
  assert.equal(
    r.resolveIconSource(["/home/user/.local/share/applications/icons/webapp.png"], iconIndex, userIconsPath, 5, fileUrl, () => ""),
    "file:///home/user/.local/share/applications/icons/webapp.png"
  )

  // file:// and image:// pass through unchanged
  assert.equal(
    r.resolveIconSource(["image://icon/foo"], iconIndex, userIconsPath, 5, fileUrl, () => ""),
    "image://icon/foo"
  )

  // Prototype keys never resolve to Object.prototype functions
  for (const protoKey of ["toString", "constructor", "__proto__"]) {
    assert.equal(
      r.resolveIconSource([protoKey], iconIndex, userIconsPath, 2, fileUrl, () => ""),
      "file:///usr/share/icons/Adwaita/48x48/mimetypes/application-x-executable.png"
    )
  }

  // Falls through candidates in order to first hit
  assert.equal(
    r.resolveIconSource(["omarchy-agent-unknown", "system-app"], iconIndex, userIconsPath, 1, fileUrl, () => ""),
    "file:///usr/share/icons/hicolor/scalable/apps/system-app.svg"
  )

  // Uses fallbackIconPathFn when missing from iconIndex
  assert.equal(
    r.resolveIconSource(["qt-only-icon"], iconIndex, userIconsPath, 1, fileUrl, (n) => n === "qt-only-icon" ? "image://icon/qt-only-icon" : ""),
    "image://icon/qt-only-icon"
  )
})

test("iconIndexScanCommand prioritizes user SVGs, survives papercraft->original symlink removal, and ignores action icons", () => {
  const r = loadResolver()
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "omarchy-icon-test-"))
  try {
    const home = path.join(tmp, "home")
    const xdgDataHome = path.join(home, ".local/share")
    const sysShare = path.join(tmp, "sys/share")
    const renderedDir = path.join(home, ".local/state/omarchy/current/icons")

    const touch = (p) => {
      fs.mkdirSync(path.dirname(p), { recursive: true })
      fs.writeFileSync(p, "")
    }

    // System icons
    touch(path.join(sysShare, "icons/hicolor/256x256/apps/firefox.png"))
    touch(path.join(sysShare, "icons/hicolor/48x48/apps/firefox.png"))
    touch(path.join(sysShare, "icons/Adwaita/scalable/actions/zoom.svg"))
    touch(path.join(sysShare, "icons/hicolor/48x48/apps/zoom.png"))
    touch(path.join(sysShare, "icons/hicolor/128x128/apps/zoom.png"))
    touch(path.join(sysShare, "icons/Adwaita/scalable/devices/printer.svg"))
    touch(path.join(sysShare, "icons/Adwaita/48x48/mimetypes/application-x-executable.png"))

    // Active papercraft themed icon symlink for firefox
    const renderedFirefox = path.join(renderedDir, "firefox.svg")
    const userFirefoxLink = path.join(xdgDataHome, "icons/hicolor/scalable/apps/firefox.svg")
    touch(renderedFirefox)
    fs.mkdirSync(path.dirname(userFirefoxLink), { recursive: true })
    fs.symlinkSync(renderedFirefox, userFirefoxLink)

    const runScan = () => {
      const out = execFileSync("bash", ["-c", r.iconIndexScanCommand()], {
        env: {
          PATH: process.env.PATH,
          HOME: home,
          XDG_DATA_HOME: xdgDataHome,
          XDG_DATA_DIRS: sysShare
        },
        encoding: "utf8"
      })
      const idx = {}
      for (const line of out.split("\n")) r.indexIconLine(idx, line)
      return idx
    }

    // 1. With papercraft active: firefox resolves to user symlink, zoom ignores actions/zoom.svg and picks 128x128 apps/zoom.png
    const withPapercraft = runScan()
    assert.equal(withPapercraft.firefox, userFirefoxLink)
    assert.equal(withPapercraft.zoom, path.join(sysShare, "icons/hicolor/128x128/apps/zoom.png"))
    assert.equal(withPapercraft.printer, path.join(sysShare, "icons/Adwaita/scalable/devices/printer.svg"))
    assert.equal(withPapercraft["application-x-executable"], path.join(sysShare, "icons/Adwaita/48x48/mimetypes/application-x-executable.png"))

    // 2. Switch to original (delete user symlink and rendered file): firefox immediately resolves to system 256x256 PNG
    fs.unlinkSync(userFirefoxLink)
    fs.unlinkSync(renderedFirefox)
    const withOriginal = runScan()
    assert.equal(withOriginal.firefox, path.join(sysShare, "icons/hicolor/256x256/apps/firefox.png"))
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})
