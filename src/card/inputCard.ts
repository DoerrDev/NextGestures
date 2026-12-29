import { invoke } from "@tauri-apps/api/core";
import { t } from "../i18n";
import { parseChoices, plainText } from "./choices";
import { manualStream } from "./manualStream";
import { renderAnswer } from "./answer";
import type { Bounds } from "./placement";

const icons = {
  add: "M5 12h14M12 5v14",
  close: "M6 6l12 12M18 6L6 18",
  pin: "M9 4h10l-3 3v5l3 4H5l3-4V7L5 4h4M12 16v5",
  size: "M4 10V4h6m4 0h6v6M4 14v6h6m4 0h6v-6",
  send: "M12 20V4M5 11l7-7 7 7",
  copy: "M9 9h11v12H9zM5 15H3V3h11v2",
  retry: "M4 4v6h6M4 10a8 8 0 1 1 1 7",
  edit: "M4 16L16 4l4 4L8 20H4zM13 7l4 4",
};

function button(icon: keyof typeof icons, text: string, caption = false) {
  const el = document.createElement("button");
  el.title = text;
  el.setAttribute("aria-label", text);
  el.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + icons[icon] + '"/></svg>';
  if (caption) el.append(text);
  return el;
}

interface Options {
  title: string;
  translation: boolean;
  polish: boolean;
  work: Bounds;
  scale: number;
}

