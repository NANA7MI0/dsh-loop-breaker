/** 空转接线测试：假流走一遍 llm/stream 守卫，看它会不会记账、轮末会不会推提醒。 */
import { createStreamGuard } from "./lib/stream-guard.js";
import { reviveTurn } from "./lib/resume.js";

const config = {
  fragments: new Set(),
  threshold: 3,
  inlineRepeat: false,
  cycleEnabled: true,
  maxPeriod: 160,
  minSpan: 480,
  langCheckEnabled: false,
  minEnglishLetters: 30,
  escalateAfter: 3,
  resumeText: "复读：{命中}",
  escalateText: "升级：{次数}",
  langText: "语言：{类型}",
  resumeSummary: "已打断思考循环",
  escalateSummary: "已打断多次",
  langSummary: "已打断非中文思考",
  maxThinkingSteps: 3,
  minReasoningChars: 10,
  similarityThreshold: 0.8,
  maxFires: 4,
  stallText: "你连续 {步数} 步只在推理、没有产出。停止空转，直接执行下一步或把结论落盘。",
  stallSummary: "已打断纯推理空转",
};

let pass = 0, fail = 0;
function t(name, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  console.log((ok ? "  OK  " : "  FAIL") + "  " + name);
  if (!ok) { console.log("      实际: " + JSON.stringify(got)); console.log("      期望: " + JSON.stringify(want)); }
  ok ? pass++ : fail++;
}

function freshState() {
  return { pending: new Set(), lastHit: new Map(), rounds: new Map(), stalls: new Map(), stallHits: new Map() };
}

async function* oneStream(chunks) { for (const c of chunks) yield c; }

async function runStep(state, sid, chunks) {
  const guard = createStreamGuard(state, () => config, () => {}, () => {});
  const gen = guard({ sessionId: sid }, () => oneStream(chunks));
  const out = [];
  for await (const c of gen) out.push(c);
  return out;
}

const texts = [
  "先确认当前状态，再决定下一步做什么，这里没有重复的句子。",
  "检查一下输入参数的范围，然后看看输出格式对不对，再动手。",
  "把刚才的结论和实测结果对一下，确认没有遗漏，再继续推进。",
];

console.log("════ 场景一：连续三步只推理 ════");
{
  const st = freshState();
  for (const text of texts) {
    await runStep(st, "s-stall", [{ type: "reasoning-delta", index: 0, text }]);
  }
  t("第三步后记了空转", st.stallHits.get("s-stall"), "reasoning-only");
  t("排了续跑", st.pending.has("s-stall"), true);
  const pushed = [];
  reviveTurn(st, { session: { id: "s-stall" }, steer: (m) => pushed.push(m) }, config);
  const body = pushed.map((m) => (m.content || []).map((b) => b.text || "").join("")).join("|");
  t("推了一条提醒", pushed.length, 1);
  t("文案是空转", body.includes("只在推理"), true);
  console.log("      实际文案: " + body);
}

console.log();
console.log("════ 场景二：带正文的步骤不算空转 ════");
{
  const st = freshState();
  for (const text of texts) {
    await runStep(st, "s-text", [
      { type: "reasoning-delta", index: 0, text },
      { type: "text-delta", index: 1, text: "好，我直接执行。" },
    ]);
  }
  t("没有记空转", st.stallHits.get("s-text"), undefined);
  t("没有排队", st.pending.has("s-text"), false);
}

console.log();
console.log("════ 场景三：带工具调用不算空转 ════");
{
  const st = freshState();
  for (const text of texts) {
    await runStep(st, "s-tool", [
      { type: "reasoning-delta", index: 0, text },
      { type: "tool-call-delta", index: 1, delta: { name: "read" } },
    ]);
  }
  t("没有记空转", st.stallHits.get("s-tool"), undefined);
}

console.log();
console.log("════ 场景四：中间有一步产出就清零 ════");
{
  const st = freshState();
  await runStep(st, "s-mix", [{ type: "reasoning-delta", index: 0, text: texts[0] }]);
  await runStep(st, "s-mix", [{ type: "reasoning-delta", index: 0, text: texts[1] }]);
  await runStep(st, "s-mix", [
    { type: "reasoning-delta", index: 0, text: texts[2] },
    { type: "text-delta", index: 1, text: "执行。" },
  ]);
  await runStep(st, "s-mix", [{ type: "reasoning-delta", index: 0, text: texts[0] }]);
  t("没有触发", st.stallHits.get("s-mix"), undefined);
}

console.log();
console.log(pass + " 通过 / " + fail + " 失败");
if (fail > 0) process.exitCode = 1;
