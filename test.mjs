import { detectAll, detect, DEFAULT_FRAGMENTS } from "./lib/detect.js";
import { CrossCallDetector } from "./lib/cross-call.js";
import { markHit, settleRound } from "./lib/resume.js";
import { isLangExempt } from "./lib/thinking-lang.js";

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
// 流式输出到一半时 ``` 代码块还没闭合：里面的命令/URL/token 不能当自然语言，否则会被误判成中英混杂。
t("流式未闭合代码块（提交+推送命令）", detectAll("提交成功（c4b4401）。现在打 tag 并 push：\n```\nT=$(cat ~/.dsh/gh-token)\ngit -c credential.helper= push \"https://NANA7MI0:${T}@github.com/NANA7MI0/dsh-compaction-weave.git\" HEAD:main 2>&1 | sed -E 's|ghp_[A-Za-z0-9_]|<token>|g'\ngit -c credential.helper=", base).map(h => h.kind), []);
t("流式未闭合行内代码", detectAll("接下来执行 `git -c credential.helper= push https://NANA7MI0:x@github.com/NANA7MI0/x.git HEAD:main", base).map(h => h.kind), []);
t("token/变量/裸域名不算混杂", detectAll("把 ghp_AbCdEf0123456789 与 ${TOKEN} 收到 github.com 的 remote，跑 git push 后看 remote branch。", base).map(h => h.kind), []);
// 繁体从 2026-12-14 起要过双门槛（≥8 个繁体字且占比 ≥8%），样本相应加长。
t("繁体", detectAll("我先看一下這個文件的結構與實際情況，然後決定要改哪裡、怎麼驗證。", base).map(h => h.kind), ["lang"]);
t("纯英文", detectAll("I need to check the file structure first, then decide what to change and make the edits accordingly.", base).map(h => h.kind), ["lang"]);

console.log();
console.log("── 同时命中（关键）──");
const both = ["好。", "执行。", "继续。"].join(NL) + NL + "先看一下這個文件的結構與實際情況，然後決定要改哪裡、怎麼驗證、怎麼回滾。";
t("复读 + 繁体，两个都报", detectAll(both, base).map(h => h.kind), ["fragment", "lang"]);

// 纯英文里的复读：短句表里有 "let me go." / "let me do it."，"ok." 不算
const both2 = ("Let me go." + NL).repeat(4) + "I need to check the file structure first, then decide what to change and make the edits accordingly.";
t("英文复读 + 纯英文，两个都报", detectAll(both2, base).map(h => h.kind), ["fragment", "lang"]);

// 中文复读 + 英文长段：混了中文但夹着整句英文，按中英混杂报语言
const both3 = ["好。", "执行。", "继续。"].join(NL) + NL + "I need to check the file structure first, then decide what to change and make the edits accordingly.";
t("中文复读 + 英文长段（中英混杂，两个都报）", detectAll(both3, base).map(h => h.kind), ["fragment", "lang"]);

console.log();
console.log("── 兼容旧接口 ──");
t("detect() 返回第一个", detect(both, base)?.kind, "fragment");

console.log();
console.log("── 周期性判定（上限 512）──");
// 232 字符的模板重复 3 次：周期超过旧的 160，512 才看得见。
const cycleParts = [
  "先把配置文件打开，逐个确认默认值有没有和文档说明对不上的地方，",
  "再看设置面板里的输入范围是不是和代码里写死的上限保持一致，",
  "然后补一条回归测试，专门覆盖刚刚放宽的那个参数边界值，",
  "接着把更新日志和说明文档里写死的数字一起改成新的默认值，",
  "免得下次发版的时候又出现文档、面板和代码三处说法不一致的问题，",
  "跑完四个测试文件之后确认输出全部通过，再考虑提交这次改动，",
  "另外还要顺手检查一下有没有别的函数也依赖这个上限做判断，",
  "确认没有遗漏之后再收工，把结论写进交接说明里给上游代理看。",
];
const cycleTemplate = cycleParts.join("");
const longCycle = cycleTemplate.repeat(3);
const max512 = { ...base, maxPeriod: 512 };
const max160 = { ...base, maxPeriod: 160 };
t("模板长度落在 161-512 之间", cycleTemplate.length > 160 && cycleTemplate.length <= 512, true);
t("周期 232 的复读，上限 512 命中 cycle", detectAll(longCycle, max512).some(h => h.kind === "cycle"), true);
t("同一段文本，上限 160 看不到（放宽扩大了覆盖）", detectAll(longCycle, max160).some(h => h.kind === "cycle"), false);

