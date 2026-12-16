// A page that stays blank until it is scrolled, caught in the real engine. A WKWebView in an on-screen window — as
// the desktop app is — shows dev/visual/wk/host.html: one page's wrapper placed, sized and hidden by the host's own
// rule (src/host/frameBox.ts), with a long module page on another origin in it. After each sequence the WINDOW, as
// the window server composited it, is captured (`screencapture -l`; `takeSnapshot` renders afresh and would hide the
// fault), then the page is scrolled one pixel and captured again.
//
// The fault: in WebKit a page on another origin, scrolled down, whose wrapper is hidden with `visibility` and shown
// again, is composited empty until the person scrolls. Two pages:
//   plain   dev/visual/wk/module.html, a long document of text;
//   module  a module's real page (React, Tailwind): the fixture page of a module, built in CI.
// Each is taken through the rule (must be drawn), through 0×0 while still shown (drawn: the size is not the fault)
// and through the fault set by hand (must still be blank until scrolled: a probe that cannot see the fault proves
// nothing). The run fails on any of them.
//
//   bun build dev/visual/wk/frames.ts --outdir dev/visual/wk/out
//   swiftc -O dev/visual/wk/probe.swift -o probe -framework AppKit -framework WebKit
//   ./probe <host url> <plain page url> <module page url> <out dir> [rounds]
//   ./probe cost <cost page url> <module page url> <out dir> <opacity|visibility|none> <frames> [seconds]
//
// `cost`: the WebKit processes' CPU and memory, idle, with that many pages kept hidden at full size by opacity or by
// visibility (none: no pages), to price the rule.
//
// CI only (.github/workflows/visual.yml, `frames-wkwebview`): it opens a window, so never on a person's machine.

import AppKit
import ImageIO
import WebKit

struct Step { let js: String; let ms: Int }
enum Page { case plain, module }
enum Expect { case drawn, blankUntilScrolled }
struct Sequence {
  let name: String
  let why: String
  let steps: [Step]
  let page: Page
  let expect: Expect
}

func s(_ js: String, _ ms: Int = 0) -> Step { Step(js: js, ms: ms) }

/* The container's body as `rects.ts` measures it, and the page in it. */
let body = "{ x: 40, y: 60, width: 380, height: 600 }"
let shown = s("probe.place(\(body), true)", 600)
let scrolledDown = s("probe.tell({ probe: 'scroll', top: 2500 })", 300)
let away = s("probe.place(null, false)", 250)
let back = s("probe.place(\(body), true)")
func set(_ props: String, _ ms: Int = 250) -> Step { s("probe.set({ \(props) })", ms) }

func sequences(_ page: Page) -> [Sequence] {
  let label = page == .plain ? "plain" : "module"
  var all = [
    Sequence(name: "\(label)-shown", why: "the control: placed and shown", steps: [shown], page: page, expect: .drawn),
    Sequence(name: "\(label)-scrolled-while-shown", why: "the control: placed, shown and scrolled down", steps: [shown, scrolledDown], page: page, expect: .drawn),
    Sequence(name: "\(label)-away-while-scrolled-back", why: "THE RULE: its container off screen while the page is scrolled down, then back", steps: [shown, scrolledDown, away, back], page: page, expect: .drawn),
    Sequence(name: "\(label)-scroll-given-back-while-away", why: "the rule: the page's kept scroll given back while its container is off screen, then back", steps: [shown, away, scrolledDown, back], page: page, expect: .drawn),
    Sequence(name: "\(label)-fault-visibility", why: "the fault, by hand: visibility hidden while scrolled down, then visible", steps: [shown, scrolledDown, set("visibility: 'hidden'"), set("visibility: 'visible'", 0)], page: page, expect: .blankUntilScrolled),
  ]
  /* 0×0 alone, never hidden: drawn. The blank of the rule before is its `visibility`, not its size. */
  all.append(Sequence(name: "\(label)-zero-while-shown", why: "0×0 while scrolled down, still visible, then its size", steps: [shown, scrolledDown, set("width: '0px', height: '0px'"), set("width: '380px', height: '600px'", 0)], page: page, expect: .drawn))
  return all
}

/* The page's place in the window's content, in points. */
let frameRect = CGRect(x: 40, y: 60, width: 380, height: 600)

@MainActor
final class Probe: NSObject, NSApplicationDelegate, WKNavigationDelegate {
  let args: [String]
  var window: NSWindow!
  var web: WKWebView!
  var loaded: CheckedContinuation<Void, Never>?
  var lines: [String] = []

