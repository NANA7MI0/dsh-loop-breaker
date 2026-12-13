// 离线分析器测试：造一份假日志，验证统计与形态分类。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "lb-analyze-"));
const dir = path.join(home, "loop-breaker");
fs.mkdirSync(dir, { recursive: true });
const rows = [
  { at: "2026-12-14T01:00:00.000Z", sessionId: "s1", kinds: ["fragment"], detail: "好。" },
  { at: "2026-12-14T01:01:00.000Z", sessionId: "s1", kinds: ["cycle"], detail: "周期性循环 500 字符" },
  { at: "2026-12-14T01:02:00.000Z", sessionId: "s2", kinds: ["lang"], detail: "整段英文" },
  { at: "2026-12-14T01:03:00.000Z", sessionId: "s2", kinds: ["fragment", "lang"], detail: "好。 + 繁体" },
];
fs.writeFileSync(path.join(dir, "hits.jsonl"), rows.map((r) => JSON.stringify(r)).join("\n") + "\n");

const script = path.join(process.cwd(), "scripts", "analyze.mjs");
const out = execFileSync(process.execPath, [script, home], { encoding: "utf8" });

let pass = 0, fail = 0;
function t(name, ok, extra) {
  console.log((ok ? "  OK  " : "  FAIL") + "  " + name);
  if (!ok && extra) console.log("      " + extra);
  ok ? pass++ : fail++;
}
t("总数 4", out.includes("拦截总数：4"));
t("形态 fragment 2", out.includes("fragment: 2"));
t("形态 cycle 1", out.includes("cycle: 1"));
t("形态 lang 2", out.includes("lang: 2"));
t("会话 s1 计 2", out.includes("s1: 2"));
t("最近条目包含 detail", out.includes("周期性循环 500 字符"));

// 没有日志时：输出提示、exit 0。
const emptyHome = fs.mkdtempSync(path.join(os.tmpdir(), "lb-analyze-empty-"));
const out2 = execFileSync(process.execPath, [script, emptyHome], { encoding: "utf8" });
t("没有日志时给出提示", out2.includes("还没有拦截记录"));

console.log();
console.log(pass + " 通过 / " + fail + " 失败");
process.exit(fail ? 1 : 0);