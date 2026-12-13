// 纯推理空转判定器。
//
// 代码搬自 @mrweicodes/dsh-loop-guard@1.0.12 的 lib/detector.js（MIT），
// 只取 grams / containment / LoopDetector 三个导出，算法未改；出处与许可见 NOTICE.md。
//
// 为什么需要它：思考复读、周期性、非中文这三类判定都要求「内容重复」，
// 而模型退化到「每步只推理、不产正文、不调工具、内容还每次不同」时，
// 三套判定全都不命中，界面只显示「思考中」，只能手动中止。

export const GRAM_SIZE = 4;

/** 一段思考里所有固定长度的连续片段（去重后）。 */
export function grams(text, size = GRAM_SIZE) {
  const out = new Set();
  for (let i = 0; i + size <= text.length; i++) out.add(text.slice(i, i + size));
  return out;
}

/**
 * 一组片段被另一组覆盖的比例：只算较小那组里有多少出现在大组里。
 *
 * 用包含率而不是交并比：卡住的模型通常把上一步材料重述一遍再补一句，
 * 新集合是旧集合的超集；交并比会被新增内容稀释成「还在推进」，
 * 包含率才直接反映复述。
 */
export function containment(a, b) {
  if (a.size === 0 || b.size === 0) return 0;
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  let shared = 0;
  for (const gram of small) if (large.has(gram)) shared++;
  return shared / small.size;
}

/**
 * 按步累计空转并决定何时提醒。
 *
 * 只吃观察结果、不依赖框架类型，便于单测。
 * 参数：maxThinkingSteps 连续多少步触发；minReasoningChars 单步最短判定长度；
 * similarityThreshold 与上一步的包含率阈值；maxFires 每个会话最多触发几次。
 */
export class LoopDetector {
  stalled = 0;
  fires = 0;
  previous;
  lastReason;

  constructor(config) {
    this.config = config;
  }

  get threshold() {
    return this.config.maxThinkingSteps;
  }

  get fired() {
    return this.fires;
  }

  /**
   * 观察一次已完成的模型调用。
   * 返回命中原因；正常推进时返回 undefined 并清零连续计数。
   */
  observe(step) {
    // 太短的思考判断不了，既不计入也不当作推进（否则会打断长推理的累计）。
    if (step.reasoning.length < this.config.minReasoningChars) return undefined;

    const current = grams(step.reasoning);
    const repeated =
      this.previous !== undefined &&
      this.config.similarityThreshold > 0 &&
      containment(this.previous, current) >= this.config.similarityThreshold;
    this.previous = current;

    const reason = !step.hasOutput ? "reasoning-only" : repeated ? "repeated-material" : undefined;

    if (reason === undefined) {
      this.stalled = 0;
      this.lastReason = undefined;
      return undefined;
    }

    this.stalled += 1;
    this.lastReason = reason;
    return reason;
  }

  /**
   * 该不该提醒。触发一次就把连续计数清零（一轮提醒通常打不断强循环，
   * 需要再攒满一轮），并受 maxFires 限制，避免一直干预。
   */
  takeFire() {
    if (this.stalled < this.config.maxThinkingSteps) return undefined;
    if (this.fires >= this.config.maxFires) return undefined;
    this.fires += 1;
    this.stalled = 0;
    const reason = this.lastReason ?? "reasoning-only";
    this.lastReason = undefined;
    return reason;
  }

  reset() {
    this.stalled = 0;
    this.previous = undefined;
    this.lastReason = undefined;
  }
}