export function inputCard(card: HTMLElement, session: number, opts: Options) {
  const { title, translation, polish, work, scale } = opts;
  card.classList.add("manual");
  card.innerHTML = `
    <div class="ai-art" data-skin-slot="ai-background" aria-hidden="true"></div>
    <header class="ai-header" data-tauri-drag-region>
      <i class="ai-orb" data-skin-slot="ai-orb"></i><strong></strong>
      <div class="ai-art" data-skin-slot="ai-header" aria-hidden="true"></div>
    </header>
    <article class="ai-thread" role="log" aria-live="polite">
      <div class="ai-empty"><i class="ai-orb"></i><b></b><small></small></div>
    </article>
    <div class="ai-composer"><textarea rows="1"></textarea></div>`;
  card.hidden = false;
  const header = card.querySelector("header")!;
  const thread = card.querySelector("article")!;
  const empty = card.querySelector<HTMLElement>(".ai-empty")!;
  const input = card.querySelector("textarea")!;
  const fresh = button("add", t("aiChatNew"));
  const pin = button("pin", t("aiChatPin"));
  const size = button("size", t("aiChatSize"));
  const close = button("close", t("close"));
  const send = button("send", t(polish ? "aiPolishNow" : translation ? "aiTranslateNow" : "aiSubmit"));
  const copyLabel = t(polish ? "aiCopyPolish" : translation ? "aiCopyTranslation" : "aiCopyResult");
  const resultLabel = t(polish ? "aiPolished" : translation ? "aiTranslated" : "cardResult");
  header.querySelector("strong")!.textContent = title;
  header.append(fresh, pin, size, close);
  empty.querySelector("b")!.textContent = translation || polish ? t("aiInputHint") : t("aiChatHint");
  empty.querySelector("small")!.textContent = t("aiInputKeys");
  input.placeholder = t("aiInputHint");
  input.title = t("aiChatContext");
  input.setAttribute("aria-label", title);
  send.className = "ai-send";
  input.after(send);
  pin.ariaPressed = "true";
  pin.onclick = () => {
    const pinned = pin.ariaPressed !== "true";
    pin.ariaPressed = String(pinned);
    void invoke("card_pin", { session, pinned });
  };
  size.onclick = () => {
    const large = size.ariaPressed !== "true";
    size.ariaPressed = String(large);
    const w = Math.min(work.right - work.left, Math.floor((large ? 970 : 650) * scale));
    const h = Math.min(work.bottom - work.top, Math.floor((large ? 850 : 645) * scale));
    const left = Math.floor((work.left + work.right - w) / 2);
    const top = Math.floor((work.top + work.bottom - h) / 2);
    void invoke("card_set_rect", { session, rect: { left, top, right: left + w, bottom: top + h } });
  };
  close.onclick = () => void invoke("card_close", { session });

  const history: [string, string][] = [];
  let question = "";
  let answer: HTMLElement;
  let current: HTMLElement | undefined;
  let notes: HTMLElement;
  let copying: HTMLButtonElement | undefined;
  let follow = true;
  thread.onscroll = () => {
    follow = thread.scrollHeight - thread.scrollTop - thread.clientHeight < 36;
  };
  function scroll() {
    if (follow) thread.scrollTop = thread.scrollHeight;
  }
  function display(text: string, streaming: boolean) {
    const parts = parseChoices(text, streaming);
    return parts ? plainText(parts, n => t("cardOption", { n })) : text;
  }
  const stream = manualStream(raw => {
    const body = polish ? raw.split(/^[ \t]*<notes>[ \t]*\r?$/m, 1)[0] : raw;
    answer.textContent = display(body, true);
    scroll();
  });
  function resize() {
    input.style.height = "auto";
    input.style.height = input.scrollHeight + "px";
    send.disabled = stream.pending || !input.value.trim();
  }
  function setDraft(text: string) {
    input.value = text;
    resize();
    input.focus();
  }
  function finish(text: string, error = false) {
    if (!stream.pending) return;
    stream.finish();
    fresh.disabled = false;
    const value = error ? text : display(text, false);
    answer.classList.toggle("error", error);
    if (error) answer.textContent = value;
    else {
      renderAnswer(answer, value);
      history.push([question, value]);
      if (history.length > 6) history.shift();
    }
    const actions = document.createElement("div");
    actions.className = "ai-actions";
    if (!error) {
      const copy = button("copy", copyLabel, true);
      copy.onclick = () => {
        if (copying) return;
        copying = copy;
        void invoke("card_copy", { session, text: value }).catch(() => copied(false));
      };
      actions.append(copy);
    }
    const source = question;
    const retry = button("retry", t("aiChatRetry"), true);
    retry.className = "ai-retry";
    retry.onclick = () => {
      if (stream.pending) return;
      if (!error) history.pop();
      current?.remove();
      submit(source);
    };
    const edit = button("edit", t("aiChatEdit"), true);
    edit.onclick = () => setDraft(source);
    actions.append(retry, edit);
    current!.append(actions);
    resize();
    scroll();
  }
  function copied(ok: boolean) {
    const btn = copying;
    copying = undefined;
    if (!btn) return;
    btn.lastChild!.textContent = t(ok ? "cardCopied" : "cardPasteError");
    window.setTimeout(() => { btn.lastChild!.textContent = copyLabel; }, 1500);
  }
  function submit(source: string) {
    if (!stream.begin(source)) return;
    question = source;
    fresh.disabled = true;
    empty.hidden = true;
    input.placeholder = t(translation || polish ? "aiInputHint" : "aiChatFollow");
    current = document.createElement("section");
    current.innerHTML = `<div class="ai-question"></div><div class="ai-by"><i class="ai-orb"></i><b></b></div>
      <div class="ai-answer"></div><details hidden><summary></summary><div></div></details>`;
    current.querySelector(".ai-question")!.textContent = source;
    current.querySelector("b")!.textContent = resultLabel;
    answer = current.querySelector<HTMLElement>(".ai-answer")!;
    answer.textContent = t("aiChatWait");
    notes = current.querySelector("details")!;
    notes.querySelector("summary")!.textContent = t("cardTutor");
    thread.append(current);
    follow = true;
    resize();
    scroll();
    void invoke("card_submit", { session, text: source, history }).catch(e => finish(String(e), true));
  }
  fresh.onclick = () => {
    history.length = 0;
    thread.replaceChildren(empty);
    // Drop references to the detached answer as well as its conversation.
    answer = empty;
    notes = empty;
    empty.hidden = false;
    current = undefined;
    question = "";
    input.placeholder = t("aiInputHint");
    setDraft("");
  };
  input.oninput = resize;
  send.onclick = () => {
    if (stream.pending || !input.value.trim()) return;
    const source = input.value;
    setDraft("");
    submit(source);
  };
  input.onkeydown = e => {
    if (e.isComposing || e.keyCode === 229 || e.key !== "Enter" || e.shiftKey) return;
    e.preventDefault();
    if (!e.repeat) send.click();
  };
  setDraft("");
  return {
    finish, copied, append: stream.append,
    showNotes(text: string) {
      if (!stream.pending) return;
      notes.querySelector("div")!.textContent = text;
      notes.hidden = !text;
    },
  };
}
