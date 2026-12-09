/**
 * 自绘托盘菜单（Windows）。系统菜单没法换样式，这里用透明 WebView 画，配色和圆角都跟着皮肤的浮层令牌走。
 * 流程：右键托盘 → 后端发 tray-menu:open（带文字和状态）→ 这里渲染并量出尺寸 → tray_menu_show 定位并显示。
 * 失去焦点由后端隐藏窗口。
 */
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import appIcon from '../../src-tauri/icons/128x128.png'
import { initFloatSkin } from '../skins/float'
import './style.css'

initFloatSkin('tray')

interface Texts {
  settings: string
  pause: string
  screenshot: string
  record: string
  quit: string
  running: string
  paused: string
}

interface MenuState {
  paused: boolean
  version: string
  /** 菜单在光标上方展开（任务栏在底部时）还是下方 */
  above: boolean
  texts: Texts
}

const ICONS: Record<string, string> = {
  settings:
    '<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>',
  pause: '<rect x="14" y="4" width="4" height="16" rx="1"/><rect x="6" y="4" width="4" height="16" rx="1"/>',
  screenshot: '<path d="M6 2v14a2 2 0 0 0 2 2h14"/><path d="M18 22V8a2 2 0 0 0-2-2H2"/>',
  record:
    '<path d="m16 13 5.223 3.482a.5.5 0 0 0 .777-.416V7.87a.5.5 0 0 0-.752-.432L16 10.5"/><rect x="2" y="6" width="14" height="12" rx="2"/>',
  quit: '<path d="M12 2v10"/><path d="M18.4 6.6a9 9 0 1 1-12.77.04"/>',
}

const menu = document.getElementById('menu') as HTMLDivElement
let state: MenuState | null = null
let focused = -1

const items = () => Array.from(menu.querySelectorAll<HTMLButtonElement>('.tm-item'))

function escape(text: string) {
  return text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)
}

function item(id: string, label: string, extra = '') {
  const icon = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[id]}</svg>`
  const toggle = id === 'pause'
  const role = toggle ? `role="menuitemcheckbox" aria-checked="${state!.paused}"` : 'role="menuitem"'
  const cls = id === 'quit' ? 'tm-item tm-quit' : 'tm-item'
  return `<button class="${cls}" data-id="${id}" ${role} tabindex="-1">${icon}<span class="tm-label">${escape(label)}</span>${extra}</button>`
}

function render() {
  if (!state) return
  const t = state.texts
  menu.toggleAttribute('data-paused', state.paused)
  menu.innerHTML = `
    <div class="tm-head">
      <img class="tm-logo" src="${appIcon}" alt="" draggable="false">
      <div class="tm-title"><span class="tm-name">NextGestures</span><span class="tm-ver">v${escape(state.version)}</span></div>
      <span class="tm-status">${escape(state.paused ? t.paused : t.running)}</span>
    </div>
    <div class="tm-sep"></div>
    ${item('settings', t.settings)}
    ${item('pause', t.pause, '<i class="tm-switch"></i>')}
    <div class="tm-sep"></div>
    ${item('screenshot', t.screenshot)}
    ${item('record', t.record)}
    <div class="tm-sep"></div>
    ${item('quit', t.quit)}`
  setFocus(focused)
}

function setFocus(index: number) {
  const list = items()
  focused = list.length ? ((index % list.length) + list.length) % list.length : -1
  if (index < 0) focused = -1
  list.forEach((el, i) => el.classList.toggle('tm-focus', i === focused))
}

function pick(id: string) {
  void invoke('tray_menu_pick', { id }).catch((e) => console.error('托盘菜单操作失败', e))
}

menu.addEventListener('click', (event) => {
  const button = (event.target as Element).closest<HTMLButtonElement>('.tm-item')
  if (button?.dataset.id) pick(button.dataset.id)
})

menu.addEventListener('mousemove', (event) => {
  const button = (event.target as Element).closest<HTMLButtonElement>('.tm-item')
  if (button) setFocus(items().indexOf(button))
})

menu.addEventListener('mouseleave', () => setFocus(-1))

// 点到阴影留白处等于点在菜单外面
document.body.addEventListener('mousedown', (event) => {
  if (!menu.contains(event.target as Node)) void invoke('tray_menu_hide')
})

window.addEventListener('keydown', (event) => {
  const list = items()
  if (event.key === 'Escape') void invoke('tray_menu_hide')
  else if (event.key === 'ArrowDown') setFocus(focused < 0 ? 0 : focused + 1)
  else if (event.key === 'ArrowUp') setFocus(focused < 0 ? list.length - 1 : focused - 1)
  else if (event.key === 'Home') setFocus(0)
  else if (event.key === 'End') setFocus(list.length - 1)
  else if ((event.key === 'Enter' || event.key === ' ') && focused >= 0) {
    const id = list[focused]?.dataset.id
    if (id) pick(id)
  } else return
  event.preventDefault()
})

window.addEventListener('contextmenu', (event) => event.preventDefault())

async function open(next: MenuState) {
  state = next
  focused = -1
  menu.hidden = false
  menu.classList.remove('tm-in')
  menu.style.setProperty('--tm-origin', next.above ? 'bottom left' : 'top left')
  menu.style.setProperty('--tm-shift', next.above ? '4px' : '-4px')
  render()
  const rect = menu.getBoundingClientRect()
  const margin = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--tm-margin')) || 0
  await invoke('tray_menu_show', {
    width: Math.ceil(rect.width + margin * 2),
    height: Math.ceil(rect.height + margin * 2),
    margin,
  })
  // 重新触发入场动画
  void menu.offsetWidth
  menu.classList.add('tm-in')
}

void (async () => {
  await listen<MenuState>('tray-menu:open', (event) => {
    open(event.payload).catch((e) => console.error('打开托盘菜单失败', e))
  })
  await listen<boolean>('enabled:changed', (event) => {
    if (!state) return
    state = { ...state, paused: !event.payload }
    render()
  })
  await invoke('tray_menu_ready')
})().catch((e) => console.error('初始化托盘菜单失败', e))
