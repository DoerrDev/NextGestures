//! 设置 › AI 模型 的「测试连接」：用当前填写（可能还没保存）的地址、密钥和模型发一次最小请求，
//! 把失败归到具体原因——地址、网络、超时、密钥、额度、模型、限流、服务端——让用户知道该改哪一项。
//!
//! 判断顺序：
//! 1. 地址格式不对 → 地址（不发请求）
//! 2. GET {base}/models：连不上直接判为网络或超时；能列出模型时记下所填模型在不在列表里，
//!    后面遇到含糊的 404/400 时用来区分「模型名不对」和「地址路径不对」
//! 3. POST {base}/chat/completions（非流式）：按状态码和返回的错误原文分类

use std::time::{Duration, Instant};

use reqwest::{Client, Response, StatusCode, Url};
use serde::Serialize;
use serde_json::{Value, json};

use crate::quickformater::endpoint;

/// 读取错误响应时最多读这么多字节，够拿到错误信息即可
const BODY_LIMIT: usize = 64 * 1024;
/// 返回给界面的原文长度上限
const DETAIL_LIMIT: usize = 400;

#[derive(Serialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Kind {
    Ok,
    /// 地址格式不对，或者 3xx 跳转（多半是 http/https 写错、路径不对）
    Url,
    /// 连不上：域名解析失败、端口没开、TLS 失败、代理问题
    Network,
    Timeout,
    /// 密钥缺失、错误、过期
    Key,
    /// 密钥有效但余额或额度不足
    Quota,
    /// 模型名不存在，或者这个密钥无权使用该模型
    Model,
    RateLimit,
    /// 5xx
    Server,
    /// 能连上，但返回的不是 OpenAI 兼容格式（地址指向了网页之类）
    Response,
    /// 其它被拒绝的请求，界面展示原文
    Rejected,
}

#[derive(Serialize, Debug)]
pub struct AiCheck {
    kind: Kind,
    status: Option<u16>,
    /// 服务返回的错误原文或连接错误描述（截断），方便对照服务商文档
    detail: String,
    /// 对话请求的耗时
    latency_ms: u64,
    /// /models 能列出模型时，所填模型是否在列表里；列不出来为 None
    model_listed: Option<bool>,
    /// 成功时模型回复的开头
    reply: String,
}

impl AiCheck {
    fn new(kind: Kind) -> Self {
        Self {
            kind,
            status: None,
            detail: String::new(),
            latency_ms: 0,
            model_listed: None,
            reply: String::new(),
        }
    }
}

#[tauri::command]
pub async fn ai_test_connection(base_url: String, api_key: String, model: String) -> AiCheck {
    let chat = match endpoint(&base_url) {
        Ok(url) => url,
        Err(error) => {
            return AiCheck {
                detail: error.to_string(),
                ..AiCheck::new(Kind::Url)
            };
        }
    };
    let model = model.trim();
    if model.is_empty() {
        return AiCheck::new(Kind::Model);
    }
    check(chat, api_key.trim(), model).await
}

fn client(url: &Url, timeout: Duration) -> reqwest::Result<Client> {
    let mut builder = Client::builder()
        .connect_timeout(Duration::from_secs(8))
        .timeout(timeout)
        .redirect(reqwest::redirect::Policy::none());
    if matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]")) {
        builder = builder.no_proxy();
    }
    builder.build()
}

/// {base}/chat/completions → {base}/models
fn models_url(chat: &Url) -> Url {
    let mut url = chat.clone();
    let base = chat.path().trim_end_matches("/chat/completions").to_owned();
    url.set_path(&format!("{base}/models"));
    url
}

