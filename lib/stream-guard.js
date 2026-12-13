/**
 * `llm/stream` 监听器：包一层上游流，思考段命中退化就补完流并提前结束。
 *
 * 只检测 reasoning-delta（思考段）。正文 text-delta 不参与判定，原样透传。
 *
 * 两类命中的处理不一样：
 *
 *   · **语言命中**（繁体 / 纯英文）——**立即截断，不往下探**。
 *     英文思考不存在「这句刚好是最后一句、属正常收尾」这回事，
 *     多探一格只会让模型多吐一段。
 *
 *   · **复读命中**（查表 / 周期性）——往下探一格再决定。
 *     因为「好。」这类短句经常就是思考的最后一句，探到后面换成正文或收尾，
 *     说明它是正常结束，不该拦。
 */
import { detectAll } from "./detect.js";
import { LoopDetector } from "./stall-detector.js";

/** 把一个命中转成人话。 */
function describe(hit) {
  if (hit.kind === "fragment") return hit.detail;
  if (hit.kind === "cycle") return "周期性循环 " + hit.span + " 字符";
  if (hit.kind === "lang") return hit.lang && hit.lang.kind === "traditional" ? "繁体「" + hit.lang.sample + "」" : "整段英文";
  return "重复";
}

async function* guardStream(downstream, sessionId, state, readConfig, countHit, onHit) {
  const iterator = downstream[Symbol.asyncIterator]();
  let accumulated = "";
  let deltaCount = 0;
  let hasOutput = false;

  /** 掐断：记一次、推 pending、补 block-end 和 finish。 */
  function* cut(chunk, hits, reason) {
    countHit();
    if (sessionId !== undefined) {
      onHit(sessionId, hits);
      state.pending.add(sessionId);
      state.stalls?.get(sessionId)?.reset();
    }
    console.log(
      "[loop-breaker] " + reason + " | 会话=" + (sessionId ?? "无") +
        " | 类型=" + hits.map((h) => h.kind).join("+") +
        " | 累计=" + accumulated.length + " 字符 / " + deltaCount + " 块" +
        " | 命中=" + JSON.stringify(hits.map(describe).join(" + "))
    );
    yield chunk;
    yield { type: "block-end", index: chunk.index, block: { type: "reasoning", text: accumulated } };
    yield { type: "finish", reason: { kind: "stop" } };
  }

  try {
    /** 一步结束：喂给空转判定器；连续空转就排队，由轮末推提醒。 */
    function observeStep() {
      if (sessionId === undefined) return;
      const config = readConfig();
      let detector = state.stalls.get(sessionId);
      if (!detector) {
        detector = new LoopDetector(config);
        state.stalls.set(sessionId, detector);
      }
      detector.config = config;
      detector.observe({ reasoning: accumulated, hasOutput });
      const reason = detector.takeFire();
      if (reason !== undefined) {
        state.stallHits.set(sessionId, reason);
        state.pending.add(sessionId);
        console.log(
          "[loop-breaker] 纯推理空转，已排队提醒 | 会话=" + sessionId +
            " | 原因=" + reason + " | 本步=" + accumulated.length + " 字符"
        );
      }
    }

    for (;;) {
      const step = await iterator.next();
      if (step.done) {
        observeStep();
        return;
      }
      const chunk = step.value;
      if (chunk.type === "text-delta" || chunk.type === "tool-call-delta" || chunk.type === "tool-call") hasOutput = true;

      if (chunk.type === "reasoning-delta") {
        accumulated += chunk.text;
        deltaCount++;

        const config = readConfig();
        const hits = detectAll(accumulated, config);
        if (hits.length === 0) {
          yield chunk;
          continue;
        }

        const langHits = hits.filter((h) => h.kind === "lang");
        const repeatHits = hits.filter((h) => h.kind !== "lang");

        // ① 语言命中：立刻切，不等下一块
        if (langHits.length > 0) {
          yield* cut(chunk, hits, "思考语言不对，立即切");
          return;
        }

        // ② 复读命中：探一格，判是不是正常收尾
        if (repeatHits.length > 0) {
          const probe = await iterator.next();
          if (!probe.done && probe.value.type === "reasoning-delta") {
            yield* cut(chunk, hits, "检出思考复读，已掐断");
            return;
          }
          console.log(
            "[loop-breaker] 复读命中位于思考段末尾，未拦截 | 会话=" + (sessionId ?? "无") +
              " | 命中=" + JSON.stringify(repeatHits.map(describe).join(" + "))
          );
          yield chunk;
          if (!probe.done) yield probe.value;
          continue;
        }
      }

      yield chunk;
    }
  } finally {
    try {
      await iterator.return?.();
    } catch {
      /* 上游已经结束或关闭，无需处理 */
    }
  }
}

/**
 * @param onHit 命中时回调，标记本轮被打断过（用于轮末结算连续轮数）。
 */
export function createStreamGuard(state, readConfig, countHit, onHit) {
  return (options, next) => {
    // 辅助调用（上下文压缩、会话标题）不参与检测。
    if (options.purpose !== undefined) return next();
    return guardStream(next(), options.sessionId, state, readConfig, countHit, onHit);
  };
}