// 正常长文：每句都不同，末尾没有循环，放宽到 512 也不该误伤。
const prose = Array.from({ length: 40 }, (_, i) => "第" + i + "步：检查文件第" + i + "行，记录当前状态并继续处理下一项事务。").join(NL);
t("正常长文不误伤（" + prose.length + " 字符，512 下无 cycle）", detectAll(prose, max512).some(h => h.kind === "cycle"), false);

// 边界：周期 500 的整段内容拷两遍。放宽后能看到（旧上限 160 看不到），
// 这是真正的重复而不是自然行文——单独出现一份时不会命中。
const pasteSeed = Array.from({ length: 25 }, (_, i) => "第" + i + "行日志：模块加载完成，没有发现异常。").join("").slice(0, 500);
const pastedTwice = pasteSeed.repeat(2);
t("周期 500 的整段拷两遍，上限 512 命中", detectAll(pastedTwice, max512).some(h => h.kind === "cycle"), true);
t("同样的整段只出现一次，不命中", detectAll(pasteSeed, max512).some(h => h.kind === "cycle"), false);

console.log();
console.log("── 短语池顺序无关 ──");
// 扫描顺序只影响遍历先后，不该影响命中集合；倒序重排后结果必须一致。
const reversedFragments = new Set([...DEFAULT_FRAGMENTS].reverse().map(f => f.toLowerCase()));
const orderSample = ["好。", "执行。", "继续。"].join(NL) + NL + "好。执行。继续。";
const orderCfg = (inlineRepeat, fragments) => ({ ...base, maxPeriod: 512, inlineRepeat, fragments });
t("短语池倒序，inlineRepeat 开的结果一致", JSON.stringify(detectAll(orderSample, orderCfg(true, reversedFragments))), JSON.stringify(detectAll(orderSample, orderCfg(true, fragments))));
t("短语池倒序，inlineRepeat 关的结果一致", JSON.stringify(detectAll(orderSample, orderCfg(false, reversedFragments))), JSON.stringify(detectAll(orderSample, orderCfg(false, fragments))));

console.log();
console.log("── 跨调用复述 ──");
// A 是上一步，B = A + 一句新内容（材料整段重现），C 是全新内容（正常延续）。
const stepA = Array.from({ length: 8 }, (_, i) => "第" + i + "步：检查文件第" + i + "行，记下当前状态，再确认下一处需要核对的地方是否一致。").join("");
const stepB = stepA + "接下来直接把结论写进交接说明，然后开始修改。";
const stepC = Array.from({ length: 8 }, (_, i) => "新的第" + i + "段：打开模块第" + i + "个导出，对比调用方传入的参数，确认边界条件都覆盖到了。").join("");
const crossCfg = { minReasoningChars: 200, similarityThreshold: 0.8 };

const cross1 = new CrossCallDetector(crossCfg);
t("首步没有上一步，不判定", cross1.peek(stepA), null);
cross1.observe(stepA);
const scoreB = cross1.peek(stepB);
t("高度复述触发（包含率 ≥ 0.8）", scoreB !== null && scoreB >= 0.8, true);
t("复述分数确实到 1.0", Math.round((scoreB ?? 0) * 100), 100);

const cross2 = new CrossCallDetector(crossCfg);
cross2.observe(stepA);
t("正常延续不触发", cross2.peek(stepC), null);

