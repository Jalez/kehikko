// A page that stays blank until it is scrolled, caught in the real engine. A WKWebView in an on-screen window — as
// the desktop app is — shows dev/visual/wk/host.html: one page's wrapper placed and sized by the host's own rule
// (src/host/frameBox.ts), with a long module page on another origin in it. After each sequence the WINDOW, as the
// window server composited it, is captured (`screencapture -l`; `takeSnapshot` renders afresh and would hide the
// fault), then the page is scrolled one pixel and captured again.
//
// The fault (Jalez/kehikko-journeys, wkwebview-probe): a frame sized to 0×0 while its container is off screen, with
// its page scrolled down, and sized back, is composited empty until the person scrolls. Every sequence here must be
// drawn before any scroll; the run fails on one that is not.
//
//   bun build dev/visual/wk/frames.ts --outdir dev/visual/wk/out
//   swiftc -O dev/visual/wk/probe.swift -o probe -framework AppKit -framework WebKit
//   ./probe <host url> <module url> <out dir> [rounds]
//
// CI only (.github/workflows/visual.yml, `frames-wkwebview`): it opens a window, so never on a person's machine.

import AppKit
import ImageIO
import WebKit

struct Step { let js: String; let ms: Int }
struct Sequence {
  let name: String
  let why: String
  let steps: [Step]
  /* What the module page is given in its query (module.html: `css=`). */
  var page: String = ""
}

func s(_ js: String, _ ms: Int = 0) -> Step { Step(js: js, ms: ms) }

/* The container's body as `rects.ts` measures it, and the page in it. */
let body = "{ x: 40, y: 60, width: 380, height: 600 }"
let shown = s("probe.place(\(body), true)", 600)
let scrolledDown = s("probe.tell({ probe: 'scroll', top: 2500 })", 300)
let away = s("probe.place(null, false)", 250)
let hiddenHere = s("probe.place(\(body), false)", 250)
let back = s("probe.place(\(body), true)")

let sequences: [Sequence] = [
  Sequence(name: "shown", why: "the control: a page placed and shown", steps: [shown]),
  Sequence(name: "scrolled-while-shown", why: "the control: a page placed, shown and scrolled down", steps: [shown, scrolledDown]),
  Sequence(name: "away-while-scrolled-back", why: "its container off screen (no rect) while the page is scrolled down, then back", steps: [shown, scrolledDown, away, back]),
  Sequence(name: "away-at-top-back", why: "the same at the top of the page", steps: [shown, away, back]),
  Sequence(name: "away-scroll-given-back-while-away", why: "the page's kept scroll given back while its container is off screen, then back", steps: [shown, away, s("probe.tell({ probe: 'scroll', top: 2500 })", 200), back]),
  Sequence(name: "kept-size-while-away", why: "the control: hidden at its size while away, then shown", steps: [shown, scrolledDown, hiddenHere, back]),
  Sequence(name: "never-measured-then-placed", why: "a page loaded before its container was measured, then placed and scrolled, away and back", steps: [s("probe.place(null, false)", 400), shown, scrolledDown, away, back]),
] + oneChangeAtATime()

/* Hiding a page scrolled down changes its visibility, its pointer-events and (by the old rule) its size at once.
   Each alone, the others left as they were: which one leaves it blank. A function, not a global: top-level
   globals here are set in order, and `sequences` reads this first. */
func oneChangeAtATime() -> [Sequence] {
  func set(_ props: String, _ ms: Int = 250) -> Step { s("probe.set({ \(props) })", ms) }
  func hiding(_ page: String, _ label: String) -> [Sequence] {
    let pre = page.isEmpty ? "" : "inner-"
    return [
      Sequence(name: "\(pre)only-hidden-shown", why: "visibility hidden and back, at its size (\(label))", steps: [shown, scrolledDown, set("visibility: 'hidden'"), set("visibility: 'visible'", 0)], page: page),
      Sequence(name: "\(pre)only-zero-back", why: "0×0 and back, visible throughout (\(label))", steps: [shown, scrolledDown, set("width: '0px', height: '0px'"), set("width: '380px', height: '600px'", 0)], page: page),
      Sequence(name: "\(pre)opacity-zero-back", why: "opacity 0 and back, at its size (\(label))", steps: [shown, scrolledDown, set("opacity: '0'"), set("opacity: ''", 0)], page: page),
      Sequence(name: "\(pre)off-screen-back", why: "moved out of the window by transform and back, at its size (\(label))", steps: [shown, scrolledDown, set("transform: 'translate(-20000px, 60px)'"), set("transform: 'translate(40px, 60px)'", 0)], page: page),
      Sequence(name: "\(pre)clipped-back", why: "clipped to nothing by clip-path and back, at its size (\(label))", steps: [shown, scrolledDown, set("clipPath: 'inset(50%)'"), set("clipPath: ''", 0)], page: page),
    ]
  }
  return [
    Sequence(name: "only-pointer-off-on", why: "pointer-events none and back, shown and at its size throughout", steps: [shown, scrolledDown, set("pointerEvents: 'none'"), set("pointerEvents: 'auto'", 0)]),
    Sequence(name: "inner-away-while-scrolled-back", why: "away while scrolled, back (the page scrolls an element)", steps: [shown, scrolledDown, away, back], page: "css=inner"),
  ] + hiding("", "the document scrolls") + hiding("css=inner", "the page scrolls an element")
}

