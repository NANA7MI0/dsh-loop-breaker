/**
 * 集成测试：不依赖真实模型流，直接调插件的判定和提醒生成，看完整链路。
 *
 * 覆盖三件之前没验过的事：
 *   ① 纯英文思考会不会拦
 *   ② 复读 + 繁体同时出现，会不会推两条提醒
 *   ③ 中文夹英文术语会不会误伤
 */
import { detectAll } from "./lib/detect.js";
import { markHit, settleRound, reviveTurn } from "./lib/resume.js";
import { DEFAULT_FRAGMENTS } from "./lib/detect.js";

const NL = String.fromCharCode(10);
const config = {
  fragments: new Set(DEFAULT_FRAGMENTS.map((f) => f.toLowerCase())),
  threshold: 3,
  inlineRepeat: false,
  cycleEnabled: true,
  maxPeriod: 160,
  minSpan: 480,
  langCheckEnabled: true,
  minEnglishLetters: 30,
  escalateAfter: 3,
  resumeText: "你正在重复相同的推理而没有行动（命中：{命中}）。停止空转，直接执行下一步，不要再复述。",
  escalateText: "你已经连续 {次数} 轮被打断。先落盘，再压缩上下文。",
  langText: "上一段思考不是简体中文（{类型}），已截断。请用简体中文思考。",
  resumeSummary: "已打断思考循环",
  escalateSummary: "已打断多次",
  langSummary: "已打断非中文思考",
};

let pass = 0, fail = 0;
function t(name, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  console.log((ok ? "  OK  " : "  FAIL") + "  " + name);
  if (!ok) {
    console.log("      实际: " + JSON.stringify(got));
    console.log("      期望: " + JSON.stringify(want));
  }
  ok ? pass++ : fail++;
}

/** 造一个假 agent，记录 steer 推了什么。 */
function fakeAgent(sessionId) {
  const pushed = [];
  return {
    pushed,
    agent: {
      session: { id: sessionId },
      steer: (msg) => pushed.push(msg),
    },
  };
}

/** 从 createUserMessage 的结果里取正文。 */
function textOf(msg) {
  const c = msg && msg.content;
  if (!Array.isArray(c)) return "";
  return c.map((b) => b.text || "").join("");
}

console.log("════ 场景一：纯英文思考 ════");
const english = "I need to check the file structure first, then decide what to change. Let me look at the imports and the exports to understand how this module works, and then I will make the edits.";
const h1 = detectAll(english, config);
t("检测到 lang", h1.map((h) => h.kind), ["lang"]);

const a1 = fakeAgent("s-english");
const st1 = { rounds: new Map(), lastHit: new Map(), pending: new Set() };
st1.pending.add("s-english");
markHit(st1, "s-english", h1);
reviveTurn(st1, a1.agent, config);
t("推了 1 条提醒", a1.pushed.length, 1);
t("文案里提到英文", textOf(a1.pushed[0]).includes("英文"), true);
console.log("      实际文案: " + textOf(a1.pushed[0]));

console.log();
console.log("════ 场景二：复读 + 繁体，两条都要推 ════");
const both = ["好。", "执行。", "继续。"].join(NL) + NL + "我先看一下這個文件的結構，然後決定改哪裡。";
const h2 = detectAll(both, config);
t("检测到 fragment + lang", h2.map((h) => h.kind), ["fragment", "lang"]);

const a2 = fakeAgent("s-both");
const st2 = { rounds: new Map(), lastHit: new Map(), pending: new Set() };
st2.pending.add("s-both");
markHit(st2, "s-both", h2);
reviveTurn(st2, a2.agent, config);
t("推了 2 条提醒", a2.pushed.length, 2);
t("第一条是复读", textOf(a2.pushed[0]).includes("停止空转"), true);
t("第二条是语言", textOf(a2.pushed[1]).includes("不是简体中文"), true);
console.log("      第 1 条: " + textOf(a2.pushed[0]).slice(0, 40) + "…");
console.log("      第 2 条: " + textOf(a2.pushed[1]).slice(0, 40) + "…");

console.log();
console.log("════ 场景三：中文夹英文术语，不能误伤 ════");
const mixed = [
  "用 subagent 派个活，reasoning_effort 传 low。",
  "然后跑 node --check lib/index.js 看语法。",
  "配置文件在 ~/.dsh/profiles/web/cordis.patch.yml 里。",
  "报错原文是 ERR_MODULE_NOT_FOUND，照抄不翻。",
];
for (const text of mixed) {
  const hits = detectAll(text, config);
  t("放行: " + text.slice(0, 20) + "…", hits.map((h) => h.kind), []);
}

console.log();
console.log("════ 场景四：连续三轮升级提醒 ════");
const a3 = fakeAgent("s-escalate");
const st3 = { rounds: new Map(), lastHit: new Map(), pending: new Set() };
for (let round = 1; round <= 3; round++) {
  st3.pending.add("s-escalate");
  markHit(st3, "s-escalate", [{ kind: "fragment", detail: "执行。" }]);
  reviveTurn(st3, a3.agent, config);
}
t("推了 3 条", a3.pushed.length, 3);
t("第 3 条是升级文案", textOf(a3.pushed[2]).includes("连续 3 轮"), true);
console.log("      第 3 条: " + textOf(a3.pushed[2]).slice(0, 50));

console.log();
console.log("════ 场景五：中间插一轮干净的就清零 ════");
const a4 = fakeAgent("s-reset");
const st4 = { rounds: new Map(), lastHit: new Map(), pending: new Set() };
// 第 1 轮命中
st4.pending.add("s-reset");
markHit(st4, "s-reset", [{ kind: "fragment", detail: "执行。" }]);
reviveTurn(st4, a4.agent, config);
// 第 2 轮干净（没有 pending，只结算）
reviveTurn(st4, a4.agent, config);
// 第 3 轮又命中
st4.pending.add("s-reset");
markHit(st4, "s-reset", [{ kind: "fragment", detail: "执行。" }]);
reviveTurn(st4, a4.agent, config);
t("只推了 2 条（干净那轮不推）", a4.pushed.length, 2);
t("第 2 条是普通提醒不是升级", textOf(a4.pushed[1]).includes("连续 3 轮"), false);

console.log();
console.log(pass + " 通过 / " + fail + " 失败");
process.exit(fail > 0 ? 1 : 0);
