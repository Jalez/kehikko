import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { resolve } from 'node:path'

const [hostRoot, claudeRoot] = process.argv.slice(2).map(path => resolve(path))
const fromHost = createRequire(resolve(hostRoot, 'package.json'))
const fromClaude = createRequire(resolve(claudeRoot, 'package.json'))
const { chromium, webkit } = fromHost('playwright-core')
const browser = await (process.env.BROWSER === 'webkit' ? webkit : chromium).launch()
const id = '00000000-0000-4000-8000-000000000001'
const item = id + ':decision:q1'
const question = 'Which synthetic suite?'
const projectPath = '/synthetic/acceptance'
const place = { epic: 'work', parts: ['topic'], kehikko: { key: 'target' }, kehikkoName: 'Target',
  space: [{ id: 'work' }, { id: 'topic' }, { id: 'nested' }] }
const watch = '00000000-0000-4000-8000-000000000003'
const refusal = 'That conversation is not running here now.'
const servers = []

async function serve(root, dependencies, pages, plugins = []) {
  const { build } = await import(dependencies.resolve('vite'))
  const bundle = await build({
    root, configFile: false, envFile: false, publicDir: false, plugins,
    resolve: { alias: { '@': resolve(root, 'src') }, dedupe: ['react', 'react-dom'] },
    esbuild: { jsx: 'automatic' },
    build: { write: false, minify: false, rollupOptions: {
      input: Object.values(pages).map(page => resolve(root, page)),
    } },
  })
  const output = new Map(bundle.output.map(file => [file.fileName, file.type === 'chunk' ? file.code : file.source]))
  const media = { html: 'text/html', js: 'application/javascript', css: 'text/css' }
  const server = createServer((req, res) => {
    const path = new URL(req.url, 'http://localhost').pathname
    const name = Object.hasOwn(pages, path) ? pages[path] : path.slice(1)
    if (!output.has(name)) {
      res.writeHead(404).end()
      return
    }
    const type = media[name.split('.').at(-1)] ?? 'application/octet-stream'
    res.writeHead(200, { 'content-type': type }).end(output.get(name))
  })
  server.listen(0, '127.0.0.1')
  servers.push(server)
  await once(server, 'listening')
  return 'http://127.0.0.1:' + server.address().port
}

