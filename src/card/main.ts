import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { type Bounds, type Side, height, pinAbove, place, width } from "./placement";
import { initLang } from "../langInit";
import { t } from "../i18n";
import { type Part, options, parseChoices, plainText } from "./choices";
import { manualStream } from "./manualStream";
import "./style.css";

declare global {
  interface Window {
    __nextGesturesCardSession: number;
  }
}

type Kind = "result" | "tutor" | "info" | "error" | "input";

interface InitialState {
  kind: Kind;
  title: string;
  text: string;
  estimate?: string;
  streaming: boolean;
  anchor: Bounds;
  work: Bounds;
  scale: number;
  cursor: [number, number];
  /** 把 `<option>` 显示成可单独粘贴的版本（仅气泡模式） */
  choices?: boolean;
  translation: boolean;
  polish: boolean;
}

interface Completion {
  kind: Kind;
  text: string;
}

function element(id: string): HTMLElement {
  const node = document.getElementById(id);
  if (!node) throw new Error("Missing card element: " + id);
  return node;
}

const card = element("card");
const heading = element("heading");
const title = element("title");
const hint = element("hint");
const pulse = element("pulse");
const body = element("text");
const viewport = element("viewport");
const skeleton = element("skeleton");
const thumb = element("scroll-thumb");
const measure = document.createElement("div");
measure.className = "measure";
document.body.append(measure);

const session = window.__nextGesturesCardSession;
const native = getCurrentWindow();
let state: InitialState;
let failed = false;
let copied = false;
let copiedTimer: number | undefined;
let notice: string | undefined;
/** 当前显示的版本和说明；没有 `<option>` 时为 null */
let parts: Part[] | null = null;
let side: Side | undefined;
let pinnedTop: number | undefined;
let lastHeight = 0;
let lastRect = "";
let scrollFollowing = true;
let renderPending = false;

const LINE_HEIGHT = 20;
const PADDING_X = 32;
const TITLED_CHROME = 45;
const BARE_CHROME = 20;
const normalize = (text: string) => text.replace(/\r\n?/g, "\n");
/** 只有 Windows 能拦截数字键（macOS 的全局监听只能旁听，吞不掉按键） */
const digitKeys = !/Mac/i.test(navigator.platform);
const label = (n: number) => t("cardOption", { n });
const parse = (text: string) =>
  state.choices && state.kind === "result" ? parseChoices(text, state.streaming) : null;
const hasChoices = () => !!parts && options(parts).length > 0;
const canCopy = () => !state.streaming && !failed &&
  (state.kind === "result" || state.kind === "tutor") && state.text.trim().length > 0;

function updateTitle() {
  heading.hidden = state.kind === "info";
  heading.classList.toggle("error", !copied && (failed || state.kind === "error"));
  heading.classList.toggle("copied", copied);
  hint.hidden = copied || !canCopy();
  pulse.hidden = !state.streaming;
  hint.textContent = " · " + t(!hasChoices() ? "cardClickCopy" : digitKeys ? "cardClickPasteKeys" : "cardClickPaste");
  title.textContent = copied ? notice ?? t("cardCopied") : failed ? t("cardError") : {
    info: "",
    input: state.title,
    error: state.title && !state.estimate ? state.title : t("cardError"),
    result: state.title || t("cardResult"),
    tutor: t("cardTutor"),
  }[state.kind];
  card.classList.toggle("actionable", !state.streaming);
}

/** 写入正文；有版本时每个版本一块（数字、标题、正文），说明文字单独成段 */
function fill(target: HTMLElement, text: string, structure: Part[] | null) {
  if (!structure) {
    target.textContent = text;
    return;
  }
  let n = 0;
  target.replaceChildren(...structure.map((part) => {
    const node = document.createElement("div");
    if (part.kind === "note") {
      node.className = n ? "choice-note after" : "choice-note";
      node.textContent = part.text;
      return node;
    }
    n++;
    node.className = "choice";
    node.dataset.index = String(n - 1);
    const key = document.createElement("span");
    key.className = "choice-key";
    key.textContent = n <= 9 ? String(n) : "";
    const name = document.createElement("div");
    name.className = "choice-label";
    name.textContent = part.title || label(n);
    const content = document.createElement("div");
    content.className = "choice-text";
    content.textContent = part.text;
    node.append(key, name, content);
    return node;
  }));
}

function measuredHeight(text: string, w: number, structure: Part[] | null = null): number {
  measure.style.width = w + "px";
  fill(measure, text, structure);
  return measure.scrollHeight;
}

function scrollbar() {
  const max = viewport.scrollHeight - viewport.clientHeight;
  thumb.hidden = max <= 1;
  if (!thumb.hidden) {
    const track = viewport.clientHeight;
    const h = Math.min(track, Math.max(16, track * track / viewport.scrollHeight));
    thumb.style.height = h + "px";
    thumb.style.top = viewport.offsetTop + (track - h) * viewport.scrollTop / max + "px";
  }
}

