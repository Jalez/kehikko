/*
 * The benchmark's eyes inside the host's page (`dev/perf/bench.mjs`). Put on the page before any of its own
 * scripts run: by Playwright (`addInitScript`) in Chromium and WebKit, and by the WKWebView probe
 * (`dev/perf/wk/perf.swift`, a `WKUserScript` at document start), so every engine is measured by the same
 * code. Plain ES2019 in one function, no imports: it is read as text.
 *
 * It only observes. It never presses, never changes what the page does, and asks nothing of the network.
 * Everything lands on `window.__perf`, which the driver reads:
 *
 *   - `paint`: first paint and first contentful paint (Paint Timing), and LCP (Chromium; WebKit has none).
 *   - `canvas`: the first frame at least one container (`[data-module]`) is drawn, and the first frame
 *     `expect` of them are (`__perf.expect`, set by the driver; the canvas holds that many).
 *   - `greeted`: each module's first greeting, when the page tells the host (`tellStartup('greeted <id>')`
 *     in `src/app/useFrames.ts`): the moment the page knows the module's frame is ready. Read from the
 *     page's own POST to `/host/startup`, so it is the page's moment, not the host's.
 *   - `long`: long tasks over 50 ms (Long Tasks API, Chromium), and `gaps`: animation frames that came
 *     more than 50 ms after the one before — the same question asked in a way every engine answers, a
 *     frame the person waited for.
 *   - `events`: Event Timing entries over 16 ms (Chromium's INP inputs), and `inputs`: for every key and
 *     pointer press, the time from the event to the next frame after it was handled — input-to-next-paint
 *     measured by hand, in every engine.
 *   - `marks`: what the driver timed (`__perf.watch(name, test)`): the first frame `test()` is true.
 *   - `requests`: every request the page itself starts (fetch, XHR, EventSource), with its path and
 *     time — what polls at idle. A module's frame is another origin; its requests are counted by the driver.
 */
