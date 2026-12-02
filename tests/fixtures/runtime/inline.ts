export default {
  specVersion: 1,
  name: "inline-cli",
  version: "1.0.0",
  description: "TypeScript config with inline handlers",
  commands: {
    ping: {
      description: "Ping",
      handler: () => {},
    },
    code: {
      description: "Exit with code 5",
      handler: () => 5,
    },
    checked: {
      description: "Check an inline value validator",
      handler: () => {},
      args: [
        {
          name: "value",
          type: "string",
          description: "Value",
          required: true,
          validate: (value: unknown) =>
            value === "bad" ? "bad value" : undefined,
        },
      ],
    },
  },
};
