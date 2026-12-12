// The benchmark's WKWebView: the engine the desktop app shows its page in, driven by `dev/perf/bench.mjs`
// (ENGINES=wkwebview) the way Playwright drives Chromium and WebKit. A window with one WKWebView, the benchmark's
// collector (`dev/perf/collector.js`) put on the page at document start as a WKUserScript, and one command per
// line on stdin, one JSON answer per line on stdout:
//
//   load <url>      navigate; answers when the navigation has committed
//   reload          the same page again; answers when committed
//   eval <json>     run the JSON string's code as the body of an async function; answers {"ok":true,"value":<its JSON>}
//   pid             this process's pid and its WebKit processes' (for CPU and memory)
//   quit
//
//   swiftc -O dev/perf/wk/perf.swift -o perf-wk -framework AppKit -framework WebKit
//   ./perf-wk dev/perf/collector.js
//
// CI only (.github/workflows/perf.yml, `perf-wkwebview`): it opens a window, so never on a person's machine.

import AppKit
import WebKit

final class Driver: NSObject, NSApplicationDelegate, WKNavigationDelegate {
  var window: NSWindow!
  var web: WKWebView!
  var committed: CheckedContinuation<Void, Never>?
  let collector: String

  init(collector: String) { self.collector = collector }

  func applicationDidFinishLaunching(_ note: Notification) {
    window = NSWindow(contentRect: NSRect(x: 60, y: 60, width: 1600, height: 1000), styleMask: [.titled, .resizable], backing: .buffered, defer: false)
    let config = WKWebViewConfiguration()
    config.userContentController.addUserScript(WKUserScript(source: collector, injectionTime: .atDocumentStart, forMainFrameOnly: true))
    web = WKWebView(frame: window.contentView!.bounds, configuration: config)
    web.autoresizingMask = [.width, .height]
    web.navigationDelegate = self
    window.contentView!.addSubview(web)
    window.makeKeyAndOrderFront(nil)
    NSApp.activate(ignoringOtherApps: true)
    Thread.detachNewThread { self.readCommands() }
  }

  func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
    committed?.resume()
    committed = nil
  }

  func answer(_ object: [String: Any]) {
    let data = (try? JSONSerialization.data(withJSONObject: object, options: [.fragmentsAllowed])) ?? Data("{\"ok\":false}".utf8)
    FileHandle.standardOutput.write(data)
    FileHandle.standardOutput.write(Data("\n".utf8))
  }

  func readCommands() {
    while let line = readLine(strippingNewline: true) {
      let semaphore = DispatchSemaphore(value: 0)
      Task { @MainActor in
        await self.run(line)
        semaphore.signal()
      }
      semaphore.wait()
    }
    exit(0)
  }

  @MainActor func run(_ line: String) async {
    let space = line.firstIndex(of: " ")
    let command = space.map { String(line[..<$0]) } ?? line
    let rest = space.map { String(line[line.index(after: $0)...]) } ?? ""
    switch command {
    case "load", "reload":
      await withCheckedContinuation { (done: CheckedContinuation<Void, Never>) in
        committed = done
        if command == "load", let url = URL(string: rest) { web.load(URLRequest(url: url)) } else { web.reload() }
      }
      answer(["ok": true])
    case "eval":
      /* The code comes as a JSON string, so it is one line with its own newlines inside. */
      guard let data = rest.data(using: .utf8), let code = (try? JSONSerialization.jsonObject(with: data, options: [.fragmentsAllowed])) as? String else {
        answer(["ok": false, "error": "eval takes a JSON string"])
        return
      }
      do {
        let value = try await web.callAsyncJavaScript("return JSON.stringify(await (async () => { \(code)\n })())", arguments: [:], in: nil, contentWorld: .page)
        answer(["ok": true, "value": (value as? String) ?? "null"])
      } catch {
        answer(["ok": false, "error": "\(error)"])
      }
    case "pid":
      answer(["ok": true, "pid": ProcessInfo.processInfo.processIdentifier])
    case "quit":
      exit(0)
    default:
      answer(["ok": false, "error": "unknown command \(command)"])
    }
  }
}

let args = CommandLine.arguments
guard args.count >= 2, let collector = try? String(contentsOfFile: args[1], encoding: .utf8) else {
  print("usage: perf-wk <collector.js>")
  exit(64)
}
MainActor.assumeIsolated {
  let app = NSApplication.shared
  app.setActivationPolicy(.regular)
  let driver = Driver(collector: collector)
  app.delegate = driver
  app.run()
}
