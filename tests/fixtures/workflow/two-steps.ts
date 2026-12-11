export default {
  specVersion: 1,
  name: "two",
  config: "./cli.ts",
  steps: [
    { id: "inspect", command: "record", args: { label: "inspect" } },
    { id: "prepare", command: "record", args: { label: "prepare" } },
  ],
};
