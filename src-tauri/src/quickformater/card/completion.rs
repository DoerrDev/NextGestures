use anyhow::{Result, ensure};

use crate::i18n;

use super::{Kind, Mode};
use crate::quickformater::{clean_output, split_notes};

pub(super) enum Completion {
    Card(Kind, String, u32),
    Silent,
}

/// 处理 AI 回复：开启说明时拆出 `<notes>`；替换模式先尝试粘贴正文，粘贴不了再改为卡片显示
pub(super) fn complete(
    mode: Mode,
    source: &str,
    output: &str,
    replace: impl FnOnce(&str) -> bool,
) -> Result<Completion> {
    let (body, notes) = if mode.notes {
        split_notes(output)
    } else {
        (output, "")
    };
    let text = clean_output(source, body);
    ensure!(!text.trim().is_empty(), i18n::t("c.ai.empty"));
    if mode.replace {
        if text == source {
            return Ok(if mode.notes {
                Completion::Card(Kind::Info, i18n::t("c.card.alreadyNatural").into(), 2500)
            } else {
                Completion::Silent
            });
        }
        if replace(&text) {
            return Ok(if notes.is_empty() {
                Completion::Silent
            } else {
                Completion::Card(Kind::Tutor, notes.to_owned(), 0)
            });
        }
    }
    let mut result = text.trim().to_owned();
    if !notes.is_empty() {
        result.push_str("\n\n");
        result.push_str(notes);
    }
    Ok(Completion::Card(Kind::Result, result, 0))
}

#[cfg(test)]
mod tests {
    use super::*;

    const REPLACE: Mode = Mode {
        index: 0,
        replace: true,
        notes: false,
    };
    const REPLACE_NOTES: Mode = Mode {
        index: 0,
        replace: true,
        notes: true,
    };
    const BUBBLE_NOTES: Mode = Mode {
        index: 0,
        replace: false,
        notes: true,
    };

    #[test]
    fn replace_without_notes_preserves_literal_output_and_falls_back_to_a_card() {
        let output = "正文\n<notes>\n代码";
        let result = complete(REPLACE, "原文", output, |body| {
            assert_eq!(body, output);
            false
        })
        .unwrap();
        assert!(matches!(result, Completion::Card(Kind::Result, text, _) if text == output));
        assert!(matches!(
            complete(REPLACE, "原文", output, |_| true).unwrap(),
            Completion::Silent
        ));
    }

    #[test]
    fn notes_are_split_off_and_only_the_body_is_pasted() {
        let result = complete(
            REPLACE_NOTES,
            "  he go",
            "He goes\r\n<notes>\r\n主语是第三人称单数。",
            |text| {
                assert_eq!(text, "  He goes");
                true
            },
        )
        .unwrap();
        assert!(
            matches!(result, Completion::Card(Kind::Tutor, notes, 0) if notes == "主语是第三人称单数。")
        );

        let no_paste = complete(REPLACE_NOTES, "helo", "Hello\n<notes>\n拼写", |_| false).unwrap();
        assert!(
            matches!(no_paste, Completion::Card(Kind::Result, text, 0) if text == "Hello\n\n拼写")
        );

        let bubble = complete(BUBBLE_NOTES, "x", "译文\n<notes>\n说明", |_| {
            panic!("bubble never pastes")
        })
        .unwrap();
        assert!(
            matches!(bubble, Completion::Card(Kind::Result, text, 0) if text == "译文\n\n说明")
        );
    }

    #[test]
    fn unchanged_text_is_silent_unless_notes_are_on() {
        let silent = complete(REPLACE, "Hello", "Hello", |_| {
            panic!("unchanged text should not be pasted")
        })
        .unwrap();
        assert!(matches!(silent, Completion::Silent));
        let info = complete(REPLACE_NOTES, "Hello", "Hello", |_| {
            panic!("unchanged text should not be pasted")
        })
        .unwrap();
        assert!(matches!(info, Completion::Card(Kind::Info, _, 2500)));
    }
}
