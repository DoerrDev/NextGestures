import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { type Bounds, type Side, height, pinAbove, place, width } from "./placement";
import { initLang } from "../langInit";
import { t } from "../i18n";
import "./style.css";

declare global {
  interface Window {
    __nextGesturesCardSession: number;
  }
}

type Kind = "result" | "tutor" | "info" | "error";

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
const canCopy = () => !state.streaming && !failed &&
  (state.kind === "result" || state.kind === "tutor") && state.text.trim().length > 0;

function updateTitle() {
  heading.hidden = state.kind === "info";
  heading.classList.toggle("error", !copied && (failed || state.kind === "error"));
  heading.classList.toggle("copied", copied);
  hint.hidden = copied || !canCopy();
  pulse.hidden = !state.streaming;
  hint.textContent = " · " + t("cardClickCopy");
  title.textContent = copied ? t("cardCopied") : failed ? t("cardError") : {
    info: "",
    error: state.title && !state.estimate ? state.title : t("cardError"),
    result: state.title || t("cardResult"),
    tutor: t("cardTutor"),
  }[state.kind];
  card.classList.toggle("actionable", !state.streaming);
}

function measuredHeight(text: string, w: number): number {
  measure.style.width = w + "px";
  measure.textContent = text;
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
  const maxText = Math.max(1, Math.min(370, width(work) / scale - PADDING_X - 16));
  const minText = Math.min(160, maxText);
  const maxHeight = Math.floor(height(work) * .6);
  const minHeight = toDesktop(2 * LINE_HEIGHT + chrome);
  const gap = toDesktop(8);

  measure.style.width = "max-content";
  measure.textContent = loading ? estimate : text;
  const wantedWidth = Math.max(minText, Math.min(maxText, measure.getBoundingClientRect().width));
  const naturalHeight = (textWidth: number) => {
    const content = measuredHeight(text, textWidth);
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
  body.textContent = text;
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

function click() {
  if (state.streaming) return;
  if (canCopy()) {
    void invoke("card_copy", { session, text: state.text.trim() }).catch(console.error);
  } else {
    void invoke("card_close", { session }).catch(console.error);
  }
}

async function start() {
  await Promise.all([
    native.listen<InitialState>("card:open", ({ payload }) => {
      state = payload;
      render();
    }),
    native.listen<string>("card:append", ({ payload }) => {
      state.text += payload;
      queueRender();
    }),
    native.listen<Completion>("card:finish", ({ payload }) => {
      state = { ...state, ...payload, streaming: false };
      queueRender();
    }),
    native.listen<string>("card:fail", ({ payload }) => {
      failed = true;
      state.streaming = false;
      state.text = state.text.trim() ? state.text + "\n\n⚠ " + payload : payload;
      queueRender();
    }),
    native.listen<number>("card:wheel", ({ payload }) => {
      viewport.scrollTop -= payload * LINE_HEIGHT * 3 / 120;
    }),
    native.listen("card:copied", () => {
      copied = true;
      window.clearTimeout(copiedTimer);
      updateTitle();
      copiedTimer = window.setTimeout(() => {
        copied = false;
        updateTitle();
      }, 1400);
    }),
  ]);
  viewport.addEventListener("scroll", () => {
    scrollFollowing = viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop <= 2;
    scrollbar();
  });
  card.addEventListener("click", click);
  window.addEventListener("keydown", (event) => {
    if (event.key === "Escape") void invoke("card_close", { session }).catch(console.error);
  });
  await invoke("card_ready", { session });
}

void initLang().then(start).catch(console.error);
