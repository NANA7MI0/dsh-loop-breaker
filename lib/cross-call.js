// 跨调用复述判定：上一步的推理有多少重现到本步。
//
// 算法照搬 @mrweicodes/dsh-loop-guard 的 lib/detector.js（MIT），未自行发明：
//   ① grams：把一段文本切成固定 4 字符的连续窗口，去重成集合；
//   ② containment：只算较小集合里有多少出现在较大集合里，得到包含率；
//   ③ 上一步与这一步的包含率达到 similarityThreshold 就算复述，0 关闭。
//
// 为什么用包含率而不是交并比：卡住的模型通常把上一步材料重述一遍再补一句，
// 新集合是旧集合的超集；交并比会被新增内容稀释成「还在推进」，包含率才直接反映复述。
//
// 与单步内的查表 / 周期性判定不同，这一条跨两次调用，状态按会话保存；
// 流层在本次推理进行中就能试探，命中后立刻截断，不等整段吐完。
import { grams, containment } from "./stall-detector.js";

/** 流内重扫的步长：累计推理每多这么多字符才重算一次包含率，避免每块都做全量切分。 */
export const CROSS_CALL_SCAN_STEP = 256;

/** 上一步材料与本步文本的包含率，纯函数，便于单测与标定。 */
export function restateScore(previous, text) {
  return containment(previous, grams(text));
}

/**
 * 按会话保存「上一步推理材料」，并回答本步是否在复述它。
 *
 * 配置：similarityThreshold 阈值（0 关闭）；minReasoningChars 单步最短判定长度。
 * 短步既不当比较对象，也不参与判定——与上游一致，避免拿一句「好的」去比。
 */
export class CrossCallDetector {
  previous;
  scanned = 0;
  // 反应次数预算：与上游一致，同一个会话最多反应 maxFires 次，防止无限截断。
  fires = 0;

  constructor(config) {
    this.config = config;
  }

  get threshold() {
    return this.config.similarityThreshold ?? 0;
  }

  /** 还有没有反应预算。 */
  get canFire() {
    return this.fires < (this.config.maxFires ?? Infinity);
  }

  /** 占一次反应预算；没有了就不再截断。 */
  takeFire() {
    if (!this.canFire) return false;
    this.fires += 1;
    return true;
  }

  /**
   * 流内试探：本步累计文本与上一步的包含率。
   * 不更新状态；未达判定门槛（阈值关闭、预算用完、没有上一步、本步太短、未到重扫步长）返回 null，
   * 达到阈值返回分数，否则返回 null。
   */
  peek(text) {
    if (this.threshold <= 0 || !this.canFire || this.previous === undefined) return null;
    if (text.length < (this.config.minReasoningChars ?? 0)) return null;
    if (this.scanned > 0 && text.length - this.scanned < CROSS_CALL_SCAN_STEP) return null;
    this.scanned = text.length;
    const score = restateScore(this.previous, text);
    return score >= this.threshold ? score : null;
  }

  /** 一步结束：把本步材料记成下一步的比较对象。 */
  observe(text) {
    if (this.threshold <= 0) {
      this.reset();
      return;
    }
    if (text.length < (this.config.minReasoningChars ?? 0)) return;
    this.previous = grams(text);
    this.scanned = 0;
  }

  reset() {
    this.previous = undefined;
    this.scanned = 0;
  }
}
