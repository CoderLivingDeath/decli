import type {
  ArgumentDescriptor,
  CommandDescriptor,
  FieldDescriptor,
  FormFieldValue,
  FormValues,
  OptionDescriptor,
} from "@decli/sdk";

export type FieldControl = "text" | "number" | "checkbox" | "select" | "textarea";

/** Единственное место, где тип значения превращается в вид контрола. */
export function fieldControl(
  field: Pick<FieldDescriptor, "type" | "choices">,
): FieldControl | undefined {
  if (field.choices !== undefined && field.choices.length > 0) {
    return "select";
  }

  switch (field.type) {
    case "string":
    case "path":
      return "text";
    case "int":
    case "float":
      return "number";
    case "boolean":
      return "checkbox";
    case "json":
      return "textarea";
    default:
      return undefined;
  }
}

/** Начальные значения формы: объявленные defaults уже подставлены. */
export function initialValues(command: CommandDescriptor): FormValues {
  const args: Record<string, FormFieldValue | undefined> = {};
  const options: Record<string, FormFieldValue | undefined> = {};

  for (const arg of command.args) {
    args[arg.name] = initialValue(arg);
  }

  for (const option of command.options) {
    options[option.name] = initialValue(option);
  }

  return { args, options };
}

export function initialValue(field: ArgumentDescriptor | OptionDescriptor): FormFieldValue | undefined {
  const many = field.kind === "argument" ? field.variadic : field.repeatable;
  const value = field.default;

  if (value === undefined) {
    return many ? [] : undefined;
  }

  const items = many && Array.isArray(value) ? value : [value];
  const converted = items.map((item) => fieldText(field, item));

  return many ? converted : converted[0];
}

/** Текст значения в контроле: json остаётся текстом, который разберёт рантайм. */
export function fieldText(field: Pick<FieldDescriptor, "type">, value: unknown): string {
  if (value === undefined) {
    return "";
  }

  if (field.type === "json") {
    return JSON.stringify(value);
  }

  return typeof value === "string" ? value : String(value);
}

export function choiceText(field: Pick<FieldDescriptor, "type">, value: unknown): string {
  return field.type === "json" ? JSON.stringify(value) : String(value);
}

export function isChecked(value: FormFieldValue | undefined): boolean {
  return value === true || value === "true";
}
