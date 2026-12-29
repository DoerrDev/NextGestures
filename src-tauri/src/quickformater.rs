use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use crate::i18n;
use anyhow::{Context, Result, bail, ensure};
use gesture_core::{Action, AiSettings};
use gesture_platform::card_input::selection;
use serde_json::{Value, json};
use tauri::AppHandle;

pub(crate) mod card;

const RESPONSE_LIMIT: usize = 2 * 1024 * 1024;
/// 气泡模式的系统提示：多个备选版本各自用 `<option>` 包起来，卡片里可以单独点选粘贴
const CHOICES_PROMPT: &str = "Output format rule: if your reply offers two or more alternative versions for the user to choose from (for example several rewrites, translations or phrasings), wrap the exact text of each version in its own <option title=\"short label\">...</option> tag. The title briefly names the version, in the same language as the reply. Put only the text the user would paste inside each tag: no labels, numbering, quotation marks or explanations. Any explanation, reasoning or commentary goes outside the tags. If you give only one version, do not use these tags.";
/// 替换模式且开启「替换后显示修改说明」时的系统提示：用户不用自己在 Prompt 里写 `<notes>` 格式
const NOTES_PROMPT: &str = "Output format rule: first output only the replacement text, exactly as it should be pasted, with nothing before it. If you explain what you changed and why, put the explanation after a line containing only <notes>; everything after that line is shown to the user as a separate note and is not pasted. If there is nothing worth explaining, do not output the <notes> line.";
static IN_PROGRESS: AtomicBool = AtomicBool::new(false);

/// 一次 AI 动作的执行参数，指向 `AiSettings::actions` 里的某一项
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
struct Mode {
    index: usize,
    /// 结果替换选中文字（否则以气泡显示）
    replace: bool,
    /// 把回复里 `<notes>` 之后的内容单独作为说明显示
    notes: bool,
}

impl Mode {
    fn for_action(action: &Action, ai: &AiSettings) -> Result<Self> {
        let Action::AiCustom { id } = action else {
            bail!(i18n::t("c.ai.wrongAction"))
        };
        let (index, action) = ai
            .actions
            .iter()
            .enumerate()
            .find(|(_, a)| a.id == *id)
            .context(i18n::t("c.ai.actionDeleted"))?;
        Ok(Self {
            index,
            replace: action.mode == gesture_core::ResultMode::Replace,
            notes: action.notes,
        })
    }
}

pub(crate) fn endpoint(base_url: &str) -> Result<reqwest::Url> {
    let base = base_url.trim().trim_end_matches('/');
    let mut url = reqwest::Url::parse(base).context(i18n::t("c.ai.urlInvalid"))?;
    ensure!(
        matches!(url.scheme(), "http" | "https"),
        i18n::t("c.ai.urlScheme")
    );
    ensure!(url.host().is_some(), i18n::t("c.ai.urlNoHost"));
    ensure!(
        url.query().is_none()
            && url.fragment().is_none()
            && url.username().is_empty()
            && url.password().is_none(),
        i18n::t("c.ai.urlNotBase")
    );
    if !url.path().ends_with("/chat/completions") {
        url.path_segments_mut()
            .map_err(|_| anyhow::anyhow!(i18n::t("c.ai.urlInvalid")))?
            .push("chat")
            .push("completions");
    }
    Ok(url)
}

// Only interactive cards supply previous turns. Never forward arbitrary roles or
// keep conversation state between windows. Drop the oldest turns first.
fn chat_messages(system: Option<&str>, history: &[[String; 2]], prompt: String) -> Vec<Value> {
    let mut budget = (256 * 1024usize).min((2 * 1024 * 1024usize).saturating_sub(prompt.len()));
    let count = history.iter().rev().take(6).take_while(|[question, answer]| {
        let bytes = question.len() + answer.len();
        if bytes > budget { return false; }
        budget -= bytes;
        true
    }).count();
    let mut messages = Vec::new();
    if let Some(rule) = system {
        messages.push(json!({"role":"system", "content":rule}));
    }
    for [question, answer] in &history[history.len() - count..] {
        messages.push(json!({"role":"user", "content":question}));
        messages.push(json!({"role":"assistant", "content":answer}));
    }
    messages.push(json!({"role":"user", "content":prompt}));
    messages
}

