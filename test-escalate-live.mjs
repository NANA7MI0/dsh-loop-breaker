// 升级链路流层测试：假流真实触发复读守卫，连续三轮后应升级为「先落盘」提醒。
import { createStreamGuard } from "./lib/stream-guard.js";
import { reviveTurn, markHit } from "./lib/resume.js";

const config = {
  fragments: new Set(["好。", "执行。", "继续。"]),
  threshold: 3, inlineRepeat: false, cycleEnabled: true, maxPeriod: 160, minSpan: 480,
  langCheckEnabled: false, minEnglishLetters: 30, escalateAfter: 3,
  resumeText: "你正在重复相同的推理而没有行动（命中：{命中}）。停止空转，直接执行下一步，不要再复述。",
  escalateText: "你已经连续 {次数} 轮被打断。先落盘，再压缩上下文。",
  langText: "语言：{类型}", resumeSummary: "已打断思考循环", escalateSummary: "已打断多次",
  langSummary: "已打断非中文思考", maxThinkingSteps: 3, minReasoningChars: 2048,
  similarityThreshold: 0.8, maxFires: 4, stallText: "空转:{步数}", stallSummary: "已打断纯推理空转",
};

let pass = 0, fail = 0;
function t(name, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  console.log((ok ? "  OK  " : "  FAIL") + "  " + name);
  if (!ok) { console.log("      实际: " + JSON.stringify(got)); console.log("      期望: " + JSON.stringify(want)); }
  ok ? pass++ : fail++;
}

const state = { pending: new Set(), lastHit: new Map(), rounds: new Map(), stalls: new Map(), stallHits: new Map() };
const pushed = [];
const agent = { session: { id: "s-esc" }, steer: (m) => pushed.push(m) };
const textOf = (m) => (m && m.content ? m.content.map((b) => b.text || "").join("") : "");

async function* src(chunks) { for (const c of chunks) yield c; }

async function hitRound() {
  const guard = createStreamGuard(state, () => config, () => {}, (sid, hits) => markHit(state, sid, hits));
  for await (const _ of guard({ sessionId: "s-esc" }, () => src([
    { type: "reasoning-delta", index: 0, text: "好。\n" },
    { type: "reasoning-delta", index: 0, text: "执行。\n" },
    { type: "reasoning-delta", index: 0, text: "继续。" },
    { type: "reasoning-delta", index: 0, text: "接下来直接动手处理。" },
  ]))) { /* 消费到截断 */ }
  reviveTurn(state, agent, config);
}

async function cleanRound() {
  const guard = createStreamGuard(state, () => config, () => {}, (sid, hits) => markHit(state, sid, hits));
  for await (const _ of guard({ sessionId: "s-esc" }, () => src([
    { type: "reasoning-delta", index: 0, text: "先确认当前状态，再决定下一步做什么。" },
  ]))) { /* 正常流 */ }
  reviveTurn(state, agent, config);
}

console.log("════ 连续三轮：第 1、2 轮普通，第 3 轮升级 ════");
await hitRound();
t("第 1 轮推 1 条", pushed.length, 1);
t("第 1 轮是普通提醒", textOf(pushed[0]).includes("停止空转"), true);

await hitRound();
t("第 2 轮推 1 条", pushed.length, 2);
t("第 2 轮仍是普通提醒", textOf(pushed[1]).includes("停止空转"), true);

await hitRound();
t("第 3 轮推 1 条", pushed.length, 3);
t("第 3 轮升级为落盘提示", textOf(pushed[2]).includes("连续 3 轮"), true);
t("升级文案要求先落盘", textOf(pushed[2]).includes("先落盘"), true);

console.log();
console.log("════ 中间插一轮干净：计数清零，不升级 ════");
pushed.length = 0;
state.rounds.clear();
await hitRound();
await cleanRound();
await hitRound();
t("干净轮后重新计数，仍是普通提醒", textOf(pushed[pushed.length - 1]).includes("停止空转"), true);

console.log();
console.log(pass + " 通过 / " + fail + " 失败");
if (fail > 0) process.exitCode = 1;
