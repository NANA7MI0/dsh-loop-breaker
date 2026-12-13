// 空转判定器单测：只测纯逻辑，不需要 harness。
import assert from "node:assert";
import { LoopDetector, grams, containment } from "./lib/stall-detector.js";

let pass = 0;
function ok(name, fn) {
  try {
    fn();
    pass++;
    console.log("  OK    " + name);
  } catch (e) {
    console.error("  FAIL  " + name + " → " + e.message);
    process.exitCode = 1;
  }
}

const base = { maxThinkingSteps: 3, minReasoningChars: 10, similarityThreshold: 0.8, maxFires: 2 };
const long = "我在反复推导同一个结论，先分析这一步该怎么处理，再看下一步。";
const other = "现在换一个完全不同的方向：直接读文件确认现状，然后动手改。";

ok("grams 对短文本返回空集", () => assert.equal(grams("短").size, 0));
ok("containment 对空集返回 0", () => assert.equal(containment(new Set(), grams(long)), 0));

ok("连续三步只推理会触发一次", () => {
  const d = new LoopDetector(base);
  assert.equal(d.observe({ reasoning: long, hasOutput: false }), "reasoning-only");
  assert.equal(d.takeFire(), undefined);
  d.observe({ reasoning: long, hasOutput: false });
  assert.equal(d.takeFire(), undefined);
  d.observe({ reasoning: long, hasOutput: false });
  assert.equal(d.takeFire(), "reasoning-only");
  assert.equal(d.fired, 1);
});

ok("有正文或工具调用就清零", () => {
  const d = new LoopDetector(base);
  d.observe({ reasoning: long, hasOutput: false });
  d.observe({ reasoning: long, hasOutput: false });
  assert.equal(d.observe({ reasoning: other, hasOutput: true }), undefined);
  assert.equal(d.takeFire(), undefined);
});

ok("短思考不计数也不清累计", () => {
  const d = new LoopDetector(base);
  d.observe({ reasoning: long, hasOutput: false });
  assert.equal(d.observe({ reasoning: "短", hasOutput: false }), undefined);
  d.observe({ reasoning: long, hasOutput: false });
  assert.equal(d.takeFire(), undefined);
  d.observe({ reasoning: long, hasOutput: false });
  assert.equal(d.takeFire(), "reasoning-only");
});

ok("复述上一步材料会判 repeated-material", () => {
  const d = new LoopDetector(base);
  d.observe({ reasoning: long, hasOutput: true });
  const reason = d.observe({ reasoning: long + "再补一句。", hasOutput: true });
  assert.equal(reason, "repeated-material");
});

ok("maxFires 用尽后不再触发", () => {
  const d = new LoopDetector({ ...base, maxFires: 1 });
  for (let i = 0; i < 3; i++) d.observe({ reasoning: long, hasOutput: false });
  assert.equal(d.takeFire(), "reasoning-only");
  for (let i = 0; i < 3; i++) d.observe({ reasoning: long, hasOutput: false });
  assert.equal(d.takeFire(), undefined);
});

console.log("\n" + pass + " 通过");
