export const isMac = typeof navigator !== 'undefined' && navigator.platform.startsWith('Mac')

/** 配置使用跨平台键名，界面按当前系统显示修饰键。 */
export function keyLabel(key: string): string {
  if (!isMac) return key

  switch (key.trim().toLowerCase()) {
    case 'ctrl':
    case 'control':
    case 'lctrl':
    case 'rctrl':
      return 'Control'
    case 'alt':
    case 'menu':
    case 'opt':
    case 'option':
    case 'lalt':
    case 'ralt':
      return 'Option'
    case 'shift':
    case 'lshift':
    case 'rshift':
      return 'Shift'
    case 'win':
    case 'lwin':
    case 'rwin':
    case 'meta':
    case 'super':
    case 'cmd':
    case 'rcmd':
    case 'command':
      return 'Command'
    default:
      return key
  }
}
