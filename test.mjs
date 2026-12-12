import { detect, trailingCycle, DEFAULT_FRAGMENTS } from "./lib/detect.js";
import { markHit, settleRound } from "./lib/resume.js";

const NL = String.fromCharCode(10);
const fragments = new Set(DEFAULT_FRAGMENTS.map((f) => f.toLowerCase()));
const base = { fragments, threshold: 3, inlineRepeat: false, cycleEnabled: true, maxPeriod: 160, minSpan: 480 };

function check(name, got, want) {
  const ok = got === want;
  console.log((ok ? "  OK  " : "  FAIL") + "  " + name + "  → " + got + (ok ? "" : "  (期望 " + want + ")"));
  return ok;
}

let pass = 0, fail = 0;
const t = (n, g, w) => (check(n, g, w) ? pass++ : fail++);

console.log("── 判定 ──");
t("单句空话（threshold=3，不该拦）", detect("好。", base)?.kind ?? "null", "null");
t("连续三次空话（该拦）", detect(["好。", "执行。", "继续。"].join(NL), base)?.kind ?? "null", "fragment");
t("正常思考", detect("我先看一下这个文件的结构，然后决定改哪里。", base)?.kind ?? "null", "null");
const cycleText = ("Let me check the file." + NL).repeat(30);
t("周期性重复", detect(cycleText, base)?.kind ?? "null", "cycle");

console.log();
console.log("── 轮次结算 ──");
const state = { rounds: new Map() };

// 第 1 轮：被打断
markHit(state, "s1");
t("第 1 轮有命中 → 结算为 1", settleRound(state, "s1"), 1);

// 第 2 轮：又被打断
markHit(state, "s1");
t("第 2 轮也有命中 → 结算为 2", settleRound(state, "s1"), 2);

// 第 3 轮：没被打断 → 清零
t("第 3 轮没命中 → 清零", settleRound(state, "s1"), 0);

// 第 4 轮：重新开始
markHit(state, "s1");
t("第 4 轮命中 → 重新从 1 算", settleRound(state, "s1"), 1);

// 一轮里命中多次，只算一轮
markHit(state, "s2");
markHit(state, "s2");
markHit(state, "s2");
t("一轮命中三次也只算 1 轮", settleRound(state, "s2"), 1);

// 不同会话互不影响
const r1 = state.rounds.get("s1");
const r2 = state.rounds.get("s2");
t("s1 和 s2 是不同对象", r1 !== r2 ? "不同" : "同一个", "不同");
t("s1 连续 1 轮、s2 也是 1 轮（各算各的）", String(r1.consecutive) + "/" + String(r2.consecutive), "1/1");

console.log();
console.log(pass + " 通过 / " + fail + " 失败");
process.exit(fail > 0 ? 1 : 0);
