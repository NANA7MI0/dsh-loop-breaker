// dsh-loop-breaker — 思考复读拦截。
//
// 合并了 dsh-repeat-guard（查表判定）和 dsh-loop-guard（周期性判定）两套逻辑。
//
// 连续多轮被打断时换文案：不叫它「直接执行」，叫它先落盘再压缩上下文。
// 「连续多轮」按轮算，不按命中次数算——一轮里被打断几次可能只是那次思考长，
// 连着几轮每轮都被打断、中间没有干净的一轮，才是上下文太长的信号。
import { Config, createRuntime } from "./config.js";
import { createStreamGuard, makeLangAssembleHandler } from "./stream-guard.js";
import { createTurnStoppingGuard } from "./turn-stopping-guard.js";
import { markHit } from "./resume.js";
import { appendHit } from "./hit-log.js";
import { createLangGateTool } from "./lang-gate-tool.js";

export { Config };

// 注册 lang_gate 工具需要 tools 服务
export const inject = ['tools'];

export function apply(ctx, config) {
  console.log("[loop-breaker] 已加载，思考退化拦截生效（查表 + 周期性 + 连续多轮升级）");
  const state = {
    pending: new Set(),
    lastHit: new Map(),
    // 每个会话的轮次状态：{ consecutive, thisRoundHit }
    rounds: new Map(),
    // 每个会话的空转判定器与待推提醒
    stalls: new Map(),
    stallHits: new Map(),
    // 命中语言后的强化提醒冷却（每会话剩余步数）
    langBoost: new Map(),
    // 严格中文闸门：每会话封锁状态 { steps }
    langGate: new Map(),
  };
  const runtime = createRuntime(ctx, config);
  const read = runtime.read;

  // 命中时既记内存（轮次结算用），也落一行日志（离线分析器用）。写日志失败不影响拦截。
  const onHit = (sessionId, hit) => {
    markHit(state, sessionId, hit);
    try {
      const hits = Array.isArray(hit) ? hit : [hit];
      appendHit(undefined, {
        sessionId: sessionId === undefined ? null : String(sessionId),
        kinds: hits.map((h) => h && h.kind).filter(Boolean),
        detail: hits.map((h) => (h && (h.detail || h.span || h.sample)) || "").filter(Boolean).join(" + ").slice(0, 120),
      });
    } catch { /* 落盘失败不拦任务 */ }
  };

  const guard = createStreamGuard(state, read, runtime.countHit, onHit);

  ctx.on("llm/stream", guard, { global: true });
  // 语言提醒走系统提示（不进会话、界面不显示插话气泡）：每次组装系统提示都会走这个 waterfall。
  try { ctx.on("system-prompt/assemble", makeLangAssembleHandler(state)); } catch { /* 老宿主没有这个事件就不走这条路 */ }
  ctx.on("agent/turn-stopping", createTurnStoppingGuard(state, read));

  // 注册工具开关「严格中文闸门」（设置页也有开关）。
  const disposeLangGate = ctx.tools.register(createLangGateTool(runtime));
  ctx.effect(() => disposeLangGate);
}
