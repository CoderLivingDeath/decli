// TS-фикстура: обработчик задан функцией, а не строкой-ссылкой.
export default {
  specVersion: 1,
  name: "fixture-cli",
  version: "0.1.0",
  description: "Minimal TypeScript fixture",
  commands: {
    go: {
      description: "Run the fixture command",
      handler: () => {
        // no-op
      },
    },
  },
};
