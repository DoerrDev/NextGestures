import { createContext } from 'react'
import { newId, type LuaScript, type Settings } from '../api'
import { t } from '../i18n'

export const LuaContext = createContext<{ enabled: boolean; scripts: LuaScript[]; enable: () => Promise<LuaScript[]> }>({
  enabled: false, scripts: [], enable: async () => [],
})

export function withPresets(settings: Settings): Settings {
  if (!settings.lua_enabled || settings.lua_scripts?.length) return settings
  const scripts = [
    [t('luaJson'), 'return ng.json_pretty(text)'],
    [t('luaTime'), 'return ng.timestamp(tonumber(text))'],
    [t('luaUpper'), 'return string.upper(text)'],
    [t('luaLink'), 'local host = text:match("^https?://([^/]+)") or text\nreturn "[" .. host .. "](" .. text .. ")"'],
    [t('luaUnique'), `local seen, lines = {}, {}
for line in text:gmatch("[^\\r\\n]+") do
    if not seen[line] then
        table.insert(lines, line)
        seen[line] = true
    end
end
return table.concat(lines, "\\n")`],
    [t('luaUrl'), `return (text:gsub("([^%w%-_%.~])", function(c)
    return string.format("%%%02X", string.byte(c))
end))`],
  ]
  return { ...settings, lua_scripts: scripts.map(([name, body]) => ({
    id: newId(), name, code: 'local text = ng.selection()\n' + body,
  })) }
}
