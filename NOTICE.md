# 来源说明

本插件的判定逻辑源自两个 MIT 协议的插件：

## dsh-repeat-guard

- 作者：yuqing
- 协议：MIT
- 用了什么：查表判定（`lib/detect.js` 的 `findDegenerateLine`）、`agent/turn-stopping` 续跑机制、设置界面骨架

## @mrweicodes/dsh-loop-guard

- 协议：MIT
- 用了什么：周期性判定（`lib/detect.js` 的 `trailingCycle`）

两者都是 MIT，允许修改和再分发，保留本说明即可。

## 本仓库改了什么

1. 把两套判定合进一个 `llm/stream` 监听器，原来两个插件各挂一次
2. `threshold` 默认从 1 改成 3（默认值太敏感，会把思考里的「执行。」这类小结当空转）
3. 加了连续多轮被打断的升级提醒：不再叫「直接执行」，改成「先落盘、压缩上下文」
4. 两套判定的顺序：先查表（快）再查周期（严）
