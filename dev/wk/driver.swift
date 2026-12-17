// A WKWebView in an on-screen window, told what to do line by line: the desktop app's own engine, for a drive.
//
// Playwright's WebKit is not it: on Linux its wheel goes through another scrolling tree, and on no system through
// AppKit. Here a wheel is an `NSEvent` made from a `CGEvent`, with a trackpad's phases, handed to `WKWebView` as the
// window hands it one, so it is WebKit's scrolling thread that decides which page it belongs to — from the layers as
// they are composited, not from the DOM (`document.elementFromPoint` can name the right page while the wheel goes to
// another).
//
//   swiftc -O dev/wk/driver.swift -o driver -framework AppKit -framework WebKit
//
// Driven by `dev/wk/driver.mjs`: one JSON object a line on stdin, each with an `id`; one a line back, `{ id, value }`
// or `{ id, error }`. `{ told: ... }` lines, with no id, are what the pages said by themselves (`Watch`).
//
// CI only (`frames-scroll` in .github/workflows/visual.yml): it opens a window, so never on a person's machine.

import AppKit
import WebKit

/* In every frame, the modules' included: what scrolled, and what there is to scroll. Nothing is listened for on
   `wheel` unless asked (`wheels`): a wheel listener changes how WebKit routes the event it is there to see. */
func watch(wheels: Bool) -> String {
  """
  (() => {
    const say = (what) => webkit.messageHandlers.drive.postMessage({ ...what, href: location.href })
    const name = (node) => node === document ? 'document' : node.id ? '#' + node.id : node.tagName.toLowerCase()
    const top = (node) => node === document ? document.scrollingElement.scrollTop : node.scrollTop
    say({ what: 'frame' })
    addEventListener('scroll', (event) => say({ what: 'scroll', node: name(event.target), top: top(event.target) }), { capture: true, passive: true })
    addEventListener('resize', () => say({ what: 'resize' }))
    \(wheels ? "addEventListener('wheel', () => say({ what: 'wheel' }), { capture: true, passive: true })" : "")
  })()
  """
}

@MainActor
final class Driver: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKScriptMessageHandler {
  let size: NSSize
  let wheels: Bool
  var window: NSWindow!
  var web: WKWebView!
  var loaded: CheckedContinuation<String?, Never>?
  /* The frame of each origin, newest document first said. */
  var frames: [String: WKFrameInfo] = [:]

  init(width: Double, height: Double, wheels: Bool) {
    size = NSSize(width: width, height: height)
    self.wheels = wheels
  }

  func applicationDidFinishLaunching(_ note: Notification) {
    let configuration = WKWebViewConfiguration()
    configuration.userContentController.add(self, name: "drive")
    configuration.userContentController.addUserScript(WKUserScript(source: watch(wheels: wheels), injectionTime: .atDocumentStart, forMainFrameOnly: false))
    window = NSWindow(contentRect: NSRect(origin: NSPoint(x: 20, y: 40), size: size), styleMask: [.titled], backing: .buffered, defer: false)
    window.title = "kehikko drive"
    web = WKWebView(frame: window.contentView!.bounds, configuration: configuration)
    web.autoresizingMask = [.width, .height]
    web.navigationDelegate = self
    window.contentView!.addSubview(web)
    window.acceptsMouseMovedEvents = true
    window.makeKeyAndOrderFront(nil)
    window.makeFirstResponder(web)
    NSApp.activate(ignoringOtherApps: true)
    let (lines, feed) = AsyncStream<String>.makeStream()
    Thread.detachNewThread {
      while let line = readLine() { feed.yield(line) }
      feed.finish()
    }
    Task {
      for await line in lines { await self.take(line) }
      exit(0)
    }
    say(["told": ["what": "ready", "width": web.bounds.width, "height": web.bounds.height, "system": ProcessInfo.processInfo.operatingSystemVersionString]])
  }

  func say(_ what: [String: Any]) {
    guard let data = try? JSONSerialization.data(withJSONObject: what), let line = String(data: data, encoding: .utf8) else {
      print("{\"told\":{\"what\":\"unsaid\"}}")
      fflush(stdout)
      return
    }
    print(line)
    fflush(stdout)
  }

