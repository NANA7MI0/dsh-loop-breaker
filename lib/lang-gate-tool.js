// 「严格中文闸门」工具定义（纯函数工厂，方便单元测试）。
export function createLangGateTool(runtime) {
  return {
    name: "lang_gate",
    description: "查询或开关「严格中文闸门」。开启后，同一轮连续 2 步思考不是简体中文会当场切流，并封锁下一步的全部操作（只放行思考），直到模型用简体中文思考或连续 5 步后自动放行。",
    parameters: {
      type: "object",
      properties: { enabled: { type: "boolean", description: "true 打开、false 关闭；省略则只查询当前状态" } },
      additionalProperties: false,
    },
    output: {
      schema: { type: "object", properties: { text: { type: "string" } }, required: ["text"], additionalProperties: false },
      render: (_, value) => [{ type: "text", text: value.text }],
    },
    async execute(args) {
      const want = typeof args?.enabled === "boolean" ? args.enabled : undefined;
      if (want !== undefined) await runtime.setLangGate?.(want);
      const now = runtime.read().langGateEnabled === true;
      return { text: "严格中文闸门：" + (now ? "已开启" : "已关闭") };
    },
  };
}