function render() {
  const { anchor, work, cursor, scale } = state;
  const toDesktop = (css: number) => Math.round(scale * css);
  const chrome = state.kind === "info" ? BARE_CHROME : TITLED_CHROME;
  const text = normalize(state.text);
  const estimate = normalize(state.estimate ?? "");
  const loading = state.streaming && text.trim().length === 0;
  parts = loading ? null : parse(text);
  const maxText = Math.max(1, Math.min(370, width(work) / scale - PADDING_X - 16));
  const minText = Math.min(160, maxText);
  const maxHeight = Math.floor(height(work) * .6);
  const minHeight = toDesktop(2 * LINE_HEIGHT + chrome);
  const gap = toDesktop(8);

  measure.style.width = "max-content";
  if (loading) measure.textContent = estimate;
  else fill(measure, text, parts);
  const wantedWidth = Math.max(minText, Math.min(maxText, measure.getBoundingClientRect().width));
  const naturalHeight = (textWidth: number) => {
    const content = measuredHeight(text, textWidth, parts);
    const expected = measuredHeight(estimate, textWidth);
    const skeletonHeight = Math.min(3 * LINE_HEIGHT, Math.max(LINE_HEIGHT, expected));
    const requested = toDesktop((loading ? skeletonHeight : content) + chrome);
    return Math.min(maxHeight, state.streaming ? Math.max(lastHeight, requested) : requested);
  };
  const fullWidth = toDesktop(wantedWidth + PADDING_X);
  const fullHeight = naturalHeight(wantedWidth);
  const expectedHeight = Math.min(maxHeight, toDesktop(measuredHeight(estimate, wantedWidth) + chrome));
  const preferred = side ?? place(anchor, work, fullWidth, Math.max(fullHeight, expectedHeight),
    gap, undefined, minHeight, cursor).side;
  let placed = place(anchor, work, fullWidth, fullHeight, gap, preferred, minHeight, cursor);
  if (width(placed.rect) < toDesktop(minText + PADDING_X)) {
    placed = place(anchor, work, fullWidth, fullHeight, gap, "overlay", minHeight, cursor);
  }
  const measuredWidth = width(placed.rect);
  placed = place(anchor, work, measuredWidth, naturalHeight(Math.max(1, measuredWidth / scale - PADDING_X)),
    gap, placed.side, minHeight, cursor);
  const rect = pinAbove(placed.rect, placed.side, side, pinnedTop, anchor.top - gap);
  side = placed.side;
  pinnedTop = side === "above" ? rect.top : undefined;
  lastHeight = height(rect);

  updateTitle();
  card.classList.toggle("bare", state.kind === "info");
  card.style.width = width(rect) / scale + "px";
  card.style.height = height(rect) / scale + "px";
  body.hidden = loading;
  fill(body, text, parts);
  skeleton.hidden = !loading;
  if (loading) {
    const lines = Math.min(3, Math.max(1, Math.floor((height(rect) / scale - chrome) / LINE_HEIGHT)));
    skeleton.replaceChildren(...Array.from({ length: lines }, (_, i) => {
      const line = document.createElement("div");
      line.className = "skeleton-line";
      line.style.width = lines === 1 ? "70%" : i === lines - 1 ? "62%" : "100%";
      return line;
    }));
  }
  card.hidden = false;
  if (scrollFollowing) viewport.scrollTop = viewport.scrollHeight;
  scrollbar();

  const serialized = JSON.stringify(rect);
  if (lastRect !== serialized) {
    lastRect = serialized;
    void invoke("card_set_rect", { session, rect }).catch(console.error);
  }
}

function queueRender() {
  if (renderPending) return;
  renderPending = true;
  window.requestAnimationFrame(() => {
    renderPending = false;
    render();
  });
}

function click(event: MouseEvent) {
  if (state.streaming) return;
  if (!canCopy()) {
    void invoke("card_close", { session }).catch(console.error);
    return;
  }
  // 点版本：粘贴回原窗口并关闭（Ctrl/Cmd+点击只复制）；点说明、标题或空白处：复制全部
  const choice = (event.target as Element).closest<HTMLElement>(".choice");
  const picked = choice && parts ? options(parts)[Number(choice.dataset.index)] : undefined;
  if (picked?.text) {
    const command = event.ctrlKey || event.metaKey ? "card_copy" : "card_paste";
    void invoke(command, { session, text: picked.text }).catch(console.error);
  } else {
    const text = parts ? plainText(parts, label) : state.text.trim();
    void invoke("card_copy", { session, text }).catch(console.error);
  }
}

function flash(message: string | undefined, ms: number) {
  copied = true;
  notice = message;
  window.clearTimeout(copiedTimer);
  updateTitle();
  copiedTimer = window.setTimeout(() => {
    copied = false;
    updateTitle();
  }, ms);
}