  init(args: [String]) { self.args = args }

  func applicationDidFinishLaunching(_ note: Notification) {
    let me = ProcessInfo.processInfo.processIdentifier
    before = Set(processes().keys.filter { $0 != me })
    window = NSWindow(contentRect: NSRect(x: 120, y: 120, width: 520, height: 760), styleMask: [.titled], backing: .buffered, defer: false)
    window.title = "frames probe"
    web = WKWebView(frame: window.contentView!.bounds, configuration: WKWebViewConfiguration())
    web.autoresizingMask = [.width, .height]
    web.navigationDelegate = self
    window.contentView!.addSubview(web)
    window.makeKeyAndOrderFront(nil)
    NSApp.activate(ignoringOtherApps: true)
    Task {
      await self.onScreen()
      if self.args[1] == "cost" { await self.cost() } else { await self.runAll() }
    }
  }

  /* The window as the window server has it: until it is on screen, WebKit takes the page as hidden and draws nothing
     to it, and a capture shows the page's background alone. A cold runner puts the window on screen late, so the
     first scene waits for it (an event, not a time). */
  var visible: Bool { window.occlusionState.contains(.visible) }
  var occlusion: NSObjectProtocol?

  func onScreen() async {
    let start = Date()
    if !visible {
      await withCheckedContinuation { (done: CheckedContinuation<Void, Never>) in
        occlusion = NotificationCenter.default.addObserver(forName: NSWindow.didChangeOcclusionStateNotification, object: window, queue: .main) { _ in
          MainActor.assumeIsolated {
            guard self.visible, let seen = self.occlusion else { return }
            NotificationCenter.default.removeObserver(seen)
            self.occlusion = nil
            done.resume()
          }
        }
      }
    }
    say(String(format: "window on screen after %.0f ms", Date().timeIntervalSince(start) * 1000))
  }

  /* WebKit's next presentation update, committed to the window server: what the page has drawn by now is what the
     window shows. `_doAfterNextPresentationUpdate:` (WKWebViewPrivate, macOS 10.12) is what WebKit's own tests wait
     on before a pixel is read. Without it the probe cannot tell a page not drawn from a page not drawn YET. */
  func presented() async -> Int {
    let start = Date()
    let selector = NSSelectorFromString("_doAfterNextPresentationUpdate:")
    guard web.responds(to: selector) else {
      say("WKWebView has no _doAfterNextPresentationUpdate: the probe cannot wait for a drawn frame")
      exit(2)
    }
    await withCheckedContinuation { (done: CheckedContinuation<Void, Never>) in
      let block: @convention(block) () -> Void = { done.resume() }
      web.perform(selector, with: unsafeBitCast(block, to: AnyObject.self))
    }
    return Int(Date().timeIntervalSince(start) * 1000)
  }