async fn check(chat: Url, key: &str, model: &str) -> AiCheck {
    let client = match client(&chat, Duration::from_secs(30)) {
        Ok(client) => client,
        Err(error) => {
            return AiCheck {
                detail: describe(&error),
                ..AiCheck::new(Kind::Network)
            };
        }
    };
    let auth = |request: reqwest::RequestBuilder| {
        if key.is_empty() {
            request
        } else {
            request.bearer_auth(key)
        }
    };

    // 1. 模型列表：不是所有服务都支持，失败（非连接错误）就跳过
    let mut model_listed = None;
    match auth(
        client
            .get(models_url(&chat))
            .timeout(Duration::from_secs(10)),
    )
    .send()
    .await
    {
        Err(error) => return send_failed(&error),
        Ok(response) if response.status().is_success() => {
            if let Ok(list) = serde_json::from_slice::<Value>(&read_body(response).await) {
                model_listed = listed(&list, model);
            }
        }
        Ok(_) => {}
    }

    // 2. 最小的对话请求
    let started = Instant::now();
    let body = json!({
        "model": model,
        "stream": false,
        "messages": [{"role": "user", "content": "Reply with the single word OK."}],
    });
    let response = match auth(client.post(chat).json(&body)).send().await {
        Ok(response) => response,
        Err(error) => {
            return AiCheck {
                model_listed,
                ..send_failed(&error)
            };
        }
    };
    let latency_ms = started.elapsed().as_millis() as u64;
    let status = response.status();
    let raw = read_body(response).await;
    let text = String::from_utf8_lossy(&raw);
    let mut result = AiCheck {
        status: Some(status.as_u16()),
        latency_ms,
        model_listed,
        ..AiCheck::new(Kind::Ok)
    };

    if status.is_success() {
        match serde_json::from_slice::<Value>(&raw) {
            Ok(json) if json.get("error").is_some() => {
                // 有的代理用 200 包着错误返回
                result.kind = classify(status, &json_error(&json), model_listed);
                result.detail = clip(&json_error(&json));
            }
            Ok(json) => match json
                .pointer("/choices/0/message/content")
                .and_then(Value::as_str)
            {
                Some(reply) => result.reply = clip_to(reply.trim(), 80),
                None => {
                    result.kind = Kind::Response;
                    result.detail = clip(&text);
                }
            },
            Err(_) => {
                result.kind = Kind::Response;
                result.detail = clip(&text);
            }
        }
        return result;
    }

    let message = serde_json::from_str::<Value>(&text)
        .map(|json| json_error(&json))
        .unwrap_or_else(|_| text.trim().to_owned());
    result.kind = classify(status, &message, model_listed);
    result.detail = clip(&message);
    result
}

fn send_failed(error: &reqwest::Error) -> AiCheck {
    let kind = if error.is_timeout() {
        Kind::Timeout
    } else {
        Kind::Network
    };
    AiCheck {
        detail: clip(&describe(error)),
        ..AiCheck::new(kind)
    }
}

/// 连接错误的完整原因链，例如「error sending request: … : 由于目标计算机积极拒绝，无法连接」
fn describe(error: &reqwest::Error) -> String {
    let mut text = error.to_string();
    let mut source = std::error::Error::source(error);
    while let Some(inner) = source {
        let part = inner.to_string();
        if !text.contains(&part) {
            text.push_str(": ");
            text.push_str(&part);
        }
        source = inner.source();
    }
    text
}

async fn read_body(mut response: Response) -> Vec<u8> {
    let mut body = Vec::new();
    while body.len() < BODY_LIMIT {
        match response.chunk().await {
            Ok(Some(bytes)) => body.extend_from_slice(&bytes),
            _ => break,
        }
    }
    body.truncate(BODY_LIMIT);
    body
}

/// OpenAI 格式的模型列表 {"data":[{"id":…}]}；有些服务直接返回数组
fn listed(list: &Value, model: &str) -> Option<bool> {
    let items = list.get("data").unwrap_or(list).as_array()?;
    if items.is_empty() {
        return None;
    }
    Some(items.iter().any(|item| {
        item.get("id")
            .or_else(|| item.get("name"))
            .and_then(Value::as_str)
            .is_some_and(|id| id == model || id.strip_prefix("models/") == Some(model))
    }))
}

/// 从各家的错误 JSON 里拼出可读的错误信息：error.message / code / type，或顶层 message / detail
fn json_error(json: &Value) -> String {
    let error = json.get("error").unwrap_or(json);
    if let Some(text) = error.as_str() {
        return text.to_owned();
    }
    let parts: Vec<&str> = ["message", "code", "type", "detail", "msg"]
        .iter()
        .filter_map(|key| {
            error
                .get(key)
                .and_then(Value::as_str)
                .or_else(|| json.get(key).and_then(Value::as_str))
        })
        .collect();
    if parts.is_empty() {
        json.to_string()
    } else {
        parts.join(" · ")
    }
}

fn any(text: &str, words: &[&str]) -> bool {
    words.iter().any(|word| text.contains(word))
}

/// 错误信息说的是模型不可用（不存在、无权访问、不支持）
fn about_model(text: &str) -> bool {
    text.contains("model_not_found")
        || ((text.contains("model") || text.contains("模型"))
            && any(
                text,
                &[
                    "not found",
                    "not_found",
                    "does not exist",
                    "not exist",
                    "no such",
                    "unknown",
                    "invalid",
                    "not supported",
                    "unsupported",
                    "not available",
                    "unavailable",
                    "access",
                    "permission",
                    "not allowed",
                    "decommissioned",
                    "deprecated",
                    "不存在",
                    "不支持",
                    "无效",
                    "无权",
                    "未开通",
                    "找不到",
                ],
            ))
}

