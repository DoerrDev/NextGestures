// Render only text nodes and fixed elements. Model output cannot load images,
// inject HTML or navigate the floating webview.
function inline(parent: HTMLElement, line: string) {
  let offset = 0;
  for (const match of line.matchAll(/\*\*([^*\n]+)\*\*|`([^`\n]+)`/g)) {
    parent.append(line.slice(offset, match.index));
    const el = document.createElement(match[1] ? "strong" : "code");
    el.textContent = match[1] ?? match[2];
    parent.append(el);
    offset = match.index! + match[0].length;
  }
  parent.append(line.slice(offset));
}

export function renderAnswer(target: HTMLElement, text: string) {
  // Avoid constructing huge node trees for long code dumps.
  if (text.length > 64000) {
    target.textContent = text;
    return;
  }
  const content = document.createDocumentFragment();
  let code: string[] | undefined;
  function flushCode() {
    const pre = document.createElement("pre");
    pre.textContent = code!.join("\n");
    content.append(pre);
    code = undefined;
  }
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*```/.test(line)) {
      if (code) flushCode();
      else code = [];
      continue;
    }
    if (code) { code.push(line); continue; }
    if (!line.trim()) continue;
    const heading = /^#{1,6}\s+(.+)/.exec(line);
    const item = /^\s*[-*+]\s+(.+)/.exec(line);
    const el = document.createElement(heading ? "h3" : "p");
    if (item) el.className = "ai-bullet";
    inline(el, heading?.[1] ?? item?.[1] ?? line);
    content.append(el);
  }
  if (code) flushCode();
  target.replaceChildren(content);
}