try {
  const tailwind = (await import(fromClaude.resolve('@tailwindcss/vite'))).default
  const host = await serve(hostRoot, fromHost, { '/fixture': 'acceptance-host.html' })
  const claude = await serve(claudeRoot, fromClaude, {
    '/receiver': 'acceptance-receiver.html', '/app': 'acceptance-claude.html',
  }, [tailwind()])
  const context = await browser.newContext()
  // Only serve the two scratch origins. No connection to a host, agent, or external service.
  const refused = []
  const mutations = []
  const opens = []
  const taskReads = []
  const errors = []
  let taskMode = null
  await context.route('**/*', route => {
    const url = new URL(route.request().url())
    if (url.origin !== host && url.origin !== claude) {
      refused.push(url.origin)
      return route.abort()
    }
    if (url.origin === host && url.pathname === '/host/kehikko-settings' && route.request().method() === 'GET') {
      return route.fulfill({ json: { settings: { primary: null, later: [] }, agents: [], primary: null, due: false } })
    }
    if (url.pathname === '/host/frame-code' || url.pathname === '/host/log') return route.fulfill({ json: {} })
    if (url.pathname.startsWith('/host/')) {
      mutations.push(url.pathname)
      return route.fulfill({ json: {} })
    }
    if (url.origin === claude && url.pathname === '/api/task' && route.request().method() === 'GET') {
      taskReads.push(Object.fromEntries(url.searchParams))
      return route.fulfill({ json: {
        ok: true, at: url.searchParams.get('session') === id && url.searchParams.get('projectPath') === projectPath
          ? { projectPath, place, session: id, questions: [{ id: item, text: question }],
              ...(taskMode === 'kept' ? { exact: true } : { watch, watchSession: id }) } : null,
      } })
    }
    if (url.pathname.startsWith('/api/')) {
      refused.push(url.pathname)
      return route.abort()
    }
    return route.continue()
  })
  await context.routeWebSocket('**/*', socket => {
    if (socket.url() !== claude.replace(/^http/, 'ws') + '/session') {
      refused.push(socket.url())
      return socket.close()
    }
    socket.onMessage(message => {
      const data = JSON.parse(String(message))
      if (Object.hasOwn(data, 'ticket')) {
        opens.push(data)
        const allowed = taskMode === 'kept'
          ? data.session === id && data.exact === true && !data.copy && !data.install
          : data.watch === watch && !('session' in data) && !data.install
        if (!allowed) {
          mutations.push('unexpected terminal open')
          return socket.close({ code: 4403, reason: 'Unexpected terminal open' })
        }
        if (taskMode === 'replaced') return socket.close({ code: 4403, reason: refusal })
        socket.send(JSON.stringify({ session: id, exists: true }))
        socket.send(Buffer.from('Synthetic screen\r\n' + question + '\r\n'))
      } else if (!Object.keys(data).every(key => key === 'r' || key === 'w')) {
        mutations.push('terminal input or command')
      }
    })
  })
  await context.addInitScript(() => {
    window.fixtureWire = []
    window.addEventListener('message', ({ data }) => {
      if (typeof data?.type === 'string' && data.type.startsWith('kehikot.')) window.fixtureWire.push(data)
      if (location.pathname === '/receiver' && data?.type === 'kehikot.opened') {
        parent.postMessage({ type: 'fixture.opened', place: new URLSearchParams(location.search).get('place') }, '*')
      }
      if (data?.type === 'fixture.opened') window.fixtureWire.push(data)
    })
  })

  async function fresh(query = '') {
    const page = await context.newPage()
    page.setDefaultTimeout(15_000)
    page.on('pageerror', error => errors.push(error.message))
    await page.goto(host + '/fixture?module=' + encodeURIComponent(claude) + query)
    await page.waitForFunction(() => window.fixtureWire.some(data => data.type === 'kehikot.ready'))
    return page
  }
  const action = (page, name) => page.getByRole('button', { name, exact: true })
  const receiver = (page, place) => page.frames().find(frame => frame.url().includes('/receiver?place=' + place))
  const opened = messages => messages.filter(data => data.type === 'kehikot.opened')

  {
    const page = await fresh()
    await action(page, 'Go to it').click()
    await page.waitForFunction(session => document.querySelector('#route').textContent === session, id)
    // Let the host's 300 ms post-navigation delay pass with the destination still unmounted.
    await page.waitForTimeout(500)
    assert.equal(receiver(page, 'target'), undefined)
    assert.equal(await page.evaluate(() => window.fixtureWire.some(data => data.type === 'kehikot.landed')), false)
    await action(page, 'Mount destination').click()
    await page.waitForFunction(() => window.fixtureWire.some(data => data.type === 'kehikot.landed'))
    const wire = await receiver(page, 'target').evaluate(() => window.fixtureWire)
    const hello = wire.find(data => data.type === 'kehikot.hello')
    assert.equal(hello.context.show.id, id)
    assert.equal(hello.context.show.subject, 'agent-session')
    assert.match(hello.context.show.at, /^inbox-/)
    assert.equal(opened(wire).length, 1)
    assert.equal(opened(wire)[0].item, item)
    assert.ok(opened(wire)[0].go)
    const landed = await page.evaluate(() => window.fixtureWire.find(data => data.type === 'kehikot.landed'))
    assert.equal(await page.evaluate(() => window.fixtureWire.some(data => data.type === 'fixture.opened' && data.place === 'source')), false)
    assert.equal(landed.go, opened(wire)[0].go)
    assert.equal(landed.item, item)
    assert.equal(landed.landed, 'question')
    await page.close()
    console.log('PASS delayed mount, exact show on first hello, and correlated landing')
  }

  {
    const page = await fresh()
    await action(page, 'Go to it').click()
    await page.waitForFunction(session => document.querySelector('#route').textContent === session, id)
    await page.waitForTimeout(500)
    await action(page, 'Replace question').click()
    await page.waitForFunction(() => document.querySelector('#route').textContent === '')
    const before = await page.evaluate(() => window.fixtureWire.filter(data => data.type === 'kehikot.ready').length)
    await action(page, 'Mount destination').click()
    await page.waitForFunction(count => window.fixtureWire.filter(data => data.type === 'kehikot.ready').length > count, before)
    await page.waitForTimeout(500)
    const wire = await receiver(page, 'target').evaluate(() => window.fixtureWire)
    assert.equal(wire.find(data => data.type === 'kehikot.hello').context.show?.id, undefined)
    assert.deepEqual(opened(wire), [])
    assert.equal(await page.evaluate(() => window.fixtureWire.some(data => data.type === 'kehikot.landed')), false)
    await page.close()
    console.log('PASS replaced Inbox target receives neither exact show nor opened')
  }

  {
    const page = await fresh('&missing')
    await action(page, 'Go to it').click()
    await page.waitForFunction(() => document.querySelector('#place').textContent === 'work/source')
    assert.match(await page.locator('#navigation').textContent(), /kehikko/i)
    await page.waitForTimeout(500)
    const wire = await receiver(page, 'source').evaluate(() => window.fixtureWire)
    assert.equal(wire.some(data => (data.context?.show ?? data.show)?.id), false)
    assert.deepEqual(opened(wire), [])
    assert.equal(receiver(page, 'target'), undefined)
    await page.close()
    console.log('PASS missing destination opens its space without routing into the source frame')
  }

  for (const mode of ['kept', 'watch', 'replaced']) {
    taskMode = mode
    const page = await fresh()
    const before = opens.length
    const readsBefore = taskReads.length
    await action(page, 'Open standalone task').click()
    const task = page.frameLocator('iframe[title="Standalone Claude task"]')
    if (mode === 'replaced') {
      await task.locator('[data-task-said]').filter({ hasText: refusal }).waitFor()
      assert.equal(await task.locator('[data-task-showing]').count(), 0)
      await page.waitForFunction(() => document.querySelector('#landing').textContent === 'none', null, { timeout: 25_000 })
    } else {
      await task.locator('[data-task-showing="' + id + '"] .xterm').waitFor()
      await page.waitForFunction(() => document.querySelector('#landing').textContent === 'question')
    }
    assert.ok(taskReads.length > readsBefore)
    for (const read of taskReads.slice(readsBefore)) assert.deepEqual(read, { session: id, projectPath })
    assert.equal(opens.length - before, 1)
    const request = opens[before]
    if (mode === 'kept') {
      assert.equal(request.session, id)
      assert.equal(request.projectPath, projectPath)
      assert.deepEqual(request.place, place)
      assert.equal(request.exact, true)
      assert.equal(Object.hasOwn(request, 'copy'), false)
    } else {
      assert.equal(request.watch, watch)
      for (const key of ['session', 'projectPath', 'place', 'copy', 'install']) {
        assert.equal(Object.hasOwn(request, key), false)
      }
    }
    await page.close()
    console.log('PASS Claude standalone ' + mode)
  }

  assert.deepEqual(mutations, [])
  assert.deepEqual(refused, [])
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
  await Promise.all(servers.map(server => new Promise(resolve => server.close(resolve))))
}
