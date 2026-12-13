// 正文刷屏的流层测试：假流模拟正文，验证「判周期 → 截断 → 补 finish」整条路径。
import { createStreamGuard } from "./lib/stream-guard.js";

const config = {
  fragments: new Set(), threshold: 3, inlineRepeat: false, cycleEnabled: true,
  maxPeriod: 512, minSpan: 480, langCheckEnabled: true, minEnglishLetters: 30,
  escalateAfter: 3, resumeText: "复读:{命中}", escalateText: "升级:{次数}", langText: "语言:{类型}",
  resumeSummary: "已打断思考循环", escalateSummary: "已打断多次", langSummary: "已打断非中文思考",
  maxThinkingSteps: 3, minReasoningChars: 2048, similarityThreshold: 0.8, maxFires: 4,
  stallText: "空转:{步数}", stallSummary: "已打断纯推理空转",
  textRepeatEnabled: true, textRepeatSummary: "已打断正文刷屏",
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

async function run(chunks, cfg = config) {
  const state = freshState();
  const hits = [];
  const guard = createStreamGuard(state, () => cfg, () => {}, (sid, h) => hits.push(...h));
  const out = [];
  for await (const c of guard({ sessionId: "s-text" }, () => source(chunks))) out.push(c);
  return { out, state, hits };
}

const unit = "这一句是正文里反复刷屏的内容，用来模拟模型卡在同一个说法上不断重复输出。" +
  "正常情况下不会出现这么长的一段完全一样的文字，所以它被判定为刷屏是合理的。";
// 长度要越过 minSpan（480），否则判定器根本没资格判——不是没检测到，是没到门槛。
const spam = (unit + "补充一句让单段超过门槛，确保周期判定有机会启动。").repeat(5);

console.log("════ 场景一：正文周期重复 → 应截断 ════");
{
  const chunks = [];
  for (let i = 0; i < spam.length; i += 80) chunks.push({ type: "text-delta", index: 0, text: spam.slice(i, i + 80) });
  const r = await run(chunks, { ...config, maxPeriod: 512 });
  const last = r.out[r.out.length - 1];
  t("命中了周期", r.hits.map(h => h.kind), ["cycle"]);
  t("最后一块是 finish", last && last.type, "finish");
  t("补了正文 block-end", r.out.some(c => c.type === "block-end" && c.block && c.block.type === "text"), true);
  t("排了续跑", r.state.pending.has("s-text"), true);
}

console.log();
console.log("════ 场景二：正常正文（不重复）→ 不截断 ════");
{
  const chunks = [];
  for (let i = 0; i < 12; i++) chunks.push({ type: "text-delta", index: 0, text: "第" + i + "条：不同的内容，逐条说明，不构成重复。" });
  const r = await run(chunks);
  t("没有命中", r.hits.length, 0);
  t("最后一块不是 finish", r.out[r.out.length - 1] && r.out[r.out.length - 1].type !== "finish", true);
}

console.log();
console.log("════ 场景三：关掉正文刷屏 → 不截断 ════");
{
  const chunks = [];
  for (let i = 0; i < spam.length; i += 80) chunks.push({ type: "text-delta", index: 0, text: spam.slice(i, i + 80) });
  const r = await run(chunks, { ...config, textRepeatEnabled: false });
  t("关掉后没有命中", r.hits.length, 0);
  t("没有补 finish", r.out.some(c => c.type === "finish"), false);
}

console.log();
console.log("════ 场景四：放宽 maxPeriod 的正文边界（512 能看见、160 看不见） ════");
{
  // 500 字符整段刷两遍：跨度 1000 ≥ 2×500，512 下命中；160 下周期够不着。
  const block = "这是一段大约五百字的正文内容，用来验证放宽周期上限之后正文侧的边界行为。" +
    "正常写作不会把同一段五百字原样重复两遍，所以命中它属于真重复，不是误伤。".repeat(8);
  const chunks = [];
  for (let i = 0; i < (block + block).length; i += 120) chunks.push({ type: "text-delta", index: 0, text: (block + block).slice(i, i + 120) });
  const r512 = await run(chunks, { ...config, maxPeriod: 512 });
  const r160 = await run(chunks, { ...config, maxPeriod: 160 });
  t("512 下截断", r512.hits.length > 0, true);
  t("160 下不截断（放宽带来的新覆盖）", r160.hits.length, 0);
}

console.log();
console.log(pass + " 通过 / " + fail + " 失败");
process.exit(fail ? 1 : 0);