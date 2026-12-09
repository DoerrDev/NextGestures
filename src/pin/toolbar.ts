import { invoke } from '@tauri-apps/api/core'
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow'
import { Toolbar, type ToolbarState } from '../toolbar/Toolbar'
import { initLang } from '../langInit'
import './style.css'
import { initFloatSkin } from '../skins/float'

initFloatSkin('toolbar')

const host = document.querySelector<HTMLElement>('#toolbar')!
let pinId: number | undefined
const toolbar = new Toolbar(host, {
  mode: 'pin',
  onCommand: command => {
    if (pinId !== undefined) void invoke('toolbar_command', { pinId, command }).catch(console.error)
  },
})

async function run() {
  await getCurrentWebviewWindow().listen<{ id: number; state: ToolbarState; scale: number }>('toolbar:state', ({ payload }) => {
    pinId = payload.id
    host.style.transform = 'scale(' + payload.scale + ')'
    toolbar.update(payload.state)
  })
  await invoke('toolbar_ready')
}

void initLang().then(run).catch(console.error)