  func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
    guard var body = message.body as? [String: Any] else { return }
    let from = message.frameInfo.securityOrigin
    let origin = "\(from.protocol)://\(from.host):\(from.port)"
    if body["what"] as? String == "frame", !message.frameInfo.isMainFrame { frames[origin] = message.frameInfo }
    body["origin"] = origin
    body["main"] = message.frameInfo.isMainFrame
    say(["told": body])
  }

  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { finish(nil) }
  func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { finish("\(error)") }
  func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { finish("\(error)") }
  func finish(_ error: String?) {
    loaded?.resume(returning: error)
    loaded = nil
  }

  func pause(_ ms: Double) async { if ms > 0 { try? await Task.sleep(nanoseconds: UInt64(ms * 1_000_000)) } }

  func take(_ line: String) async {
    guard let data = line.data(using: .utf8), let asked = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any], let id = asked["id"] else { return }
    func number(_ key: String) -> Double { (asked[key] as? NSNumber)?.doubleValue ?? 0 }
    switch asked["do"] as? String {
    case "open":
      if let cookie = asked["cookie"] as? [String: String], let name = cookie["name"], let value = cookie["value"], let domain = cookie["domain"],
         let made = HTTPCookie(properties: [.name: name, .value: value, .domain: domain, .path: "/"]) {
        await web.configuration.websiteDataStore.httpCookieStore.setCookie(made)
      }
      let error: String? = await withCheckedContinuation { done in
        loaded = done
        web.load(URLRequest(url: URL(string: asked["url"] as? String ?? "about:blank")!))
      }
      say(error.map { ["id": id, "error": $0] } ?? ["id": id, "value": true])
    case "js":
      let code = asked["code"] as? String ?? ""
      let frame = (asked["origin"] as? String).flatMap { frames[$0] }
      if asked["origin"] != nil && frame == nil { return say(["id": id, "error": "no frame of \(asked["origin"]!)"]) }
      do {
        let value = try await web.callAsyncJavaScript(code, arguments: [:], in: frame, contentWorld: .page)
        say(["id": id, "value": value ?? NSNull()])
      } catch { say(["id": id, "error": "\((error as NSError).userInfo["WKJavaScriptExceptionMessage"] ?? error)"]) }
    case "wheel":
      await wheel(x: number("x"), y: number("y"), dy: number("dy"), steps: max(1, Int(number("steps"))), phased: asked["phased"] as? Bool ?? true)
      say(["id": id, "value": true])
    case "mouse":
      mouse(asked["type"] as? String ?? "move", x: number("x"), y: number("y"))
      await pause(number("ms"))
      say(["id": id, "value": true])
    case "key":
      key(asked["characters"] as? String ?? "", code: UInt16(number("code")))
      say(["id": id, "value": true])
    case "shot":
      let task = Process()
      task.executableURL = URL(fileURLWithPath: "/usr/sbin/screencapture")
      task.arguments = ["-x", "-o", "-l\(window.windowNumber)", asked["path"] as? String ?? "shot.png"]
      await withCheckedContinuation { (done: CheckedContinuation<Void, Never>) in
        task.terminationHandler = { _ in done.resume() }
        do { try task.run() } catch { done.resume() }
      }
      say(["id": id, "value": true])
    default: say(["id": id, "error": "not something this does"])
    }
  }

  /* A point of the page (CSS pixels from its top left) in the window. */
  func inWindow(_ x: Double, _ y: Double) -> NSPoint { web.convert(NSPoint(x: x, y: web.isFlipped ? y : web.bounds.height - y), to: nil) }

  /* One turn of a trackpad (began, changed, ended) or of a mouse wheel (no phase), `dy` down in all. Made as WebKit's
     own test runner makes one: a CGEvent at the point on the screen, as an NSEvent of this window. */
  func wheel(x: Double, y: Double, dy: Double, steps: Int, phased: Bool) async {
    let at = window.convertPoint(toScreen: inWindow(x, y))
    let flipped = CGPoint(x: at.x, y: (NSScreen.screens.first?.frame.height ?? 0) - at.y)
    func send(_ by: Double, _ phase: Int64) {
      guard let event = CGEvent(scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 1, wheel1: Int32(-by), wheel2: 0, wheel3: 0) else { return }
      event.location = flipped
      if phased {
        event.setIntegerValueField(.scrollWheelEventIsContinuous, value: 1)
        event.setIntegerValueField(.scrollWheelEventScrollPhase, value: phase)
      }
      guard let made = NSEvent(cgEvent: event) else { return }
      let selector = NSSelectorFromString("_eventRelativeToWindow:")
      let own = made.responds(to: selector) ? (made.perform(selector, with: window)?.takeUnretainedValue() as? NSEvent ?? made) : made
      web.scrollWheel(with: own)
    }
    for step in 0..<steps {
      send(dy / Double(steps), step == 0 ? 1 : 2)
      await pause(16)
    }
    if phased { send(0, 4) }
  }

  func mouse(_ type: String, x: Double, y: Double) {
    let kinds: [String: NSEvent.EventType] = ["move": .mouseMoved, "down": .leftMouseDown, "drag": .leftMouseDragged, "up": .leftMouseUp]
    let kind = kinds[type] ?? .mouseMoved
    guard let event = NSEvent.mouseEvent(with: kind, location: inWindow(x, y), modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber, context: nil, eventNumber: 0, clickCount: kind == .mouseMoved ? 0 : 1, pressure: kind == .leftMouseDown || kind == .leftMouseDragged ? 1 : 0) else { return }
    switch kind {
    case .leftMouseDown: web.mouseDown(with: event)
    case .leftMouseDragged: web.mouseDragged(with: event)
    case .leftMouseUp: web.mouseUp(with: event)
    default: web.mouseMoved(with: event)
    }
  }

  func key(_ characters: String, code: UInt16) {
    for kind in [NSEvent.EventType.keyDown, .keyUp] {
      guard let event = NSEvent.keyEvent(with: kind, location: .zero, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber, context: nil, characters: characters, charactersIgnoringModifiers: characters, isARepeat: false, keyCode: code) else { continue }
      window.sendEvent(event)
    }
  }
}

let args = CommandLine.arguments
MainActor.assumeIsolated {
  let app = NSApplication.shared
  app.setActivationPolicy(.regular)
  let driver = Driver(width: args.count > 1 ? Double(args[1]) ?? 1400 : 1400, height: args.count > 2 ? Double(args[2]) ?? 900 : 900, wheels: args.contains("wheels"))
  app.delegate = driver
  app.run()
}