fn about_quota(text: &str) -> bool {
    any(
        text,
        &[
            "insufficient_quota",
            "quota",
            "balance",
            "billing",
            "credit",
            "payment",
            "insufficient",
            "余额",
            "欠费",
            "额度",
            "充值",
        ],
    )
}

fn about_key(text: &str) -> bool {
    any(
        text,
        &[
            "api key",
            "api_key",
            "apikey",
            "api-key",
            "unauthorized",
            "authentication",
            "authorization",
            "token",
            "密钥",
            "鉴权",
            "认证",
        ],
    )
}

/// 按状态码和错误原文判断原因；model_listed 来自 /models，用来辅助区分含糊的 404/400
pub(crate) fn classify(status: StatusCode, message: &str, model_listed: Option<bool>) -> Kind {
    let text = message.to_lowercase();
    let model = about_model(&text) || (model_listed == Some(false) && !about_key(&text));
    match status.as_u16() {
        200..=299 if about_quota(&text) => Kind::Quota,
        200..=299 if about_model(&text) => Kind::Model,
        200..=299 if about_key(&text) => Kind::Key,
        // 只有返回里带 error 时才会以 2xx 进来，归不了类也不能算成功
        200..=299 => Kind::Rejected,
        300..=399 => Kind::Url,
        401 => {
            if about_model(&text) {
                Kind::Model
            } else {
                Kind::Key
            }
        }
        402 => Kind::Quota,
        403 if about_quota(&text) => Kind::Quota,
        403 if about_model(&text) => Kind::Model,
        403 => Kind::Key,
        404 if model => Kind::Model,
        404 => Kind::Url,
        405 => Kind::Url,
        400 | 422 if about_quota(&text) => Kind::Quota,
        400 | 422 if model => Kind::Model,
        400 | 422 if about_key(&text) => Kind::Key,
        429 if about_quota(&text) => Kind::Quota,
        429 => Kind::RateLimit,
        500..=599 if about_model(&text) => Kind::Model,
        500..=599 => Kind::Server,
        _ => Kind::Rejected,
    }
}

fn clip(text: &str) -> String {
    clip_to(text.trim(), DETAIL_LIMIT)
}

