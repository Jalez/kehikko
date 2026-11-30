/** The stand-in agent's page: one conversation alone (`?session=`), or the ones filed at the place it is told. */
import { applyTheme, connect } from 'kehikot-module-protocol/client'

const { id, name, origins } = (window as unknown as { __agent: { id: string; name: string; origins: string[] } }).__agent
const said = document.getElementById('said')!
const session = new URLSearchParams(location.search).get('session')
interface Place {
  epic: string | null
  parts: string[]
  kehikko: string | null
}
interface One {
  place: Place | null
  title: string
  session: string
  conversation: string | null
}
const NOWHERE: Place = { epic: null, parts: [], kehikko: null }
/** Its conversations, or null when its server did not answer: it is stopped, or this page is going away with the request out. */
const seen = async (): Promise<One[] | null> => {
  try {
    return (await (await fetch('./seen?page')).json()) as One[]
  } catch {
    return null
  }
}

if (session) {
  const theme = new URLSearchParams(location.search).get('theme')
  document.documentElement.classList.toggle('dark', theme ? theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches)
  void seen().then((all) => {
    if (!all) return void (said.textContent = `${name} is not answering.`)
    const one = all.find((each) => each.session === session || each.conversation === session)
    said.textContent = one ? `${name}: “${one.title}”, reading the project’s spaces…` : 'No such conversation here.'
    document.body.dataset.conversation = one ? (one.conversation ?? one.session) : ''
  })
} else {
  let at = NOWHERE
  const draw = async () => {
    const all = await seen()
    if (!all) return void (said.textContent = `${name} is not answering.`)
    const here = all.filter((one) => {
      const place = one.place ?? NOWHERE
      return place.epic === at.epic && place.kehikko === at.kehikko && place.parts.join() === at.parts.join()
    })
    said.textContent = here.length ? here.map((one) => one.title).join(', ') : 'No conversation at this place.'
    document.body.dataset.here = String(here.length)
  }
  const told = (context: { theme?: 'light' | 'dark'; epic?: string | null; parts?: { id: string }[]; kehikko?: { key?: string } | null }) => {
    if (context.theme) applyTheme(context.theme)
    at = { epic: context.epic ?? null, parts: (context.parts ?? []).map((one) => one.id), kehikko: context.kehikko?.key ?? null }
    void draw()
  }
  const connection = connect(id, { onHello: (context) => told(context as never), onContext: (context) => told(context as never), onOpened: ({ item }) => void (document.body.dataset.opened = item) }, { origins })
  connection.listen()
  setInterval(() => void draw(), 500)
}
