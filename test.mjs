import { detectAll, detect, DEFAULT_FRAGMENTS } from "./lib/detect.js";
import { markHit, settleRound } from "./lib/resume.js";

const NL = String.fromCharCode(10);
const fragments = new Set(DEFAULT_FRAGMENTS.map((f) => f.toLowerCase()));
const base = {
  fragments, threshold: 3, inlineRepeat: false,
  cycleEnabled: true, maxPeriod: 160, minSpan: 480,
  langCheckEnabled: true, minEnglishLetters: 30,
};

function check(name, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  console.log((ok ? "  OK  " : "  FAIL") + "  " + name + "  → " + JSON.stringify(got) + (ok ? "" : "  (期望 " + JSON.stringify(want) + ")"));
  return ok;
}
let pass = 0, fail = 0;
const t = (n, g, w) => (check(n, g, w) ? pass++ : fail++);

console.log("── 单一命中 ──");
t("单句空话（threshold=3，不拦）", detectAll("好。", base).map(h => h.kind), []);
t("连续三次空话", detectAll(["好。", "执行。", "继续。"].join(NL), base).map(h => h.kind), ["fragment"]);
t("正常中文", detectAll("我先看一下这个文件的结构。", base).map(h => h.kind), []);
t("中文夹英文", detectAll("用 subagent 派个活，reasoning_effort 传 low。", base).map(h => h.kind), []);
t("繁体", detectAll("我先看一下這個文件的結構。", base).map(h => h.kind), ["lang"]);
t("纯英文", detectAll("I need to check the file structure first, then decide what to change and make the edits accordingly.", base).map(h => h.kind), ["lang"]);

console.log();
console.log("── 同时命中（关键）──");
const both = ["好。", "执行。", "继续。"].join(NL) + NL + "先看一下這個文件的結構，然後決定改哪裡。";
t("复读 + 繁体，两个都报", detectAll(both, base).map(h => h.kind), ["fragment", "lang"]);

// 纯英文里的复读：短句表里有 "let me go." / "let me do it."，"ok." 不算
const both2 = ("Let me go." + NL).repeat(4) + "I need to check the file structure first, then decide what to change and make the edits accordingly.";
t("英文复读 + 纯英文，两个都报", detectAll(both2, base).map(h => h.kind), ["fragment", "lang"]);

// 中文复读 + 英文长段：语言部分混了中文，不算纯英文，只报复读
const both3 = ["好。", "执行。", "继续。"].join(NL) + NL + "I need to check the file structure first, then decide what to change and make the edits accordingly.";
t("中文复读 + 英文长段（混了中文，只报复读）", detectAll(both3, base).map(h => h.kind), ["fragment"]);

console.log();
console.log("── 兼容旧接口 ──");
t("detect() 返回第一个", detect(both, base)?.kind, "fragment");

console.log();
console.log("── 轮次结算 ──");
const state = { rounds: new Map(), lastHit: new Map() };
markHit(state, "s1", [{ kind: "fragment", detail: "执行。" }]);
t("第 1 轮 → 1", settleRound(state, "s1"), 1);
markHit(state, "s1", [{ kind: "lang", lang: { kind: "traditional", sample: "這" } }]);
t("第 2 轮 → 2", settleRound(state, "s1"), 2);
t("第 3 轮没命中 → 0", settleRound(state, "s1"), 0);

console.log();
console.log(pass + " 通过 / " + fail + " 失败");
process.exit(fail > 0 ? 1 : 0);
