/** 气泡模式下，AI 把每个备选版本包在 `<option title="…">…</option>` 里；其余文字是解释说明 */
export type Part =
  | { kind: "option"; title: string; text: string }
  | { kind: "note"; text: string };

const OPEN = /<option(?:\s+title\s*=\s*(?:"([^"]*)"|'([^']*)'))?\s*>/i;
const CLOSE = /<\/option\s*>/i;
/** 流式输出时末尾还没写完的 `<option …` / `</option` 片段，先不显示 */
const PARTIAL_TAG = /<(?:\/(?:o(?:p(?:t(?:i(?:o(?:n\s*)?)?)?)?)?)?|o(?:p(?:t(?:i(?:o(?:n(?:\s[^>]*)?)?)?)?)?)?)?$/i;

function dropPartialTag(text: string, streaming: boolean): string {
  return streaming ? text.replace(PARTIAL_TAG, "") : text;
}

/** 拆出各个版本和说明；回复里没有任何 `<option>` 时返回 null，按普通文本显示 */
export function parseChoices(raw: string, streaming: boolean): Part[] | null {
  const parts: Part[] = [];
  const note = (text: string) => {
    const trimmed = text.trim();
    if (trimmed) parts.push({ kind: "note", text: trimmed });
  };
  let rest = raw;
  let found = false;
  for (;;) {
    const open = OPEN.exec(rest);
    if (!open) {
      note(dropPartialTag(rest, streaming));
      break;
    }
    found = true;
    note(rest.slice(0, open.index));
    rest = rest.slice(open.index + open[0].length);
    const close = CLOSE.exec(rest);
    const body = close ? rest.slice(0, close.index) : dropPartialTag(rest, streaming);
    const text = body.trim();
    if (text || streaming) parts.push({ kind: "option", title: (open[1] ?? open[2] ?? "").trim(), text });
    if (!close) break;
    rest = rest.slice(close.index + close[0].length);
  }
  return found ? parts : null;
}

export function options(parts: Part[]): { title: string; text: string }[] {
  return parts.filter((part) => part.kind === "option");
}

/** 点击空白处“复制全部”时去掉标签，每个版本前保留它的标题 */
export function plainText(parts: Part[], label: (index: number) => string): string {
  let index = 0;
  return parts
    .map((part) => {
      if (part.kind === "note") return part.text;
      index++;
      return `${part.title || label(index)}\n${part.text}`;
    })
    .join("\n\n");
}
