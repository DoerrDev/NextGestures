//! 全部请求只发往本机的模拟服务，不接触正式环境。
use super::*;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpListener;
use std::sync::Arc;

struct Request {
    path: String,
    headers: String,
    body: String,
}

struct Mock {
    base: String,
    seen: Arc<Mutex<Vec<Request>>>,
}

impl Mock {
    /// 状态码 0 表示收到请求后直接断开
    fn new(mut reply: impl FnMut(&Request) -> (u16, String) + Send + 'static) -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let seen = Arc::new(Mutex::new(Vec::new()));
        let log = seen.clone();
        thread::spawn(move || {
            for stream in listener.incoming() {
                let mut stream = stream.unwrap();
                let mut reader = BufReader::new(stream.try_clone().unwrap());
                let mut first = String::new();
                reader.read_line(&mut first).unwrap();
                let path = first.split(' ').nth(1).unwrap_or("").to_string();
                let mut headers = String::new();
                loop {
                    let mut line = String::new();
                    if reader.read_line(&mut line).unwrap() <= 2 {
                        break;
                    }
                    headers += &line.to_lowercase();
                }
                let length = headers
                    .lines()
                    .find_map(|l| l.strip_prefix("content-length: "))
                    .map_or(0, |n| n.trim().parse().unwrap());
                let mut body = vec![0; length];
                reader.read_exact(&mut body).unwrap();
                let request = Request {
                    path,
                    headers,
                    body: String::from_utf8(body).unwrap(),
                };
                let (status, text) = reply(&request);
                log.lock().unwrap().push(request);
                if status != 0 {
                    let _ = write!(
                        stream,
                        "HTTP/1.1 {status} X\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{text}",
                        text.len()
                    );
                }
            }
        });
        Self { base, seen }
    }

    fn count(&self, path: &str) -> usize {
        self.seen
            .lock()
            .unwrap()
            .iter()
            .filter(|r| r.path == path)
            .count()
    }
}

fn backend(dir: &tempfile::TempDir) -> Backend {
    Backend::with_machine("9.9.9".into(), dir.path().join("state.json"), "a".repeat(64))
}

fn ok(text: &str) -> (u16, String) {
    (200, text.into())
}

const TWO: &str = r#"[{"id":12,"content":"a","via":"","created_at":""},{"id":13,"content":"b","via":"","created_at":""}]"#;

#[test]
fn no_unread_skips_the_message_list_and_identifies_the_client() {
    let dir = tempfile::tempdir().unwrap();
    let mock = Mock::new(|_| ok(r#"{"count":0}"#));
    let (count, fresh) = backend(&dir).poll(&mock.base).unwrap();
    assert_eq!((count, fresh.len()), (0, 0));
    assert_eq!(mock.count("/api/messages"), 0);
    let seen = mock.seen.lock().unwrap();
    assert!(seen[0].headers.contains("x-app-id: nextgesture"));
    assert!(seen[0].headers.contains(&format!("x-machine-id: {}", "a".repeat(64))));
    assert!(seen[0].headers.contains(&format!("x-client-os: {}", std::env::consts::OS)));
}

#[test]
fn polling_never_marks_read_and_failed_acks_survive_restart() {
    let dir = tempfile::tempdir().unwrap();
    let mut acks = 0;
    let mock = Mock::new(move |r| match r.path.as_str() {
        "/api/messages/unread-count" => ok(r#"{"count":2}"#),
        "/api/messages" => ok(TWO),
        _ => {
            acks += 1;
            if acks == 1 { (503, String::new()) } else { ok(r#"{"ok":true}"#) }
        }
    });
    let first = backend(&dir);
    assert_eq!(first.poll(&mock.base).unwrap().1.len(), 2);
    assert_eq!(first.poll(&mock.base).unwrap().1.len(), 0);
    assert_eq!(mock.count("/api/messages/ack"), 0);

    first.inbox.viewed(&first.scope(&mock.base), &[12]);
    assert_eq!(first.flush(&mock.base).unwrap_err(), "server_error");
    drop(first);

    let second = backend(&dir);
    let (_, fresh) = second.poll(&mock.base).unwrap();
    assert!(fresh.is_empty());
    assert!(second.inbox.pending(&second.scope(&mock.base)).is_empty());
    let seen = mock.seen.lock().unwrap();
    let sent = seen.iter().rfind(|r| r.path == "/api/messages/ack").unwrap();
    assert_eq!(sent.body, r#"{"ids":[12]}"#);
}

#[test]
fn statuses_map_to_actionable_errors() {
    let dir = tempfile::tempdir().unwrap();
    for (status, expected) in [
        (403, "forbidden"),
        (429, "rate_limited"),
        (502, "server_error"),
        (400, "rejected"),
        (0, "offline"),
    ] {
        let mock = Mock::new(move |_| (status, String::new()));
        assert_eq!(backend(&dir).poll(&mock.base).unwrap_err(), expected);
    }
}

#[test]
fn lost_submit_results_are_checked_against_history() {
    let dir = tempfile::tempdir().unwrap();
    // 服务端存下了，但回应丢失
    let mock = Mock::new(|r| match r.path.as_str() {
        "/api/chat" => ok(r#"[{"type":"user","id":8,"content":"hello","created_at":""}]"#),
        _ => (0, String::new()),
    });
    let backend = backend(&dir);
    backend.submit(&mock.base, "me", "hello", 7, false).unwrap();
    backend.submit(&mock.base, "me", "hello", 7, true).unwrap();
    assert_eq!(mock.count("/api/feature-request"), 1);
    // 更早的同样内容不算
    assert!(backend.submit(&mock.base, "me", "hello", 8, true).is_err());
}

#[test]
fn rejected_submit_is_not_retried() {
    let dir = tempfile::tempdir().unwrap();
    let mock = Mock::new(|_| (403, String::new()));
    let result = backend(&dir).submit(&mock.base, "me", "hello", 0, false);
    assert_eq!(result.unwrap_err(), "forbidden");
    assert_eq!(mock.seen.lock().unwrap().len(), 1);
}

#[test]
fn chat_shows_locally_viewed_replies_as_read() {
    let dir = tempfile::tempdir().unwrap();
    let mock = Mock::new(|_| {
        ok(r#"[{"type":"user","id":12,"content":"q","created_at":""},{"type":"admin","id":12,"content":"a","created_at":"","is_read":false}]"#)
    });
    let backend = backend(&dir);
    backend.inbox.viewed(&backend.scope(&mock.base), &[12]);
    let chat = backend.chat(&mock.base).unwrap();
    assert!(!chat[0].is_read && chat[1].is_read);
}

#[test]
fn only_https_or_loopback_is_allowed() {
    assert!(secure("https://software.sayhey.top"));
    assert!(secure("http://127.0.0.1:8080"));
    assert!(!secure("http://software.sayhey.top"));
    assert!(!secure("http://localhost:80@evil.test"));
}
