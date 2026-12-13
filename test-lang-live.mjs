// 语言拦截的流层测试：假流模拟模型思考，验证「判英文 → 截断 → 补 finish」整条路径。
import { createStreamGuard } from "./lib/stream-guard.js";

const config = {
  fragments: new Set(), threshold: 3, inlineRepeat: false, cycleEnabled: true,
  maxPeriod: 160, minSpan: 480, langCheckEnabled: true, minEnglishLetters: 30,
  escalateAfter: 3, resumeText: "复读:{命中}", escalateText: "升级:{次数}", langText: "语言:{类型}",
  resumeSummary: "已打断思考循环", escalateSummary: "已打断多次", langSummary: "已打断非中文思考",
  maxThinkingSteps: 3, minReasoningChars: 2048, similarityThreshold: 0.8, maxFires: 4,
  stallText: "空转:{步数}", stallSummary: "已打断纯推理空转",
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
async function* source(chunks) { for (const c of chunks) yield c; }

async function run(chunks) {
  const state = freshState();
  const hits = [];
  const guard = createStreamGuard(state, () => config, () => {}, (sid, h) => hits.push(...h));
  const out = [];
  for await (const c of guard({ sessionId: "s-lang" }, () => source(chunks))) out.push(c);
  return { out, state, hits };
}

console.log("════ 场景一：英文思考超过门槛 → 应截断 ════");
{
  const chunks = [
    { type: "reasoning-delta", index: 0, text: "Let me think about this carefully. " },
    { type: "reasoning-delta", index: 0, text: "I should check the imports first and then decide. " },
    { type: "reasoning-delta", index: 0, text: "This is still English and keeps going. " },
    { type: "reasoning-delta", index: 0, text: "One more sentence to be safe. " },
  ];
  const r = await run(chunks);
  const last = r.out[r.out.length - 1];
  t("命中了语言", r.hits.map(h => h.kind), ["lang"]);
  t("最后一块是 finish", last && last.type, "finish");
  t("finish 原因是 stop", last && last.reason && last.reason.kind, "stop");
  t("补了 block-end", r.out.some(c => c.type === "block-end"), true);
  t("排了续跑", r.state.pending.has("s-lang"), true);
  console.log("      输出块数 " + r.out.length + "，最后两块 " + JSON.stringify(r.out.slice(-2)));
}

console.log();
console.log("════ 场景二：英文太短 → 不截断 ════");
{
  const chunks = [
    { type: "reasoning-delta", index: 0, text: "Hi there. " },
    { type: "reasoning-delta", index: 0, text: "好，继续用中文。 " },
  ];
  const r = await run(chunks);
  t("没命中", r.hits.length, 0);
  t("没有 finish", r.out.some(c => c.type === "finish"), false);
  t("原样透传", r.out.length, 2);
}

console.log();
console.log("════ 场景三：繁体思考 → 应截断 ════");
{
  const chunks = [
    { type: "reasoning-delta", index: 0, text: "我先看一下這個文件的結構，" },
    { type: "reasoning-delta", index: 0, text: "然後決定要改哪裡，這樣比較穩。" },
  ];
  const r = await run(chunks);
  const last = r.out[r.out.length - 1];
  t("命中了语言", r.hits.map(h => h.kind), ["lang"]);
  t("最后是 finish", last && last.type, "finish");
  console.log("      命中详情 " + JSON.stringify(r.hits));
}

console.log();
console.log("════ 场景四：中文思考 → 不截断 ════");
{
  const chunks = [
    { type: "reasoning-delta", index: 0, text: "先确认当前状态，再决定下一步做什么。" },
    { type: "reasoning-delta", index: 0, text: "这里没有重复，也没有外文。" },
  ];
  const r = await run(chunks);
  t("没命中", r.hits.length, 0);
  t("没有 finish", r.out.some(c => c.type === "finish"), false);
}

console.log();
console.log(pass + " 通过 / " + fail + " 失败");
if (fail > 0) process.exitCode = 1;
