/**
 * 掐断之后要让本轮继续，而不是停下来等用户输入。
 *
 * 做法：在 `agent/turn-stopping`（本轮边界提交前）调 `agent.steer(...)` 推一条输入，
 * 机器就会再跑一步。
 *
 * 两种提醒：
 *   · 普通   → 叫它直接执行
 *   · 升级   → 叫它先落盘再压缩
 *
 * 升级的判据是**连续轮数**，不是命中次数：
 * 一轮里被打断好几次，可能只是那一次思考特别长；
 * 而连着好几轮每轮都至少被打断一次、中间没一轮干净的，那才是上下文太长。
 */
import { createUserMessage } from "@deepseek-ai/dsh-llm";

/** 取某个会话的轮次状态，没有就建一个。 */
function roundsOf(state, sessionId) {
  let r = state.rounds.get(sessionId);
  if (!r) {
    r = { consecutive: 0, thisRoundHit: false };
    state.rounds.set(sessionId, r);
  }
  return r;
}

/** 记一次命中：标记本轮被打断过（不改连续轮数，那是轮末才算的）。 */
export function markHit(state, sessionId) {
  roundsOf(state, sessionId).thisRoundHit = true;
}

/**
 * 轮末结算：本轮被打断过就 consecutive+1，没被打断就清零。
 * @returns 结算后的连续轮数
 */
export function settleRound(state, sessionId) {
  const r = roundsOf(state, sessionId);
  if (r.thisRoundHit) {
    r.consecutive += 1;
    r.thisRoundHit = false;
  } else {
    r.consecutive = 0;
  }
  return r.consecutive;
}

export function reviveTurn(state, agent, config) {
  const sessionId = agent.session.id;

  // 先结算：这一轮有没有被打断过
  const consecutive = settleRound(state, sessionId);

  if (!state.pending.has(sessionId)) return;
  state.pending.delete(sessionId);

  const detail = state.lastHit.get(sessionId) ?? "重复";
  state.lastHit.delete(sessionId);

  const escalated = consecutive >= config.escalateAfter;

  const text = escalated
    ? config.escalateText.replace("{次数}", String(consecutive)).replace("{命中}", detail)
    : config.resumeText.replace("{命中}", detail);

  const summary = escalated ? config.escalateSummary : config.resumeSummary;

  if (escalated) {
    console.log(
      "[loop-breaker] 连续 " + consecutive + " 轮被打断（中间没有干净的轮），升级提醒：会话=" + sessionId
    );
    // 升级过一次就把计数清零，避免之后每一轮都重复提醒。
    state.rounds.delete(sessionId);
  } else {
    console.log("[loop-breaker] 续跑一步（连续第 " + consecutive + " 轮被打断）：会话=" + sessionId);
  }

  agent.steer(
    createUserMessage({
      content: [{ type: "text", text }],
      source: {
        kind: "plugin:dsh-loop-breaker",
        form: "notice",
        summary,
      },
    })
  );
}
