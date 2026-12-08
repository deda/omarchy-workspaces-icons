import QtQuick
import qs.Commons

// HiDPI, flicker-free app icon renderer mirroring Omarchy 4.6 DockWindow's
// AppIcon: keeps the previous image on screen while a redrawn theme revision
// loads asynchronously, then crossfades to the new image.
Item {
  id: root

  property url source
  property real iconSize: 16
  readonly property bool ready: current.status === Image.Ready || previous.status === Image.Ready
  readonly property int decodeSize: Math.max(1, Math.ceil(root.iconSize * Math.max(2, Screen.devicePixelRatio || 1)))

  function reveal() {
    if (current.status !== Image.Loading && previous.source.toString() !== "")
      fadeIn.restart()
  }

  onSourceChanged: {
    fadeIn.stop()
    // Keep the ready image visible while the successor loads so theme switches
    // never blank or collapse the bar cell width.
    if (current.status === Image.Ready) previous.source = current.source
    current.opacity = previous.source.toString() !== "" ? 0 : 1
    current.source = root.source
    root.reveal()
  }

  Component.onCompleted: current.source = root.source

  Image {
    id: previous
    anchors.fill: parent
    sourceSize: current.sourceSize
    fillMode: Image.PreserveAspectFit
    asynchronous: true
    smooth: true
    mipmap: true
  }

  Image {
    id: current
    anchors.fill: parent
    sourceSize: Qt.size(root.decodeSize, root.decodeSize)
    fillMode: Image.PreserveAspectFit
    asynchronous: true
    smooth: true
    mipmap: true
    onStatusChanged: root.reveal()
  }

  NumberAnimation {
    id: fadeIn
    target: current
    property: "opacity"
    to: 1
    duration: Style.duration(180)
    easing.type: Easing.OutCubic
    onFinished: previous.source = ""
  }
}
