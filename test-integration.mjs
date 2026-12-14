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
import { createStreamGuard } from "./lib/stream-guard.js";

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
const both = ["好。", "执行。", "继续。"].join(NL) + NL + "我先看一下這個文件的結構與實際情況，然後決定要改哪裡、怎麼驗證、怎麼回滾。";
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
console.log("════ 场景六：跨调用复述，流层截断 ════");
const crossA = Array.from({ length: 8 }, (_, i) => "第" + i + "步：检查文件第" + i + "行，记下当前状态，再确认下一处需要核对的地方是否一致。").join("");
const crossB = crossA + "接下来直接把结论写进交接说明，然后开始修改。";
const crossC = Array.from({ length: 8 }, (_, i) => "新的第" + i + "段：打开模块第" + i + "个导出，对比调用方传入的参数，确认边界条件都覆盖到了。").join("");
const crossConfig = {
  ...config,
  fragments: new Set(),
  cycleEnabled: false,
  langCheckEnabled: false,
  minReasoningChars: 200,
  similarityThreshold: 0.8,
  maxThinkingSteps: 99,
  maxFires: 4,
};
const crossHalf = Math.floor(crossB.length / 2);

async function runStream(state, sid, chunks, cfg = crossConfig) {
  const guard = createStreamGuard(state, () => cfg, () => {}, (id, hits) => markHit(state, id, hits));
  const gen = guard({ sessionId: sid }, async function* () {
    for (const c of chunks) yield c;
  });
  const out = [];
  for await (const c of gen) out.push(c);
  return out;
}

{
  const st = { pending: new Set(), lastHit: new Map(), rounds: new Map(), stalls: new Map(), stallHits: new Map(), crossCalls: new Map() };

  // 第一步：正常推理，带正文收尾。这一步的材料要被记住。
  await runStream(st, "s-cross", [
    { type: "reasoning-delta", index: 0, text: crossA.slice(0, crossHalf) },
    { type: "reasoning-delta", index: 0, text: crossA.slice(crossHalf) },
    { type: "text-delta", index: 1, text: "先看一下。" },
  ]);
  t("第一步没有触发续跑", st.pending.has("s-cross"), false);

  // 第二步：把第一步的材料整段重述一遍再补一句，应当当场截断。
  const out2 = await runStream(st, "s-cross", [
    { type: "reasoning-delta", index: 0, text: crossB.slice(0, crossHalf) },
    { type: "reasoning-delta", index: 0, text: crossB.slice(crossHalf) },
    { type: "reasoning-delta", index: 0, text: "这段不该被输出。" },
  ]);
  t("第二步被截断，补了 finish", out2.some((c) => c.type === "finish"), true);
  t("finish 是正常收尾（stop）", out2.find((c) => c.type === "finish")?.reason.kind, "stop");
  t("截断后不再透传后续块", out2.map((c) => c.text || "").join("").includes("这段不该"), false);
  t("命中类型记为 restated", st.lastHit.get("s-cross")?.[0]?.kind, "restated");
  t("排队了续跑", st.pending.has("s-cross"), true);
  t("没有误记空转", st.stallHits.get("s-cross"), undefined);

  const a6 = fakeAgent("s-cross");
  reviveTurn(st, a6.agent, crossConfig);
  t("推了一条复述提醒", a6.pushed.length, 1);
  t("文案提到与上一步重复", textOf(a6.pushed[0]).includes("与上一步重复"), true);
  t("文案沿用原有复读措辞", textOf(a6.pushed[0]).includes("停止空转"), true);
  console.log("      实际文案: " + textOf(a6.pushed[0]));

  // 第三步：全新内容，正常延续，不该再截。
  const out3 = await runStream(st, "s-cross", [
    { type: "reasoning-delta", index: 0, text: crossC },
    { type: "text-delta", index: 1, text: "执行。" },
  ]);
  t("正常延续不截断（没有 block-end）", out3.some((c) => c.type === "block-end"), false);
}