/* The page's place in the window's content, in points. */
let frameRect = CGRect(x: 40, y: 60, width: 380, height: 600)

@MainActor
final class Probe: NSObject, NSApplicationDelegate, WKNavigationDelegate {
  let host: String
  let module: String
  let out: URL
  let rounds: Int
  var window: NSWindow!
  var web: WKWebView!
  var loaded: CheckedContinuation<Void, Never>?
  var lines: [String] = []

  init(host: String, module: String, out: URL, rounds: Int) {
    self.host = host
    self.module = module
    self.out = out
    self.rounds = rounds
  }

  func applicationDidFinishLaunching(_ note: Notification) {
    window = NSWindow(contentRect: NSRect(x: 120, y: 120, width: 520, height: 760), styleMask: [.titled], backing: .buffered, defer: false)
    window.title = "frames probe"
    web = WKWebView(frame: window.contentView!.bounds, configuration: WKWebViewConfiguration())
    web.autoresizingMask = [.width, .height]
    web.navigationDelegate = self
    window.contentView!.addSubview(web)
    window.makeKeyAndOrderFront(nil)
    NSApp.activate(ignoringOtherApps: true)
    Task { await self.runAll() }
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

  func load(_ page: String) async -> Bool {
    var parts = URLComponents(string: host)!
    parts.queryItems = [URLQueryItem(name: "module", value: page.isEmpty ? module : "\(module)?\(page)")]
    await withCheckedContinuation { (done: CheckedContinuation<Void, Never>) in
      loaded = done
      web.load(URLRequest(url: parts.url!))
    }
    for _ in 0..<100 {
      if (await js("window.probeReady === true")) as? Bool == true { return true }
      await pause(100)
    }
    return false
  }

  /* What the window server has for the window now: `screencapture -l`, no shadow, no sound. */
  func capture(_ name: String) async -> CGImage? {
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
    try? FileManager.default.createDirectory(at: out, withIntermediateDirectories: true)
    var wrong: [String] = []
    for round in 1...rounds {
      for one in sequences {
        guard await load(one.page) else {
          wrong.append("\(one.name) round \(round): the module page never answered")
          continue
        }
        for step in one.steps {
          _ = await js(step.js + "; true")
          await pause(step.ms)
        }
        await pause(400)
        let name = "\(one.name)-\(round)"
        let before = ink(await capture("\(name)-unscrolled"), inWindow: true)
        let rendered = ink(await snapshot(), inWindow: false)
        let topBefore = await at()
        _ = await js("probe.tell({ probe: 'by', top: 1 }); true")
        await pause(400)
        let after = ink(await capture("\(name)-after-1px"), inWindow: true)
        /* Blank: the window shows under a quarter of what a fresh render of the same page draws. */
        let blank = { (x: Double) in x >= 0 && rendered > 0.05 && x < rendered * 0.25 }
        let verdict = blank(before) ? (blank(after) ? "BLANK" : "BLANK UNTIL SCROLLED") : "drawn"
        if verdict != "drawn" || before < 0 { wrong.append("\(one.name) round \(round) (\(one.why)): \(before < 0 ? "not captured" : verdict)") }
        say(String(format: "%@ round %d: %.2f%% inked unscrolled, %.2f%% after a 1px scroll, a fresh render %.2f%%, scrollTop %@: %@", one.name, round, before * 100, after * 100, rendered * 100, topBefore, verdict))
      }
    }
    say(wrong.isEmpty ? "Every page was drawn before any scroll." : "Not drawn before a scroll:\n  " + wrong.joined(separator: "\n  "))
    try? lines.joined(separator: "\n").write(to: out.appendingPathComponent("results.txt"), atomically: true, encoding: .utf8)
    exit(wrong.isEmpty ? 0 : 1)
  }
}

let args = CommandLine.arguments
guard args.count >= 4 else {
  print("usage: probe <host url> <module url> <out dir> [rounds]")
  exit(64)
}
MainActor.assumeIsolated {
  let app = NSApplication.shared
  app.setActivationPolicy(.regular)
  let probe = Probe(host: args[1], module: args[2], out: URL(fileURLWithPath: args[3]), rounds: args.count > 4 ? Int(args[4]) ?? 3 : 3)
  app.delegate = probe
  app.run()
}