const cross3 = new CrossCallDetector(crossCfg);
cross3.observe(stepA);
cross3.config = { minReasoningChars: 200, similarityThreshold: 0 };
t("阈值 0 关闭（同样的复述不再触发）", cross3.peek(stepB), null);

const cross4 = new CrossCallDetector(crossCfg);
cross4.observe(stepA);
t("本步短于最短判定长度不判", cross4.peek(stepA.slice(0, 150)), null);

const cross5 = new CrossCallDetector(crossCfg);
cross5.observe(stepA);
cross5.observe("短");
t("短步不覆盖上一步材料", cross5.peek(stepB) !== null, true);

console.log();
console.log("── 轮次结算 ──");
const state = { rounds: new Map(), lastHit: new Map() };
markHit(state, "s1", [{ kind: "fragment", detail: "执行。" }]);
t("第 1 轮 → 1", settleRound(state, "s1"), 1);
markHit(state, "s1", [{ kind: "lang", lang: { kind: "traditional", sample: "這" } }]);
t("第 2 轮 → 2", settleRound(state, "s1"), 2);
t("第 3 轮没命中 → 0", settleRound(state, "s1"), 0);

console.log();
console.log("── 语言检查豁免（本地模型）──");
const EXEMPT = ["qwen4-sakura/qwen4-35b-a3b-ud-iq3_xxs"];
t("精确命中 provider/model → 豁免", isLangExempt("qwen4-sakura", "qwen4-35b-a3b-ud-iq3_xxs", EXEMPT), true);
t("云端 qwen 同模型名 → 不豁免", isLangExempt("qwen", "qwen4-35b-a3b-ud-iq3_xxs", EXEMPT), false);
t("provider/* → 整组豁免", isLangExempt("qwen4-sakura", "别的模型", ["qwen4-sakura/*"]), true);
t("裸 model 名 → 任意 provider 下同名模型", isLangExempt("任意provider", "qwen4-35b-a3b-ud-iq3_xxs", ["qwen4-35b-a3b-ud-iq3_xxs"]), true);
t("裸 provider 名不再整组豁免（要写 /*）", isLangExempt("qwen4-sakura", "别的模型", ["qwen4-sakura"]), false);
t("裸名不跟 provider 互配", isLangExempt("gpt-4", "别的模型", ["gpt-4"]), false);
t("大小写/首尾空白归一", isLangExempt(" Qwen4-Sakura ", "QWEN4-35B-A3B-UD-IQ3_XXS", ["qwen4-sakura/qwen4-35b-a3b-ud-iq3_xxs"]), true);
t("Set 入参也归一（大小写/空白）", isLangExempt("qwen4-sakura", "qwen4-35b-a3b-ud-iq3_xxs", new Set([" Qwen4-Sakura/QWEN4-35B-A3B-UD-IQ3_XXS "])), true);
t("含斜杠的 model 名：a/b/c 精确命中", isLangExempt("a", "b/c", ["a/b/c"]), true);
t("含斜杠的 model 名：a/b + c 不命中", isLangExempt("a/b", "c", ["a/b/c"]), false);
t("空名单 → 不豁免", isLangExempt("qwen4-sakura", "qwen4-35b-a3b-ud-iq3_xxs", []), false);
t("缺 provider（裸 model 名单）→ 不豁免", isLangExempt(undefined, "qwen4-35b-a3b-ud-iq3_xxs", ["qwen4-35b-a3b-ud-iq3_xxs"]), false);
t("缺 provider（精确名单）→ 不豁免", isLangExempt(undefined, "qwen4-sakura/qwen4-35b-a3b-ud-iq3_xxs", EXEMPT), false);
t("缺 model → 不豁免", isLangExempt("qwen4-sakura", undefined, ["qwen4-sakura/*"]), false);
t("名单未定义（旧配置）→ 不豁免", isLangExempt("qwen4-sakura", "qwen4-35b-a3b-ud-iq3_xxs", undefined), false);

console.log();
console.log(pass + " 通过 / " + fail + " 失败");
process.exit(fail > 0 ? 1 : 0);
