/**
 * `llm/stream` 监听器：包一层上游流，思考段命中退化就补完流并提前结束。
 *
 * 只检测 reasoning-delta（思考段）。正文 text-delta 不参与判定，原样透传。
 *
 * 命中之后先往下探一格，判「思考段是不是就到这儿了」：再往下若还是 reasoning-delta，
 * 说明思考在继续退化，该拦；若换成正文、工具调用，或直接收尾，说明命中行本来就是
 * 这段思考的最后一句，属正常收尾，不拦。
 */
import { detectAll } from "./detect.js";

/** 把命中信息转成人话，塞进推给模型的指令里。 */
function describe(hit) {
  if (hit.kind === "fragment") return hit.detail;
  if (hit.kind === "cycle") return "周期性循环 " + hit.span + " 字符";
  if (hit.kind === "lang") return hit.lang && hit.lang.kind === "traditional" ? "繁体「" + hit.lang.sample + "」" : "整段英文";
  return "重复";
}

async function* guardStream(downstream, sessionId, state, readConfig, countHit, onHit) {
  const iterator = downstream[Symbol.asyncIterator]();
  let accumulated = "";
  try {
    for (;;) {
      const step = await iterator.next();
      if (step.done) return;
      const chunk = step.value;

      if (chunk.type === "reasoning-delta") {
        accumulated += chunk.text;
        const config = readConfig();
        const hits = detectAll(accumulated, config);

        if (hits.length > 0) {
          const probe = await iterator.next();
          if (!probe.done && probe.value.type === "reasoning-delta") {
            countHit();
            if (sessionId !== undefined) {
              onHit(sessionId, hits);
              state.pending.add(sessionId);
            }
            const detail = hits.map(describe).join(" + ");
            console.log(
              "[loop-breaker] 检出思考退化，已掐断 | 会话=" +
                (sessionId ?? "无") +
                " | 类型=" + hits.map((h) => h.kind).join("+") +
                " | 命中=" + JSON.stringify(detail)
            );
            // 触发点本身已经产生了，照常放行；要掐掉的是它之后的思考。
            yield chunk;
            yield { type: "block-end", index: chunk.index, block: { type: "reasoning", text: accumulated } };
            yield { type: "finish", reason: { kind: "stop" } };
            return;
          }
          console.log(
            "[loop-breaker] 命中位于思考段末尾，未拦截 | 会话=" + (sessionId ?? "无") + " | 命中=" + JSON.stringify(describe(hit))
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