console.log();
console.log("════ 场景七：正文刷屏截断后，下一步的复述仍能判 ════");
{
  const spamTemplate = "同一段话在正文里反复出现，用来触发正文刷屏的周期性判定，直到长度够为止。".repeat(10).slice(0, 500);
  const spam = spamTemplate + spamTemplate;
  const stepD = Array.from({ length: 8 }, (_, i) => "D 第" + i + "步：打开配置第" + i + "项，记录默认值，再核对面板里的上限是否一致。").join("");
  const stepD2 = stepD + "接下来把差异写进说明，然后收尾。";
  // 正文刷屏检测要求 cycleEnabled 开着，这里单独打开；推理侧没有周期重复，不受影响。
  const cfg7 = { ...crossConfig, cycleEnabled: true, maxFires: 4 };
  const st7 = { pending: new Set(), lastHit: new Map(), rounds: new Map(), stalls: new Map(), stallHits: new Map(), crossCalls: new Map() };

  // 步一：正常推理 A，成为步二的上一步。
  await runStream(st7, "s-textcross", [
    { type: "reasoning-delta", index: 0, text: crossA.slice(0, crossHalf) },
    { type: "reasoning-delta", index: 0, text: crossA.slice(crossHalf) },
    { type: "text-delta", index: 1, text: "先看一下。" },
  ], cfg7);

  // 步二：推理 D，然后正文刷屏，触发 cutText 提前结束。
  const step2Chunks = [
    { type: "reasoning-delta", index: 0, text: stepD.slice(0, 150) },
    { type: "reasoning-delta", index: 0, text: stepD.slice(150) },
  ];
  for (let i = 0; i < spam.length; i += 100) step2Chunks.push({ type: "text-delta", index: 1, text: spam.slice(i, i + 100) });
  const out7a = await runStream(st7, "s-textcross", step2Chunks, cfg7);
  t("步二被正文刷屏截断", out7a.some((c) => c.type === "block-end" && c.block?.type === "text"), true);

  // 步三：复述步二的推理 D，应当命中——说明步二的材料被记住了，不是拿步一比较。
  const out7b = await runStream(st7, "s-textcross", [
    { type: "reasoning-delta", index: 0, text: stepD2.slice(0, 150) },
    { type: "reasoning-delta", index: 0, text: stepD2.slice(150) },
  ], cfg7);
  t("步三复述步二，仍能截断", out7b.some((c) => c.type === "finish"), true);
  t("步三命中类型是 restated", st7.lastHit.get("s-textcross")?.[0]?.kind, "restated");
}

console.log();
console.log("════ 场景八：反复复述时 maxFires 预算会用完 ════");
{
  const cfg8 = { ...crossConfig, maxFires: 2 };
  const st8 = { pending: new Set(), lastHit: new Map(), rounds: new Map(), stalls: new Map(), stallHits: new Map(), crossCalls: new Map() };
  const tail = (extra) => [
    { type: "reasoning-delta", index: 0, text: crossA.slice(0, crossHalf) },
    { type: "reasoning-delta", index: 0, text: crossA.slice(crossHalf) + extra },
  ];

  await runStream(st8, "s-budget", tail("先记下来。"), cfg8);
  const out8b = await runStream(st8, "s-budget", tail("补充一句说明甲。"), cfg8);
  t("第一次复述截断", out8b.some((c) => c.type === "finish"), true);
  const out8c = await runStream(st8, "s-budget", tail("补充一句说明乙。"), cfg8);
  t("第二次复述截断", out8c.some((c) => c.type === "finish"), true);
  const out8d = await runStream(st8, "s-budget", tail("补充一句说明丙。"), cfg8);
  t("预算用完，第三次不再截断", out8d.some((c) => c.type === "finish"), false);
  t("预算用完，也不补 block-end", out8d.some((c) => c.type === "block-end"), false);
}

console.log();
console.log(pass + " 通过 / " + fail + " 失败");
process.exit(fail > 0 ? 1 : 0);
