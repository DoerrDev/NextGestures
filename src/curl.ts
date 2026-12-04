export interface ParsedCurl {
  method: string
  url: string
  headers: { name: string; value: string }[]
  body: string
}

/** 按 shell 规则切词：支持单双引号、反斜杠 / ^ 续行 */
function tokenize(input: string): string[] {
  const text = input.replace(/\\\r?\n/g, ' ').replace(/\^\r?\n/g, ' ')
  const tokens: string[] = []
  let cur = ''
  let has = false
  let quote: '"' | "'" | null = null
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quote === "'") {
      if (c === "'") quote = null
      else cur += c
    } else if (quote === '"') {
      if (c === '"') quote = null
      else if (c === '\\' && i + 1 < text.length && '"\\$`'.includes(text[i + 1])) cur += text[++i]
      else cur += c
    } else if (c === "'" || c === '"') {
      quote = c
      has = true
    } else if (/\s/.test(c)) {
      if (has || cur) tokens.push(cur)
      cur = ''
      has = false
    } else if (c === '\\' && i + 1 < text.length) {
      cur += text[++i]
    } else {
      cur += c
    }
  }
  if (has || cur) tokens.push(cur)
  return tokens
}

/** 把常见的 curl 命令解析成请求定义；不是 curl 命令或没有网址时返回 null */
export function parseCurl(input: string): ParsedCurl | null {
  const tokens = tokenize(input.trim())
  if (tokens[0]?.toLowerCase().replace(/\.exe$/, '') !== 'curl') return null
  let method = ''
  let url = ''
  let getMode = false
  const headers: { name: string; value: string }[] = []
  const data: string[] = []
  const setHeader = (name: string, value: string) => {
    const i = headers.findIndex((h) => h.name.toLowerCase() === name.toLowerCase())
    if (i >= 0) headers[i] = { name, value }
    else headers.push({ name, value })
  }

  for (let i = 1; i < tokens.length; i++) {
    let tok = tokens[i]
    let inline: string | undefined
    const eq = tok.match(/^(--[a-z-]+)=(.*)$/s)
    if (eq) [, tok, inline] = eq
    else if (/^-[XHdAbu].+/.test(tok)) [inline, tok] = [tok.slice(2), tok.slice(0, 2)]
    const arg = () => inline ?? tokens[++i] ?? ''
    switch (tok) {
      case '-X': case '--request': method = arg().toUpperCase(); break
      case '-H': case '--header': {
        const h = arg()
        const k = h.indexOf(':')
        if (k > 0) setHeader(h.slice(0, k).trim(), h.slice(k + 1).trim())
        break
      }
      case '-d': case '--data': case '--data-raw': case '--data-binary': case '--data-ascii':
      case '--data-urlencode': data.push(arg()); break
      case '--json':
        data.push(arg())
        if (!headers.some((h) => h.name.toLowerCase() === 'content-type')) setHeader('Content-Type', 'application/json')
        break
      case '-u': case '--user': setHeader('Authorization', `Basic ${btoa(arg())}`); break
      case '-A': case '--user-agent': setHeader('User-Agent', arg()); break
      case '-b': case '--cookie': setHeader('Cookie', arg()); break
      case '-G': case '--get': getMode = true; break
      case '--url': url = arg(); break
      default:
        if (!tok.startsWith('-') && !url) url = tok
    }
  }
  if (!/^https?:\/\//i.test(url)) return null
  let body = data.join('&')
  if (getMode && body) {
    url += (url.includes('?') ? '&' : '?') + body
    body = ''
  }
  if (!method) method = body ? 'POST' : 'GET'
  if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) return null
  if (body && !headers.some((h) => h.name.toLowerCase() === 'content-type')) {
    setHeader('Content-Type', 'application/x-www-form-urlencoded')
  }
  return { method, url, headers, body }
}
