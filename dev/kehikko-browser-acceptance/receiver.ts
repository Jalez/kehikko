import { connect } from 'kehikot-module-protocol/client'

const page = connect('kehikot.claude', {
  onHello() { page.ready() },
  onOpened(opened) {
    opened.land('question')
  },
})
void page