fn clip_to(text: &str, limit: usize) -> String {
    match text.char_indices().nth(limit) {
        Some((at, _)) => format!("{}…", &text[..at]),
        None => text.to_owned(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{BufRead, BufReader, Read, Write};
    use std::net::TcpListener;

    fn status(code: u16) -> StatusCode {
        StatusCode::from_u16(code).unwrap()
    }

    #[test]
    fn classifies_common_provider_errors() {
        // OpenAI
        assert_eq!(
            classify(
                status(401),
                "Incorrect API key provided: sk-abc. · invalid_api_key",
                None
            ),
            Kind::Key
        );
        assert_eq!(
            classify(
                status(404),
                "The model `gpt-9` does not exist or you do not have access to it. · model_not_found",
                None
            ),
            Kind::Model
        );
        assert_eq!(
            classify(
                status(429),
                "You exceeded your current quota · insufficient_quota",
                None
            ),
            Kind::Quota
        );
        assert_eq!(
            classify(status(429), "Rate limit reached for requests", None),
            Kind::RateLimit
        );
        // DeepSeek / 国内服务
        assert_eq!(
            classify(status(402), "Insufficient Balance", None),
            Kind::Quota
        );
        assert_eq!(classify(status(400), "Model Not Exist", None), Kind::Model);
        assert_eq!(
            classify(status(401), "Authentication Fails (no such user)", None),
            Kind::Key
        );
        assert_eq!(
            classify(status(403), "该令牌无权使用模型 qwen-max", None),
            Kind::Model
        );
        // 路径写错：纯 404 页面，模型在列表里或列不出来
        assert_eq!(classify(status(404), "404 page not found", None), Kind::Url);
        assert_eq!(classify(status(404), "Not Found", Some(true)), Kind::Url);
        // 同样的 404，但模型列表里没有这个模型
        assert_eq!(classify(status(404), "Not Found", Some(false)), Kind::Model);
        assert_eq!(classify(status(301), "", None), Kind::Url);
        assert_eq!(classify(status(502), "Bad Gateway", None), Kind::Server);
        assert_eq!(
            classify(status(400), "messages: field required", Some(true)),
            Kind::Rejected
        );
    }

    #[test]
    fn reads_model_lists_and_errors() {
        let list = json!({"object": "list", "data": [{"id": "gpt-4o"}, {"id": "gpt-4o-mini"}]});
        assert_eq!(listed(&list, "gpt-4o-mini"), Some(true));
        assert_eq!(listed(&list, "gpt-5"), Some(false));
        assert_eq!(listed(&json!({"data": []}), "x"), None);
        assert_eq!(listed(&json!({"models": "?"}), "x"), None);
        assert_eq!(
            json_error(&json!({"error": {"message": "bad key", "code": "invalid_api_key"}})),
            "bad key · invalid_api_key"
        );
        assert_eq!(json_error(&json!({"detail": "Not Found"})), "Not Found");
        assert_eq!(
            models_url(&endpoint("http://127.0.0.1:1/v1").unwrap()).as_str(),
            "http://127.0.0.1:1/v1/models"
        );
    }

    /// 本地假服务：按请求路径依次给出响应
    fn serve(replies: Vec<(&'static str, u16, String)>) -> (String, std::thread::JoinHandle<()>) {
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let base = format!("http://{}/v1", listener.local_addr().unwrap());
        let worker = std::thread::spawn(move || {
            for (path, code, body) in replies {
                let (mut stream, _) = listener.accept().unwrap();
                stream
                    .set_read_timeout(Some(Duration::from_secs(5)))
                    .unwrap();
                let mut reader = BufReader::new(&mut stream);
                let mut first = String::new();
                reader.read_line(&mut first).unwrap();
                assert!(first.contains(path), "{first} 应该请求 {path}");
                let mut length = 0;
                loop {
                    let mut line = String::new();
                    reader.read_line(&mut line).unwrap();
                    if line.trim_end().is_empty() {
                        break;
                    }
                    if let Some((name, value)) = line.split_once(':')
                        && name.eq_ignore_ascii_case("content-length")
                    {
                        length = value.trim().parse().unwrap();
                    }
                }
                let mut rest = vec![0; length];
                reader.read_exact(&mut rest).unwrap();
                write!(stream, "HTTP/1.1 {code} X\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).unwrap();
            }
        });
        (base, worker)
    }

    fn run(base: &str, model: &str) -> AiCheck {
        tauri::async_runtime::block_on(ai_test_connection(
            base.into(),
            "sk-test".into(),
            model.into(),
        ))
    }

    #[test]
    fn end_to_end_results() {
        // 成功
        let (base, worker) = serve(vec![
            (
                "/v1/models",
                200,
                json!({"data": [{"id": "m1"}]}).to_string(),
            ),
            (
                "/v1/chat/completions",
                200,
                json!({"choices": [{"message": {"content": "OK"}}]}).to_string(),
            ),
        ]);
        let result = run(&base, "m1");
        worker.join().unwrap();
        assert_eq!(
            (result.kind, result.reply.as_str(), result.model_listed),
            (Kind::Ok, "OK", Some(true))
        );

        // 模型名写错：服务只回一个含糊的 404，靠模型列表判断
        let (base, worker) = serve(vec![
            (
                "/v1/models",
                200,
                json!({"data": [{"id": "m1"}]}).to_string(),
            ),
            ("/v1/chat/completions", 404, "\"Not Found\"".into()),
        ]);
        let result = run(&base, "m2");
        worker.join().unwrap();
        assert_eq!((result.kind, result.status), (Kind::Model, Some(404)));

        // 密钥错误：/models 也被拒，对话请求 401
        let (base, worker) = serve(vec![
            ("/v1/models", 401, json!({"error": {"message": "Incorrect API key provided"}}).to_string()),
            ("/v1/chat/completions", 401, json!({"error": {"message": "Incorrect API key provided", "code": "invalid_api_key"}}).to_string()),
        ]);
        let result = run(&base, "m1");
        worker.join().unwrap();
        assert_eq!(result.kind, Kind::Key);
        assert!(result.detail.contains("Incorrect API key"));

        // 地址指向网页：200 但不是 JSON
        let (base, worker) = serve(vec![
            ("/v1/models", 200, "<html>hi</html>".into()),
            ("/v1/chat/completions", 200, "<html>hi</html>".into()),
        ]);
        let result = run(&base, "m1");
        worker.join().unwrap();
        assert_eq!(result.kind, Kind::Response);
    }

    #[test]
    fn reports_network_and_url_problems() {
        // 端口上没有服务
        let port = TcpListener::bind(("127.0.0.1", 0))
            .unwrap()
            .local_addr()
            .unwrap()
            .port();
        assert_eq!(
            run(&format!("http://127.0.0.1:{port}/v1"), "m1").kind,
            Kind::Network
        );
        assert_eq!(run("ftp://example.test/v1", "m1").kind, Kind::Url);
        assert_eq!(run("not a url", "m1").kind, Kind::Url);
        assert_eq!(run("http://127.0.0.1:1/v1", " ").kind, Kind::Model);
    }
}
