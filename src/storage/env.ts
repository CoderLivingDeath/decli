export function parseEnv(text: string): Record<string, string> {
  const source = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const values: Record<string, string> = {};

  for (const [index, line] of source.split(/\r?\n/).entries()) {
    const trimmed = line.trim();

    if (trimmed === "" || trimmed.startsWith("#")) {
      continue;
    }

    const withoutExport = trimmed.startsWith("export ")
      ? trimmed.slice("export ".length).trimStart()
      : trimmed;
    const separator = withoutExport.indexOf("=");

    if (separator <= 0) {
      throw new Error(`invalid .env line ${index + 1}`);
    }

    const key = withoutExport.slice(0, separator).trim();

    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) {
      throw new Error(`invalid .env key "${key}" on line ${index + 1}`);
    }

    values[key] = parseEnvValue(withoutExport.slice(separator + 1).trim());
  }

  return values;
}

function parseEnvValue(raw: string): string {
  if (
    (raw.startsWith('"') && raw.endsWith('"')) ||
    (raw.startsWith("'") && raw.endsWith("'"))
  ) {
    const body = raw.slice(1, -1);

    if (raw.startsWith('"')) {
      return body.replace(/\\n/g, "\n").replace(/\\r/g, "\r").replace(/\\t/g, "\t");
    }

    return body;
  }

  return raw;
}

export function serializeEnv(values: Record<string, string>): string {
  const lines = Object.entries(values).map(([key, value]) => {
    if (value === "" || /[\s"'#\\]/.test(value)) {
      return `${key}=${JSON.stringify(value)}`;
    }

    return `${key}=${value}`;
  });

  return lines.length === 0 ? "" : `${lines.join("\n")}\n`;
}
