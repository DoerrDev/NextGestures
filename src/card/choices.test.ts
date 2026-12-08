import { describe, expect, it } from "vitest";
import { options, parseChoices, plainText } from "./choices";

const REPLY = `以下是两个版本：
<option title="简洁版">
MTT 的 API 今天下午出现异常，麻烦帮忙排查一下。
</option>
原文偏口语，改成「出现异常」更客观。
<option title='稍完整版'>大家好，MTT 相关的 API 今天下午又出现了异常。</option>
<option>第三版</option>`;

describe("parseChoices", () => {
  it("returns null when the reply has no options", () => {
    expect(parseChoices("只是一段译文", false)).toBeNull();
  });

  it("splits options from notes and trims each part", () => {
    expect(parseChoices(REPLY, false)).toEqual([
      { kind: "note", text: "以下是两个版本：" },
      { kind: "option", title: "简洁版", text: "MTT 的 API 今天下午出现异常，麻烦帮忙排查一下。" },
      { kind: "note", text: "原文偏口语，改成「出现异常」更客观。" },
      { kind: "option", title: "稍完整版", text: "大家好，MTT 相关的 API 今天下午又出现了异常。" },
      { kind: "option", title: "", text: "第三版" },
    ]);
  });

  it("hides half-written tags while streaming", () => {
    expect(parseChoices('<option title="A">甲</option>\n<opt', true)).toEqual([
      { kind: "option", title: "A", text: "甲" },
    ]);
    expect(parseChoices('<option title="A">甲乙</opt', true)).toEqual([
      { kind: "option", title: "A", text: "甲乙" },
    ]);
    expect(parseChoices('<option title="A">', true)).toEqual([{ kind: "option", title: "A", text: "" }]);
    expect(parseChoices("a < b", false)).toBeNull();
  });

  it("keeps an unclosed last option after streaming ends", () => {
    expect(options(parseChoices('<option title="A">甲</option><option>乙', false)!)).toEqual([
      { kind: "option", title: "A", text: "甲" },
      { kind: "option", title: "", text: "乙" },
    ]);
  });
});

describe("plainText", () => {
  it("drops the tags and labels untitled options by position", () => {
    const parts = parseChoices(REPLY, false)!;
    expect(plainText(parts, (n) => `版本 ${n}`)).toBe(
      "以下是两个版本：\n\n简洁版\nMTT 的 API 今天下午出现异常，麻烦帮忙排查一下。\n\n" +
        "原文偏口语，改成「出现异常」更客观。\n\n稍完整版\n大家好，MTT 相关的 API 今天下午又出现了异常。\n\n版本 3\n第三版",
    );
  });
});