  nonisolated func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    Task { @MainActor in
      self.loaded?.resume()
      self.loaded = nil
    }
  }

  func pause(_ ms: Int) async { if ms > 0 { try? await Task.sleep(nanoseconds: UInt64(ms) * 1_000_000) } }

  func js(_ code: String) async -> Any? {
    await withCheckedContinuation { done in
      web.evaluateJavaScript(code) { value, _ in done.resume(returning: value) }
    }
  }

  func open(_ url: URL, until ready: String, tries: Int = 100) async -> Bool {
    await withCheckedContinuation { (done: CheckedContinuation<Void, Never>) in
      loaded = done
      web.load(URLRequest(url: url))
    }
    for _ in 0..<tries {
      if (await js(ready)) as? Bool == true { return true }
      await pause(100)
    }
    return false
  }

  func hostURL(_ page: Page) -> URL {
    var parts = URLComponents(string: args[1])!
    parts.queryItems = page == .plain
      ? [URLQueryItem(name: "module", value: args[2])]
      : [URLQueryItem(name: "module", value: "\(args[3])?theme=dark"), URLQueryItem(name: "speaks", value: "fixture")]
    return parts.url!
  }

  /* What the window server has for the window now: `screencapture -l`, no shadow, no sound. */
  func capture(_ out: URL, _ name: String) async -> CGImage? {
    let file = out.appendingPathComponent("\(name).png")
    let task = Process()
    task.executableURL = URL(fileURLWithPath: "/usr/sbin/screencapture")
    task.arguments = ["-x", "-o", "-l\(window.windowNumber)", file.path]
    await withCheckedContinuation { (done: CheckedContinuation<Void, Never>) in
      task.terminationHandler = { _ in done.resume() }
      do { try task.run() } catch { done.resume() }
    }
    guard let source = CGImageSourceCreateWithURL(file as CFURL, nil) else { return nil }
    return CGImageSourceCreateImageAtIndex(source, 0, nil)
  }

  /* A fresh render, for comparison only: what the page would look like if it were painted now. */
  func snapshot() async -> CGImage? {
    await withCheckedContinuation { done in
      web.takeSnapshot(with: nil) { image, _ in
        done.resume(returning: image?.cgImage(forProposedRect: nil, context: nil, hints: nil))
      }
    }
  }

  /* The share of the page's pixels that are not its commonest colour. */
  func ink(_ image: CGImage?, inWindow: Bool) -> Double {
    guard let image else { return -1 }
    let pointsWide = inWindow ? window.frame.width : web.bounds.width
    let scale = CGFloat(image.width) / pointsWide
    let top = inWindow ? (window.frame.height - window.contentLayoutRect.height) : 0
    let inset: CGFloat = 12
    let crop = CGRect(x: (frameRect.minX + inset) * scale, y: (top + frameRect.minY + inset) * scale, width: (frameRect.width - 2 * inset) * scale, height: (frameRect.height - 2 * inset) * scale).integral
    guard let part = image.cropping(to: crop) else { return -1 }
    let w = part.width, h = part.height
    var data = [UInt8](repeating: 0, count: w * h * 4)
    guard let g = CGContext(data: &data, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return -1 }
    g.draw(part, in: CGRect(x: 0, y: 0, width: w, height: h))
    var counts: [UInt32: Int] = [:]
    var i = 0
    while i < data.count {
      counts[(UInt32(data[i]) << 16) | (UInt32(data[i + 1]) << 8) | UInt32(data[i + 2]), default: 0] += 1
      i += 4
    }
    return 1 - Double(counts.values.max() ?? 0) / Double(w * h)
  }

  func at() async -> String {
    _ = await js("window.at = null; probe.tell({ probe: 'where' }); true")
    for _ in 0..<20 {
      await pause(50)
      if let top = await js("window.at && window.at.top") as? NSNumber { return "\(top)" }
    }
    return "?"
  }

  func say(_ line: String) {
    print(line)
    fflush(stdout)
    lines.append(line)
  }

  func runAll() async {
    let out = URL(fileURLWithPath: args[4])
    let rounds = args.count > 5 ? Int(args[5]) ?? 3 : 3
    try? FileManager.default.createDirectory(at: out, withIntermediateDirectories: true)
    var wrong: [String] = []
    for round in 1...rounds {
      for one in sequences(.plain) + sequences(.module) {
        guard await open(hostURL(one.page), until: "window.probeReady === true") else {
          wrong.append("\(one.name) round \(round): the module page never answered")
          continue
        }
        for step in one.steps {
          _ = await js(step.js + "; true")
          await pause(step.ms)
        }
        await pause(400)
        let drawnIn = await presented()
        let name = "\(one.name)-\(round)"
        if !visible { say("\(name): the window is not on screen as it is captured") }
        let before = ink(await capture(out, "\(name)-unscrolled"), inWindow: true)
        let rendered = ink(await snapshot(), inWindow: false)
        let topBefore = await at()
        _ = await js("probe.tell({ probe: 'by', top: 1 }); true")
        await pause(400)
        let scrolledIn = await presented()
        let after = ink(await capture(out, "\(name)-after-1px"), inWindow: true)
        /* Blank: the window shows under a quarter of what a fresh render of the same page draws. */
        let blank = { (x: Double) in x >= 0 && rendered > 0.05 && x < rendered * 0.25 }
        let verdict = blank(before) ? (blank(after) ? "BLANK" : "BLANK UNTIL SCROLLED") : "drawn"
        let meant = one.expect == .drawn ? "drawn" : "BLANK UNTIL SCROLLED"
        if before < 0 || verdict != meant {
          let said = one.expect == .drawn ? "not drawn before a scroll" : "the probe no longer sees the fault"
          wrong.append("\(one.name) round \(round) (\(one.why)): \(before < 0 ? "not captured" : "\(verdict), \(said)")")
        }
        say(String(format: "%@ round %d: %.2f%% inked unscrolled, %.2f%% after a 1px scroll, a fresh render %.2f%%, scrollTop %@: %@ (meant %@); presented in %d ms, %d ms after the scroll", one.name, round, before * 100, after * 100, rendered * 100, topBefore, verdict, meant, drawnIn, scrolledIn))
      }
    }
    say(wrong.isEmpty ? "Every page was as meant: the rule drawn before any scroll, the fault still seen." : "Not as meant:\n  " + wrong.joined(separator: "\n  "))
    try? lines.joined(separator: "\n").write(to: out.appendingPathComponent("results.txt"), atomically: true, encoding: .utf8)
    exit(wrong.isEmpty ? 0 : 1)
  }

  /* WebKit's processes left by an earlier run, which are not this run's to count. */
  var before: Set<Int32> = []

  /* CPU seconds and resident memory of this run's WebKit processes (and this one), by pid. */
  func processes() -> [Int32: (name: String, cpu: Double, rssKB: Int)] {
    let task = Process()
    let pipe = Pipe()
    task.executableURL = URL(fileURLWithPath: "/bin/ps")
    task.arguments = ["-A", "-o", "pid=,rss=,time=,command="]
    task.standardOutput = pipe
    try? task.run()
    let text = String(data: pipe.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8) ?? ""
    task.waitUntilExit()
    let me = ProcessInfo.processInfo.processIdentifier
    var found: [Int32: (name: String, cpu: Double, rssKB: Int)] = [:]
    for row in text.split(separator: "\n") {
      let cols = row.split(separator: " ", maxSplits: 3, omittingEmptySubsequences: true)
      guard cols.count == 4, let pid = Int32(cols[0]), let rss = Int(cols[1]), !before.contains(pid) else { continue }
      let command = String(cols[3])
      let name: String
      if pid == me { name = "app (UI process)" }
      else if command.contains("com.apple.WebKit.") { name = String(command.split(separator: " ")[0].split(separator: "/").last ?? "") }
      else { continue }
      var seconds = 0.0
      for part in cols[2].split(separator: ":") { seconds = seconds * 60 + (Double(part) ?? 0) }
      found[pid] = (name, seconds, rss)
    }
    return found
  }

  func cost() async {
    let out = URL(fileURLWithPath: args[4])
    let mode = args[5]
    let frames = Int(args[6]) ?? 12
    let seconds = args.count > 7 ? Int(args[7]) ?? 30 : 30
    try? FileManager.default.createDirectory(at: out, withIntermediateDirectories: true)
    var parts = URLComponents(string: args[2])!
    parts.queryItems = [URLQueryItem(name: "module", value: "\(args[3])?theme=dark"), URLQueryItem(name: "hide", value: mode), URLQueryItem(name: "n", value: mode == "none" ? "0" : "\(frames)")]
    guard await open(parts.url!, until: "window.costReady === true", tries: 600) else {
      say("cost \(mode): the pages never loaded")
      exit(1)
    }
    await pause(10_000)
    let first = processes()
    await pause(seconds * 1000)
    let last = processes()
    let n = mode == "none" ? 0 : frames
    /* By process name, over the processes alive at both readings: CPU over the idle time, memory at its end. */
    var byName: [String: (cpu: Double, rssKB: Int)] = [:]
    for (pid, now) in last {
      guard let then = first[pid] else { continue }
      let had = byName[now.name] ?? (0, 0)
      byName[now.name] = (had.cpu + (now.cpu - then.cpu) / Double(seconds) * 100, had.rssKB + now.rssKB)
    }
    var total = (cpu: 0.0, rss: 0)
    for name in byName.keys.sorted() {
      let one = byName[name]!
      total = (total.cpu + one.cpu, total.rss + one.rssKB)
      say(String(format: "cost %@ %d pages: %@ cpu %.2f%% rss %.0f MB", mode, n, name, one.cpu, Double(one.rssKB) / 1024))
    }
    say(String(format: "cost %@ %d pages: TOTAL cpu %.2f%% rss %.0f MB (idle %d s)", mode, n, total.cpu, Double(total.rss) / 1024, seconds))
    try? lines.joined(separator: "\n").write(to: out.appendingPathComponent("cost-\(mode)-\(UUID().uuidString.prefix(6)).txt"), atomically: true, encoding: .utf8)
    exit(0)
  }
}

let args = CommandLine.arguments
guard args.count >= 5 else {
  print("usage: probe <host url> <plain page url> <module page url> <out dir> [rounds]")
  print("       probe cost <cost page url> <module page url> <out dir> <opacity|visibility|none> <frames> [seconds]")
  exit(64)
}
MainActor.assumeIsolated {
  let app = NSApplication.shared
  app.setActivationPolicy(.regular)
  let probe = Probe(args: args)
  app.delegate = probe
  app.run()
}
