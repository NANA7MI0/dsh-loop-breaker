/**
 * `agent/turn-stopping` 监听器：把上一步掐断欠下的续跑补上。
 */
import { reviveTurn } from "./resume.js";

export function createTurnStoppingGuard(state, readConfig) {
  return (payload) => {
    reviveTurn(state, payload.agent, readConfig());
  };
}
