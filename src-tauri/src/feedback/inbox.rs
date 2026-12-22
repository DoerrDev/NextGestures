//! 未读回复：低频轮询、跨重启去重通知、已读确认重试。
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::Duration;

use serde::{Deserialize, Serialize};

/// 后台按 30 秒内有心跳算在线，所以正常间隔要短于 30 秒
const POLL_INTERVAL: Duration = Duration::from_secs(20);
const MAX_BACKOFF: Duration = Duration::from_secs(600);
/// 应用未开放反馈时几乎不再请求，等用户手动刷新
const FORBIDDEN_INTERVAL: Duration = Duration::from_secs(1800);

/// 连续失败 `failures` 次后，下一次请求前要等多久
pub fn delay(failures: u32, error: Option<&str>) -> Duration {
    match error {
        None => POLL_INTERVAL,
        Some("forbidden") => FORBIDDEN_INTERVAL,
        Some(_) => (POLL_INTERVAL * 2u32.pow(failures.clamp(1, 5))).min(MAX_BACKOFF),
    }
}

#[derive(Debug, Clone, Deserialize)]
pub struct Message {
    pub id: i64,
    pub content: String,
}

#[derive(Debug, Default, PartialEq, Serialize, Deserialize)]
struct Saved {
    /// 服务地址 + 应用 + 设备；换了任意一个，旧的消息 id 就不再适用
    scope: String,
    notified: Vec<i64>,
    pending_ack: Vec<i64>,
    /// 上次查询时还没看过的回复
    #[serde(skip)]
    unread: Vec<i64>,
}

pub struct Inbox {
    path: PathBuf,
    saved: Mutex<Saved>,
}

impl Inbox {
    pub fn load(path: PathBuf) -> Self {
        let saved = std::fs::read(&path)
            .ok()
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or_default();
        Self { path, saved: Mutex::new(saved) }
    }

    fn update<T>(&self, scope: &str, change: impl FnOnce(&mut Saved) -> T) -> T {
        let mut saved = self.saved.lock().unwrap();
        if saved.scope != scope {
            *saved = Saved { scope: scope.into(), ..Default::default() };
        }
        let before = (saved.notified.clone(), saved.pending_ack.clone());
        let result = change(&mut saved);
        if before != (saved.notified.clone(), saved.pending_ack.clone())
            && let Err(error) = self.write(&saved)
        {
            log::warn!("保存反馈通知状态失败: {error:#}");
        }
        result
    }

    fn write(&self, saved: &Saved) -> anyhow::Result<()> {
        use std::io::Write;
        let dir = self.path.parent().unwrap_or(std::path::Path::new("."));
        std::fs::create_dir_all(dir)?;
        let mut file = tempfile::NamedTempFile::new_in(dir)?;
        file.write_all(&serde_json::to_vec(saved)?)?;
        file.persist(&self.path)?;
        Ok(())
    }

    pub fn pending(&self, scope: &str) -> Vec<i64> {
        self.update(scope, |s| s.pending_ack.clone())
    }

    /// 记下用户看过的回复，返回剩余未读数
    pub fn viewed(&self, scope: &str, ids: &[i64]) -> usize {
        self.update(scope, |s| {
            for id in ids {
                if !s.pending_ack.contains(id) {
                    s.pending_ack.push(*id);
                }
            }
            s.unread.retain(|id| !ids.contains(id));
            s.unread.len()
        })
    }

    pub fn acked(&self, scope: &str, ids: &[i64]) {
        self.update(scope, |s| s.pending_ack.retain(|id| !ids.contains(id)));
    }

    /// 输入服务端的全部未读，返回仍未读的数量和还没提醒过的消息
    pub fn receive(&self, scope: &str, unread: Vec<Message>) -> (usize, Vec<Message>) {
        self.update(scope, |s| {
            let ids: Vec<i64> = unread.iter().map(|m| m.id).collect();
            // 已读的消息不会再出现，不必一直保存
            s.notified.retain(|id| ids.contains(id));
            let left: Vec<Message> = unread
                .into_iter()
                .filter(|m| !s.pending_ack.contains(&m.id))
                .collect();
            s.unread = left.iter().map(|m| m.id).collect();
            let count = left.len();
            let mut fresh = Vec::new();
            for m in left {
                if !s.notified.contains(&m.id) {
                    s.notified.push(m.id);
                    fresh.push(m);
                }
            }
            (count, fresh)
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn messages(ids: &[i64]) -> Vec<Message> {
        ids.iter().map(|&id| Message { id, content: id.to_string() }).collect()
    }
    fn ids(messages: &[Message]) -> Vec<i64> {
        messages.iter().map(|m| m.id).collect()
    }

    #[test]
    fn notifies_once_across_restarts_and_keeps_failed_acks() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("state.json");
        let inbox = Inbox::load(path.clone());
        let (count, fresh) = inbox.receive("a", messages(&[1, 2]));
        assert_eq!((count, ids(&fresh)), (2, vec![1, 2]));
        assert_eq!(inbox.viewed("a", &[1, 1]), 1);

        let inbox = Inbox::load(path);
        assert_eq!(inbox.pending("a"), [1]);
        let (count, fresh) = inbox.receive("a", messages(&[1, 2, 3]));
        assert_eq!((count, ids(&fresh)), (2, vec![3]));
        inbox.acked("a", &[1]);
        assert!(inbox.pending("a").is_empty());
        assert_eq!(inbox.receive("a", messages(&[])).0, 0);
    }

    #[test]
    fn scopes_do_not_share_ids() {
        let dir = tempfile::tempdir().unwrap();
        let inbox = Inbox::load(dir.path().join("state.json"));
        inbox.receive("app-a:device", messages(&[1]));
        inbox.viewed("app-a:device", &[1]);
        let (count, fresh) = inbox.receive("app-b:device", messages(&[1]));
        assert_eq!((count, fresh.len()), (1, 1));
    }

    #[test]
    fn backoff_is_bounded() {
        assert_eq!(delay(0, None), POLL_INTERVAL);
        assert_eq!(delay(1, Some("offline")).as_secs(), 40);
        assert_eq!(delay(99, Some("rate_limited")), MAX_BACKOFF);
        assert_eq!(delay(1, Some("forbidden")), FORBIDDEN_INTERVAL);
    }
}