#[test]
fn manual_history_is_bounded_and_ordered() {
    let turns: Vec<_> = (0..9).map(|i| [i.to_string(), "answer".into()]).collect();
    let messages = chat_messages(Some("rule"), &turns, "next".into());
    assert_eq!(messages.len(), 14);
    assert_eq!(messages[0]["role"], "system");
    assert_eq!(messages[1]["content"], "3");
    assert_eq!(messages[12]["role"], "assistant");
    assert_eq!(messages[13]["content"], "next");
    let huge = [["x".repeat(256 * 1024), "y".into()]];
    assert_eq!(chat_messages(None, &huge, "next".into()).len(), 1);
}

async fn request(
    config: &AiSettings,
    endpoint: reqwest::Url,
    mode: Mode,
    source: &str,
    history: &[[String; 2]],
    on_delta: impl FnMut(&str) -> Result<()>,
) -> Result<String> {
    ensure!(source.len() <= 256 * 1024, i18n::t("c.ai.selectionTooLong"));
    let mut client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(60))
        .redirect(reqwest::redirect::Policy::none());
    if matches!(
        endpoint.host_str(),
        Some("localhost" | "127.0.0.1" | "[::1]")
    ) {
        client = client.no_proxy();
    }
    let client = client.build()?;
    let template = &config.actions[mode.index].prompt;
    let count = template.matches("{{selection}}").count();
    ensure!(
        count > 0
            && template
                .len()
                .saturating_add(source.len().saturating_mul(count))
                <= 2 * 1024 * 1024,
        i18n::t("c.ai.promptTooLarge")
    );
    let prompt = template.replace("{{selection}}", source);
    let system = match (mode.replace, mode.notes) {
        (false, _) => Some(CHOICES_PROMPT),
        (true, true) => Some(NOTES_PROMPT),
        (true, false) => None,
    };
    let messages = chat_messages(system, history, prompt);
    let body = json!({
        "model": config.model.trim(),
        "stream": true,
        "messages": messages,
    });
    let key = config.api_key.trim();
    let mut req = client
        .post(endpoint)
        .header(
            reqwest::header::ACCEPT,
            "text/event-stream, application/json",
        )
        .json(&body);
    if !key.is_empty() {
        req = req.bearer_auth(key);
    }
    let mut response = req.send().await.map_err(|error| {
        if error.is_timeout() {
            anyhow::anyhow!(i18n::t("c.ai.timeout"))
        } else {
            anyhow::anyhow!(i18n::t("c.ai.connectFailed"))
        }
    })?;
    if !response.status().is_success() {
        let status = response.status().as_u16();
        match status {
            401 | 403 => bail!(i18n::t_with(
                "c.ai.authFailed",
                &[("status", &status.to_string())]
            )),
            404 => bail!(i18n::t("c.ai.notFound")),
            429 => bail!(i18n::t("c.ai.rateLimited")),
            _ => bail!(i18n::t_with(
                "c.ai.requestFailed",
                &[("status", &status.to_string())]
            )),
        }
    }
    let mut parser = ResponseParser::new(on_delta);
    while !parser.done {
        let Some(bytes) = response.chunk().await.context(i18n::t("c.ai.readFailed"))? else {
            break;
        };
        parser.push(&bytes)?;
    }
    parser.finish()
}

struct ResponseParser<F> {
    delta: F,
    line: Vec<u8>,
    raw: String,
    text: String,
    received: usize,
    sse: bool,
    finished: bool,
    done: bool,
}

impl<F: FnMut(&str) -> Result<()>> ResponseParser<F> {
    fn new(delta: F) -> Self {
        Self {
            delta,
            line: Vec::new(),
            raw: String::new(),
            text: String::new(),
            received: 0,
            sse: false,
            finished: false,
            done: false,
        }
    }