function inputCard(name: string, translation: boolean, polish: boolean) {
  card.className = "manual";
  card.hidden = false;
  card.innerHTML = `<header data-tauri-drag-region><strong></strong><button>×</button></header>
    <div class="composer"><textarea></textarea><footer><small></small><button></button></footer></div>
    <div class="result-bar"><span></span><button></button></div>
    <section role="status"></section>`;
  const input = card.querySelector("textarea")!;
  const result = card.querySelector("section")!;
  const [close, send, copy] = Array.from(card.querySelectorAll("button"));
  const copyLabel = t(polish ? "aiCopyPolish" : translation ? "aiCopyTranslation" : "aiCopyResult");
  const submitLabel = t(polish ? "aiPolishNow" : translation ? "aiTranslateNow" : "aiSubmit");
  const notes = document.createElement("details");
  const summary = document.createElement("summary");
  const explanation = document.createElement("div");
  summary.textContent = t("cardTutor");
  notes.append(summary, explanation);
  notes.hidden = true;
  if (polish) card.append(notes);
  card.querySelector("small")!.textContent = t("aiInputKeys");
  card.querySelector(".result-bar span")!.textContent = t(polish ? "aiPolished" : translation ? "aiTranslated" : "cardResult");
  card.querySelector("strong")!.textContent = name;
  close.title = t("close");
  close.onclick = () => void invoke("card_close", { session });
  input.placeholder = t("aiInputHint");
  input.setAttribute("aria-label", name);
  input.focus();
  send.textContent = submitLabel;
  copy.textContent = copyLabel;
  copy.disabled = send.disabled = true;
  const stream = manualStream(raw => {
    const body = polish ? raw.split(/^[ \t]*<notes>[ \t]*\r?$/m, 1)[0] : raw;
    const parsed = parseChoices(body, true);
    result.textContent = parsed ? plainText(parsed, label) : body;
  });
  function finish(text: string, error = false) {
    stream.finish();
    input.readOnly = false;
    send.disabled = !input.value.trim();
    send.textContent = submitLabel;
    const parsed = error ? null : parseChoices(text, false);
    result.textContent = parsed ? plainText(parsed, label) : text;
    result.classList.toggle("error", error);
    copy.disabled = error || !result.textContent.trim();
    input.focus();
  }
  input.oninput = () => { send.disabled = stream.pending || !input.value.trim(); };
  send.onclick = () => {
    if (!stream.begin(input.value)) return;
    input.readOnly = send.disabled = copy.disabled = true;
    send.textContent = "…";
    window.clearTimeout(copiedTimer);
    copy.textContent = copyLabel;
    result.classList.remove("error");
    result.textContent = "";
    notes.hidden = true;
    notes.open = false;
    explanation.textContent = "";
    void invoke("card_submit", { session, text: input.value }).catch(e => finish(String(e), true));
  };
  input.onkeydown = e => {
    if (e.isComposing || e.keyCode === 229 || e.key !== "Enter" || e.shiftKey) return;
    e.preventDefault();
    if (!e.repeat) send.click();
  };
  copy.onclick = () => void invoke("card_copy", { session, text: result.textContent });
  return {
    finish,
    append: stream.append,
    showNotes(text: string) {
      explanation.textContent = text;
      notes.hidden = !text;
    },
    copied(ok: boolean) {
      copy.textContent = t(ok ? "cardCopied" : "cardPasteError");
      window.clearTimeout(copiedTimer);
      copiedTimer = window.setTimeout(() => { copy.textContent = copyLabel; }, 1600);
    },
  };
}

async function start() {
  let manual: ReturnType<typeof inputCard> | undefined;
  await Promise.all([
    native.listen<InitialState>("card:open", ({ payload }) => {
      if (payload.kind === "input") {
        manual = inputCard(payload.title, payload.translation, payload.polish);
        return;
      }
      state = payload;
      render();
    }),
    native.listen<string>("card:notes", ({ payload }) => manual?.showNotes(payload)),
    native.listen<string>("card:append", ({ payload }) => {
      if (manual) return manual.append(payload);
      state.text += payload;
      queueRender();
    }),
    native.listen<Completion>("card:finish", ({ payload }) => {
      if (manual) return manual.finish(payload.text);
      state = { ...state, ...payload, streaming: false };
      const finished = parse(normalize(state.text));
      const choices = finished ? options(finished).map((option) => option.text).filter(Boolean) : [];
      if (choices.length) void invoke("card_choices", { session, choices }).catch(console.error);
      queueRender();
    }),
    native.listen<string>("card:fail", ({ payload }) => {
      if (manual) return manual.finish(payload, true);
      failed = true;
      state.streaming = false;
      state.text = state.text.trim() ? state.text + "\n\n⚠ " + payload : payload;
      queueRender();
    }),
    native.listen<number>("card:wheel", ({ payload }) => {
      viewport.scrollTop -= payload * LINE_HEIGHT * 3 / 120;
    }),
    native.listen("card:copied", () => manual ? manual.copied(true) : flash(undefined, 1400)),
    native.listen("card:copy-error", () => manual?.copied(false)),
    native.listen<boolean>("card:paste-failed", ({ payload }) =>
      flash(t(payload ? "cardPasteFailed" : "cardPasteError"), 2500)),
  ]);
  viewport.addEventListener("scroll", () => {
    scrollFollowing = viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop <= 2;
    scrollbar();
  });
  card.addEventListener("click", event => { if (!manual) click(event); });
  window.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !event.isComposing) void invoke("card_close", { session }).catch(console.error);
  });
  await invoke("card_ready", { session });
}

void initLang().then(start).catch(console.error);
