export default {
  specVersion: 1,
  name: "generation",
  config: "./cli.ts",
  steps: [
    { id: "inspect", command: "record", args: { label: "inspect" } },
  ],
  generation: {
    adapter: "http",
    endpoint: "https://generator.example/v1/next-step",
    tokenEnv: "DECLI_GENERATION_TOKEN",
    timeoutMs: 30000,
    maxSteps: 8,
  },
};