    fn push(&mut self, bytes: &[u8]) -> Result<()> {
        for part in bytes.split_inclusive(|byte| *byte == b'\n') {
            if self.done {
                break;
            }
            self.received += part.len();
            ensure!(
                self.received <= RESPONSE_LIMIT,
                i18n::t("c.ai.responseTooLarge")
            );
            self.line.extend_from_slice(part);
            if part.ends_with(b"\n") {
                self.read_line()?;
            }
        }
        Ok(())
    }

    fn read_line(&mut self) -> Result<()> {
        let mut bytes = std::mem::take(&mut self.line);
        let line = std::str::from_utf8(&bytes).context(i18n::t("c.ai.readFailed"))?;
        let line = line.strip_suffix('\n').unwrap_or(line);
        let line = line.strip_suffix('\r').unwrap_or(line);
        if let Some(data) = line.strip_prefix("data:") {
            self.sse = true;
            self.read_delta(data.trim())?;
        } else if !self.sse {
            self.raw.push_str(line);
            self.raw.push('\n');
        }
        bytes.clear();
        self.line = bytes;
        Ok(())
    }

    fn read_delta(&mut self, data: &str) -> Result<()> {
        if data == "[DONE]" {
            self.finished = true;
            self.done = true;
            return Ok(());
        }
        if data.is_empty() {
            return Ok(());
        }
        let chunk: Value = serde_json::from_str(data)
            .map_err(|_| anyhow::anyhow!(i18n::t("c.ai.streamBadFormat")))?;
        ensure!(chunk.get("error").is_none(), i18n::t("c.ai.serviceError"));
        if let Some(reason) = chunk
            .pointer("/choices/0/finish_reason")
            .and_then(Value::as_str)
        {
            ensure!(reason == "stop", i18n::t("c.ai.incomplete"));
            self.finished = true;
        }
        if let Some(delta) = chunk
            .pointer("/choices/0/delta/content")
            .and_then(Value::as_str)
            .or_else(|| {
                chunk
                    .pointer("/choices/0/message/content")
                    .and_then(Value::as_str)
            })
        {
            self.text.push_str(delta);
            (self.delta)(delta)?;
        }
        Ok(())
    }

    fn finish(mut self) -> Result<String> {
        if !self.done && !self.line.is_empty() {
            self.read_line()?;
        }
        ensure!(
            !self.sse || self.finished,
            i18n::t("c.ai.streamInterrupted")
        );
        let text = if self.sse {
            self.text
        } else {
            let response: Value = serde_json::from_str(&self.raw)
                .map_err(|_| anyhow::anyhow!(i18n::t("c.ai.badFormat")))?;
            ensure!(
                response.get("error").is_none(),
                i18n::t("c.ai.serviceError")
            );
            ensure!(
                response
                    .pointer("/choices/0/finish_reason")
                    .and_then(Value::as_str)
                    .is_none_or(|reason| reason == "stop"),
                i18n::t("c.ai.incomplete")
            );
            response
                .pointer("/choices/0/message/content")
                .and_then(Value::as_str)
                .context(i18n::t("c.ai.noText"))?
                .to_owned()
        };
        ensure!(!text.trim().is_empty(), i18n::t("c.ai.empty"));
        Ok(text)
    }
}

/// 以单独一行 `<notes>` 为界，拆成（正文，说明）
fn split_notes(output: &str) -> (&str, &str) {
    let mut offset = 0;
    for line in output.split_inclusive('\n') {
        if line.trim() == "<notes>" {
            let notes = &output[offset + line.len()..];
            return (
                &output[..offset],
                notes.trim().trim_end_matches("</notes>").trim(),
            );
        }
        offset += line.len();
    }
    (output, "")
}

fn clean_output(original: &str, output: &str) -> String {
    let mut body = output.trim();
    if let Some(text) = body
        .strip_prefix("<text>")
        .and_then(|text| text.strip_suffix("</text>"))
    {
        body = text.trim();
    }
    let original_trimmed = original.trim();
    if !original_trimmed.starts_with("```")
        && let Some(inner) = body
            .strip_prefix("```")
            .and_then(|text| text.strip_suffix("```"))
    {
        body = match inner.split_once('\n') {
            Some((language, text)) if !language.contains(' ') => text.trim(),
            _ => inner.trim(),
        };
    }
    for (open, close) in [("\"", "\""), ("“", "”"), ("'", "'")] {
        if !(original_trimmed.starts_with(open) && original_trimmed.ends_with(close))
            && let Some(inner) = body
                .strip_prefix(open)
                .and_then(|text| text.strip_suffix(close))
        {
            body = inner.trim();
        }
    }
    if body.is_empty() {
        return String::new();
    }
    let leading = &original[..original.len() - original.trim_start().len()];
    let trailing = &original[original.trim_end().len()..];
    format!("{leading}{body}{trailing}")
}

