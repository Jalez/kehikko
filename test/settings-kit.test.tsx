import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'

import { ChoiceRow, NumberInSentence, NumberRow, Rows, SettingTrouble, SubSection, SwitchRow } from '../src/canvas/settingsKit.tsx'

/*
 * The one kit every settings page is built of (`src/canvas/settingsKit.tsx`): each row is a label and its line on the
 * left, its control on the right, tied together for a screen reader the same way whatever the control.
 */
const idOf = (html: string, attr: string) => html.match(new RegExp(`${attr}="([^"]+)"`))?.[1]

describe('the settings kit', () => {
  test('a switch row: the label names the switch, the line describes it, and its attributes reach the switch', () => {
    const html = renderToStaticMarkup(<SwitchRow label="Auto updates" description="Installs them when they come." checked onChange={() => {}} switchAttrs={{ 'data-testid': 'auto' }} attrs={{ 'data-target': 'auto', className: 'lit' }} />)
    const forId = idOf(html, 'for')!
    expect(html).toContain(`id="${forId}"`)
    expect(html).toMatch(new RegExp(`role="switch"[^>]*aria-describedby="${forId}-about"|aria-describedby="${forId}-about"[^>]*role="switch"`))
    expect(html).toContain(`id="${forId}-about"`)
    expect(html).toContain('data-testid="auto"')
    expect(html).toContain('data-target="auto"')
    expect(html).toMatch(/class="[^"]*py-3\.5[^"]*lit/)
  })

  test('a row with no line is described by nothing; disabled says so on the row and the control', () => {
    const html = renderToStaticMarkup(<SwitchRow label="Off" checked={false} disabled onChange={() => {}} />)
    expect(html).not.toContain('aria-describedby')
    expect(html).toContain('data-disabled="true"')
    expect(html).toContain('disabled=""')
  })

  test('a choice row lists its choices in order, the value picked', () => {
    const html = renderToStaticMarkup(<ChoiceRow label="Read" value="hour" choices={[{ value: 'off', said: 'Never' }, { value: 'hour', said: 'Every hour' }]} onChange={() => {}} name="how often" />)
    expect(html).toContain('aria-label="how often"')
    expect([...html.matchAll(/<option[^>]*>([^<]*)</g)].map((one) => one[1])).toEqual(['Never', 'Every hour'])
    expect(html).toMatch(/<option[^>]*value="hour"[^>]*selected|selected[^>]*value="hour"/)
  })

  test('a number row and a number in a sentence: bounds on the input, its unit, and the sentence as its name', () => {
    const row = renderToStaticMarkup(<NumberRow label="Wait" value={5} bounds={{ min: 1, max: 9 }} read={Number} onChange={() => {}} unit="min" inputAttrs={{ 'data-n': 'wait' }} />)
    expect(row).toContain('min="1"')
    expect(row).toContain('max="9"')
    expect(row).toContain('>min</span>')
    expect(row).toContain('data-n="wait"')
    const said = renderToStaticMarkup(<NumberInSentence before="At most" after="at once" about="One to nine." value={3} bounds={{ min: 1, max: 9 }} read={Number} onChange={() => {}} />)
    const labelled = idOf(said, 'aria-labelledby')!.split(' ')
    expect(labelled.every((id) => said.includes(`id="${id}"`))).toBe(true)
    expect(said).toContain('One to nine.')
  })

  test('a section, a box of rows and a trouble line', () => {
    const html = renderToStaticMarkup(
      <SubSection title="Sources" data-section="s">
        <Rows>
          <SettingTrouble>It could not be saved.</SettingTrouble>
        </Rows>
      </SubSection>,
    )
    expect(html).toContain('<h4')
    expect(html).toContain('data-section="s"')
    expect(html).toContain('role="alert"')
    expect(html).toContain('It could not be saved.')
  })
})
