import QtQuick
import qs.Commons

Item {
  id: root

  property real badgeSize: 0
  property string glyph: ""
  property color glyphColor: "transparent"
  property color ringColor: "transparent"
  property color background: "transparent"
  property string fontFamily: ""
  property bool pulsing: false
  property int pulseInterval: 750
  readonly property bool pulseActive: root.pulsing && root.visible && !Style.reduceMotion
  property bool _pulseDim: false

  width: badgeSize
  height: badgeSize
  opacity: pulseActive && _pulseDim ? 0.4 : 1.0
  onPulseActiveChanged: if (!pulseActive) _pulseDim = false

  Rectangle {
    anchors.fill: parent
    radius: width / 2
    color: root.background
    border.width: 1
    border.color: root.ringColor
  }

  Text {
    textFormat: Text.PlainText
    anchors.centerIn: parent
    text: root.glyph
    color: root.glyphColor
    font.family: root.fontFamily
    font.pixelSize: root.badgeSize * 0.62
    horizontalAlignment: Text.AlignHCenter
    verticalAlignment: Text.AlignVCenter
  }

  // Discrete low-rate opacity toggle avoids VSync-rate bar repaints.
  Timer {
    interval: root.pulseInterval
    repeat: true
    running: root.pulseActive
    onTriggered: root._pulseDim = !root._pulseDim
  }
}