struct InProgress;
impl Drop for InProgress {
    fn drop(&mut self) {
        IN_PROGRESS.store(false, Ordering::Release);
    }
}

pub fn spawn(app: &AppHandle, action: &Action, ai: &AiSettings) -> Result<()> {
    let mode = Mode::for_action(action, ai)?;
    let target = match ai.actions[mode.index].input {
        gesture_core::AiInputMode::Manual => None,
        gesture_core::AiInputMode::Auto => selection::Target::current(),
        gesture_core::AiInputMode::Selection => {
            Some(selection::Target::current().context(i18n::t("c.ai.noWindow"))?)
        }
    };
    if IN_PROGRESS.swap(true, Ordering::AcqRel) {
        if card::refocus(&ai.actions[mode.index].id) {
            return Ok(());
        }
        bail!(i18n::t("c.ai.busy"));
    }
    let progress = Arc::new(InProgress);
    let app = app.clone();
    let config = ai.clone();
    let cursor = gesture_platform::input::cursor_pos();
    let foreground = gesture_platform::card_input::foreground_token();
    std::thread::Builder::new()
        .name("quick-formater".into())
        .spawn(move || {
            if let Err(error) = card::run(&app, mode, config, target, cursor, foreground, progress)
            {
                log::warn!("AI 卡片失败: {error:#}");
            }
        })?;
    Ok(())
}