;(function perfCollector() {
  if (window.__perf) return
  /* Only the host's page: Playwright puts an init script in every frame too, and a collector's animation-frame
     loop in each module's frame kept every frame painting, which was then counted as the browser's idle cost.
     A frame that is measured on purpose (typing) sets `__perfInFrame` first. */
  if (window.top !== window && !window.__perfInFrame) return
  var now = function () {
    return performance.now()
  }
  var perf = {
    origin: performance.timeOrigin,
    expect: 0,
    paint: {},
    canvas: {},
    greeted: {},
    long: [],
    gaps: [],
    events: [],
    inputs: [],
    marks: {},
    watching: [],
    requests: [],
    errors: [],
  }
  window.__perf = perf

  var observe = function (type, take, extra) {
    try {
      var observer = new PerformanceObserver(function (list) {
        list.getEntries().forEach(take)
      })
      observer.observe(Object.assign({ type: type, buffered: true }, extra || {}))
    } catch (error) {
      perf.errors.push(type + ': ' + (error && error.message))
    }
  }
  observe('paint', function (entry) {
    perf.paint[entry.name] = Math.round(entry.startTime)
  })
  observe('largest-contentful-paint', function (entry) {
    perf.paint.lcp = Math.round(entry.startTime)
  })
  observe('longtask', function (entry) {
    perf.long.push({ at: Math.round(entry.startTime), ms: Math.round(entry.duration) })
  })
  observe(
    'event',
    function (entry) {
      perf.events.push({ name: entry.name, at: Math.round(entry.startTime), ms: Math.round(entry.duration), id: entry.interactionId || 0 })
    },
    { durationThreshold: 16 },
  )

  /* The page's own requests, and its greetings told to the host. */
  var path = function (url) {
    try {
      var at = new URL(String(url), location.href)
      return at.origin === location.origin ? at.pathname : at.origin + at.pathname
    } catch (error) {
      return String(url).split('?')[0]
    }
  }
  var nativeFetch = window.fetch
  window.fetch = function (input, init) {
    var url = typeof input === 'string' ? input : input && input.url
    var method = (init && init.method) || (input && input.method) || 'GET'
    var entry = { at: Math.round(now()), method: method, path: path(url) }
    /* A module's call through the page: which module and which method (never its parameters). */
    if (path(url) === '/host/call' && init && typeof init.body === 'string') {
      try {
        var call = JSON.parse(init.body)
        entry.path = '/host/call ' + call.module + ' ' + call.method
      } catch (error) {}
    }
    perf.requests.push(entry)
    if (path(url) === '/host/startup' && init && typeof init.body === 'string') {
      try {
        var step = JSON.parse(init.body).step
        var greeted = /^greeted (.+)$/.exec(step || '')
        if (greeted && perf.greeted[greeted[1]] === undefined) perf.greeted[greeted[1]] = Math.round(now())
      } catch (error) {}
    }
    return nativeFetch.apply(this, arguments)
  }
  var open = XMLHttpRequest.prototype.open
  XMLHttpRequest.prototype.open = function (method, url) {
    perf.requests.push({ at: Math.round(now()), method: method, path: path(url) })
    return open.apply(this, arguments)
  }
  if (window.EventSource) {
    var Native = window.EventSource
    window.EventSource = function (url, options) {
      perf.requests.push({ at: Math.round(now()), method: 'STREAM', path: path(url) })
      return new Native(url, options)
    }
    window.EventSource.prototype = Native.prototype
  }

  /* Input to the next frame after it was handled: the capture listener sees the event first, the
     frame after the page's own handlers ran is the one it waited for. */
  var pending = null
  /* After the frame is drawn: a task posted from the frame's rAF runs once that frame has rendered. */
  var afterRender = function (then) {
    var channel = new MessageChannel()
    channel.port1.onmessage = function () {
      then(now())
    }
    requestAnimationFrame(function () {
      var frameAt = now()
      channel.port2.postMessage(null)
      channel.frameAt = frameAt
    })
    return channel
  }
  var onInput = function (event) {
    var started = event.timeStamp || now()
    var kind = event.type
    var target = event.target && event.target.closest ? event.target.closest('[data-tour],[aria-label],button,[role]') : null
    var label = target ? target.getAttribute('data-tour') || target.getAttribute('aria-label') || target.tagName : ''
    pending = { kind: kind, label: label, at: Math.round(started), handled: null }
    var mine = pending
    setTimeout(function () {
      /* ms: to the next frame drawn after the page's handlers and their work ran. handlers: the event's
         own listeners (the window's bubble listener runs after the page's). toFrame: until the frame began
         (handlers, then whatever tasks ran); the rest is style, layout and paint. */
      var channel = afterRender(function (rendered) {
        perf.inputs.push({ kind: mine.kind, label: mine.label, at: mine.at, ms: Math.round(rendered - started), handlers: mine.handled === null ? null : Math.round(mine.handled - started), toFrame: Math.round(channel.frameAt - started) })
      })
    }, 0)
  }
  var onHandled = function () {
    if (pending && pending.handled === null) pending.handled = now()
  }
  ;['pointerdown', 'keydown'].forEach(function (type) {
    window.addEventListener(type, onInput, true)
    window.addEventListener(type, onHandled, false)
  })

  /* One animation-frame loop: frame gaps, the canvas, and whatever the driver is watching. */
  var last = 0
  var frame = function () {
    var t = now()
    if (last && t - last > 50 && document.visibilityState === 'visible') perf.gaps.push({ at: Math.round(last), ms: Math.round(t - last) })
    last = t
    var containers = document.querySelectorAll('[data-module]').length
    if (containers > 0 && perf.canvas.first === undefined) perf.canvas.first = Math.round(t)
    if (perf.expect > 0 && containers >= perf.expect && perf.canvas.all === undefined) perf.canvas.all = Math.round(t)
    for (var i = perf.watching.length - 1; i >= 0; i -= 1) {
      var one = perf.watching[i]
      var met = false
      try {
        met = !!one.test()
      } catch (error) {}
      if (met) {
        perf.marks[one.name] = Math.round(t)
        perf.watching.splice(i, 1)
      }
    }
    if (perf.paused) {
      last = 0
      paused = true
      return
    }
    requestAnimationFrame(frame)
  }
  var paused = false
  requestAnimationFrame(frame)

  /* The idle window measures the page's own CPU: the loop above is the benchmark's, so it stops. */
  perf.pause = function (on) {
    perf.paused = !!on
    if (!on && paused) {
      paused = false
      requestAnimationFrame(frame)
    }
  }

  /** Note the first frame `test()` holds, as `marks[name]`. */
  perf.watch = function (name, test) {
    delete perf.marks[name]
    perf.watching.push({ name: name, test: test })
  }
  /** The time of the last press the person (the driver) made, for timing what it led to. */
  perf.lastInput = function () {
    return pending ? pending.at : null
  }
})()
