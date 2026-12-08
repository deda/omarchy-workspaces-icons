import QtQuick
import Quickshell
import Quickshell.Io
import qs.Commons
import "IconResolver.js" as IconResolver

// Live XDG icon index mirroring Omarchy 4.6's AppLibrary.qml.
// Watches ~/.local/state/omarchy/current/icons.revision so theme switches
// cache-bust user-icon URLs with zero subprocesses, and icon-set or app-list
// changes rescan XDG icon directories live.
Item {
  id: root

  // If Omarchy ever exposes shell.appLibrary to bar widgets, delegate to it
  // instead of maintaining a separate index.
  property var appLibrary: null

  readonly property string home: Quickshell.env("HOME")
  readonly property string userIconsPath: (Quickshell.env("XDG_DATA_HOME") || home + "/.local/share") + "/icons/"

  property var iconIndex: ({})
  property var pendingIconIndex: ({})
  property bool iconRescanQueued: false

  property int themeRevision: 0
  property string lastLinksRevision: ""
  property bool iconsRevisionInitialized: false

  function iconSource(candidates) {
    if (root.appLibrary && typeof root.appLibrary.iconSource === "function")
      return root.appLibrary.iconSource(candidates)

    var index = root.iconIndex
    var revision = root.themeRevision
    return IconResolver.resolveIconSource(
      candidates,
      index,
      root.userIconsPath,
      revision,
      Util.fileUrl,
      function(name) { return Quickshell.iconPath(name, true) }
    )
  }

  function refreshIcons() {
    if (root.appLibrary) return
    if (iconIndexScan.running) root.iconRescanQueued = true
    else iconIndexScan.running = true
  }

  // Non-login shell so user profiles / tools like mise don't touch
  // ~/.local/share on scan and trigger watcher loops.
  Process {
    id: iconIndexScan
    command: ["bash", "-c", IconResolver.iconIndexScanCommand()]
    stdout: SplitParser {
      onRead: function(line) { IconResolver.indexIconLine(root.pendingIconIndex, line) }
    }
    onStarted: root.pendingIconIndex = ({})
    onExited: {
      root.iconIndex = root.pendingIconIndex
      if (root.iconRescanQueued) {
        root.iconRescanQueued = false
        running = true
      }
    }
  }

  // Coalesces bursts of app-list changes (a package install touches many
  // desktop entries) into a single rescan.
  Timer {
    id: iconIndexDebounce
    interval: 750
    onTriggered: root.refreshIcons()
  }

  FileView {
    path: root.home + "/.local/state/omarchy/current/icons.revision"
    watchChanges: !root.appLibrary
    preload: true
    printErrors: false
    onFileChanged: reload()
    onLoadFailed: root.iconsRevisionInitialized = true
    onLoaded: {
      var rev = IconResolver.parseIconsRevision(text())
      if (!root.iconsRevisionInitialized) {
        root.iconsRevisionInitialized = true
        root.lastLinksRevision = rev.linksRev
        return
      }
      root.themeRevision++
      // Theme switches redraw existing icon files in place; only rescan the
      // icon tree when the link-change revision advances (or if an older
      // writer omitted it, or the index has not been populated yet).
      if (rev.linksRev === "" || rev.linksRev !== root.lastLinksRevision || Object.keys(root.iconIndex).length === 0) {
        root.lastLinksRevision = rev.linksRev
        root.refreshIcons()
      }
    }
  }

  Connections {
    target: DesktopEntries.applications
    function onValuesChanged() {
      if (!root.appLibrary) iconIndexDebounce.restart()
    }
  }

  Component.onCompleted: {
    if (!root.appLibrary) iconIndexScan.running = true
  }
}