/// 在光标旁显示 HTTP 响应，等待卡片关闭。
pub fn show_card(app: &AppHandle, title: String, text: String, error: bool) {
    if let Err(error) = card::show_result(app, &title, text, error) {
        log::warn!("响应卡片失败: {error:#}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parse_response(bytes: &[u8], delta: impl FnMut(&str) -> Result<()>) -> Result<String> {
        let mut parser = ResponseParser::new(delta);
        // Split UTF-8, CRLF, and SSE lines across network reads.
        for chunk in bytes.chunks(1) {
            parser.push(chunk)?;
        }
        parser.finish()
    }

    #[test]
    fn accepts_stream_and_json() {
        let stream = b"data: {\"choices\":[{\"delta\":{\"content\":\"hello \"}}]}\n\ndata: {\"choices\":[{\"delta\":{\"content\":\"world\"}}]}\n\ndata: [DONE]\n";
        assert_eq!(
            parse_response(&stream[..], |_| Ok(())).unwrap(),
            "hello world"
        );
        let json = br#"{"choices":[{"message":{"content":"test"}}]}"#;
        assert_eq!(parse_response(&json[..], |_| Ok(())).unwrap(), "test");
        assert!(
            parse_response(
                &b"data: {\"error\":{\"message\":\"bad key\"}}\n"[..],
                |_| Ok(())
            )
            .is_err()
        );
    }

    #[test]
    fn keeps_selected_whitespace_and_normalizes_endpoint() {
        assert_eq!(
            clean_output("  hello\r\n", "<text>\nHello\n</text>"),
            "  Hello\r\n"
        );
        assert_eq!(
            endpoint("https://api.example.test/v1/").unwrap().path(),
            "/v1/chat/completions"
        );
        assert_eq!(
            endpoint("http://127.0.0.1:8000/v1/chat/completions")
                .unwrap()
                .path(),
            "/v1/chat/completions"
        );
        assert_eq!(
            endpoint("http://192.168.1.3:8080/v1").unwrap().as_str(),
            "http://192.168.1.3:8080/v1/chat/completions"
        );
        assert!(endpoint("https://api.example.test/v1?token=secret").is_err());
        assert!(endpoint("https://user:secret@api.example.test/v1").is_err());
    }

    #[test]
    fn posts_selected_text_with_the_correct_prompt_for_each_action() {
        use std::io::{BufRead, BufReader, Read, Write};
        use std::net::TcpListener;

        use gesture_core::ai_presets::{self, JYUTPING_ID, POLISH_ID, TRANSLATE_ID};

        for (id, prompt_fragment, answer) in [
            ("fixture", "前選中文字后", "OK"),
            (POLISH_ID, "English writing tutor", "Hello."),
            (TRANSLATE_ID, "professional translator", "你好。"),
            (
                JYUTPING_ID,
                "standard Hong Kong Cantonese pronunciation",
                "學(hok6)",
            ),
        ] {
            let action = Action::AiCustom { id: id.into() };
            let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
            let mut actions = vec![gesture_core::AiAction {
                input: Default::default(),
                id: "fixture".into(),
                name: "测试".into(),
                prompt: "前{{selection}}后".into(),
                mode: gesture_core::ResultMode::Bubble,
                icon: String::new(),
                notes: false,
            }];
            actions.extend(ai_presets::ai_presets(true));
            let action_config = actions.iter().find(|a| a.id == id).unwrap();
            let bubble = action_config.mode == gesture_core::ResultMode::Bubble;
            let notes = !bubble && action_config.notes;
            let config = AiSettings {
                base_url: format!("http://{}/v1", listener.local_addr().unwrap()),
                actions,
                model: "fixture-model".into(),
                api_key: "fixture-key".into(),
                ..Default::default()
            };
            let worker = std::thread::spawn(move || {
                let (mut stream, _) = listener.accept().unwrap();
                stream
                    .set_read_timeout(Some(Duration::from_secs(5)))
                    .unwrap();
                let mut request = BufReader::new(&mut stream);
                let mut first_line = String::new();
                request.read_line(&mut first_line).unwrap();
                assert_eq!(first_line.trim_end(), "POST /v1/chat/completions HTTP/1.1");
                let mut content_length = None;
                let mut authenticated = false;
                loop {
                    let mut line = String::new();
                    assert_ne!(request.read_line(&mut line).unwrap(), 0);
                    if line.trim_end().is_empty() {
                        break;
                    }
                    let (name, value) = line.split_once(':').unwrap();
                    if name.eq_ignore_ascii_case("content-length") {
                        content_length = Some(value.trim().parse::<usize>().unwrap());
                    }
                    if name.eq_ignore_ascii_case("authorization") {
                        authenticated = value.trim() == "Bearer fixture-key";
                    }
                }
                assert!(authenticated);
                let mut body = vec![0; content_length.unwrap()];
                request.read_exact(&mut body).unwrap();
                let body: Value = serde_json::from_slice(&body).unwrap();
                assert_eq!(body["model"], "fixture-model");
                assert_eq!(body["stream"], true);
                let messages = body["messages"].as_array().unwrap();
                let user = messages.last().unwrap();
                assert_eq!(user["role"], "user");
                assert!(user["content"].as_str().unwrap().contains(prompt_fragment));
                if bubble || notes {
                    assert_eq!(messages.len(), 2);
                    assert_eq!(messages[0]["role"], "system");
                    let rule = if bubble { "<option title=" } else { "<notes>" };
                    assert!(messages[0]["content"].as_str().unwrap().contains(rule));
                } else {
                    assert_eq!(messages.len(), 1);
                }
                if answer == "OK" {
                    assert_eq!(user["content"], "前選中文字后");
                } else {
                    assert!(
                        user["content"]
                            .as_str()
                            .unwrap()
                            .ends_with("<text>\n選中文字\n</text>")
                    );
                }
                let body = json!({"choices": [{"message": {"content": answer}}]}).to_string();
                write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).unwrap();
            });
            let mode = Mode::for_action(&action, &config).unwrap();
            let result = tauri::async_runtime::block_on(request(
                &config,
                endpoint(&config.base_url).unwrap(),
                mode,
                "選中文字",
                &[],
                |_| Ok(()),
            ))
            .unwrap();
            worker.join().unwrap();
            assert_eq!(result, answer);
        }
    }
}
