import {
  createElement,
  useState,
  type ChangeEvent,
  type FormEvent,
  type ReactElement,
} from "react";
import type {
  ArgumentDescriptor,
  CommandDescriptor,
  FormFieldValue,
  FormValues,
  OptionDescriptor,
} from "@decli/sdk";
import {
  choiceText,
  fieldControl,
  initialValues,
  isChecked,
  type FieldControl,
} from "./values";

export interface CommandFormProps {
  command: CommandDescriptor;
  onSubmit?: (values: FormValues) => void;
}

export function CommandForm({ command, onSubmit }: CommandFormProps): ReactElement {
  const [values, setValues] = useState<FormValues>(() => initialValues(command));

  if (!command.runnable) {
    return createElement(
      "section",
      { className: "decli-unavailable", "data-runnable": "false" },
      [
        createElement(
          "p",
          { key: "reason", className: "decli-reason" },
          command.reason ?? "This command cannot be represented as a form.",
        ),
        createElement("p", { key: "hint" }, "Run it from the terminal:"),
        createElement("code", { key: "invocation" }, command.invocation),
      ],
    );
  }

  const setField = (
    field: ArgumentDescriptor | OptionDescriptor,
    value: FormFieldValue,
  ): void => {
    setValues((previous) =>
      field.kind === "argument"
        ? { ...previous, args: { ...(previous.args ?? {}), [field.name]: value } }
        : { ...previous, options: { ...(previous.options ?? {}), [field.name]: value } },
    );
  };

  const fields: ReactElement[] = [
    ...command.args.map((field) =>
      createElement(FormField, {
        key: `argument:${field.name}`,
        field,
        value: values.args?.[field.name],
        onChange: (value) => setField(field, value),
      }),
    ),
    ...command.options.map((field) =>
      createElement(FormField, {
        key: `option:${field.name}`,
        field,
        value: values.options?.[field.name],
        onChange: (value) => setField(field, value),
      }),
    ),
  ];

  return createElement(
    "form",
    {
      className: "decli-form",
      "data-command": command.name,
      onSubmit: (event: FormEvent) => {
        event.preventDefault();
        onSubmit?.(values);
      },
    },
    [
      createElement(
        "p",
        { key: "description", className: "decli-command-description" },
        command.description,
      ),
      ...(command.deprecated !== undefined
        ? [
            createElement(
              "p",
              { key: "deprecated", className: "decli-deprecated" },
              `Deprecated: ${command.deprecated}`,
            ),
          ]
        : []),
      ...fields,
      createElement(
        "button",
        { key: "submit", type: "submit", className: "decli-submit" },
        "Run",
      ),
    ],
  );
}

export interface FormFieldProps {
  field: ArgumentDescriptor | OptionDescriptor;
  value?: FormFieldValue;
  onChange?: (value: FormFieldValue) => void;
}

export function FormField({ field, value, onChange }: FormFieldProps): ReactElement {
  const control = fieldControl(field);

  if (control === undefined) {
    return createElement(
      "p",
      { className: "decli-field-unsupported" },
      `Cannot render "${field.name}" of type "${String(field.type)}"`,
    );
  }

  const many = field.kind === "argument" ? field.variadic : field.repeatable;
  const notes: ReactElement[] = [
    createElement(
      "p",
      { key: "description", className: "decli-description" },
      field.description,
    ),
  ];

  if (field.kind === "option" && field.env !== undefined) {
    notes.push(
      createElement("p", { key: "env", className: "decli-env" }, `Env: ${field.env}`),
    );
  }

  if (!many) {
    return createElement(
      "div",
      { className: "decli-field", "data-field": field.name, "data-kind": field.kind },
      [
        fieldLabel(field, fieldId(field, 0)),
        controlElement(field, control, value, onChange, 0),
        ...notes,
      ],
    );
  }

  const list = Array.isArray(value) ? value : value === undefined ? [] : [value];
  const rows = list.length > 0 ? list : [""];

  return createElement(
    "fieldset",
    { className: "decli-field", "data-field": field.name, "data-kind": field.kind },
    [
      createElement(
        "legend",
        { key: "legend" },
        field.required ? `${field.name} *` : field.name,
      ),
      ...rows.map((item, index) =>
        createElement(
          "div",
          { key: `row-${index}`, className: "decli-value" },
          [
            controlElement(field, control, item, (next) => {
              const copy = [...rows];
              copy[index] = String(next);
              onChange?.(copy);
            }, index),
            createElement(
              "button",
              {
                key: "remove",
                type: "button",
                onClick: () => onChange?.(rows.filter((_, current) => current !== index)),
                "aria-label": `Remove ${field.name}`,
              },
              "Remove",
            ),
          ],
        ),
      ),
      createElement(
        "button",
        {
          key: "add",
          type: "button",
          onClick: () => onChange?.([...rows, ""]),
          "aria-label": `Add ${field.name}`,
        },
        `Add ${field.name}`,
      ),
      ...notes,
    ],
  );
}

function fieldLabel(
  field: ArgumentDescriptor | OptionDescriptor,
  id: string,
): ReactElement {
  return createElement("label", { key: "label", htmlFor: id }, [
    field.name,
    field.required
      ? createElement(
          "span",
          { key: "required", className: "decli-required", "aria-hidden": "true" },
          " *",
        )
      : null,
  ]);
}

function controlElement(
  field: ArgumentDescriptor | OptionDescriptor,
  control: FieldControl,
  value: FormFieldValue | undefined,
  onChange: ((value: FormFieldValue) => void) | undefined,
  index: number,
): ReactElement {
  const id = fieldId(field, index);
  const common = {
    key: "control",
    id,
    name: `${field.kind}:${field.name}`,
    "data-control": control,
    required: field.required || undefined,
  };

  switch (control) {
    case "checkbox":
      return createElement("input", {
        ...common,
        type: "checkbox",
        checked: isChecked(value),
        onChange: (event: ChangeEvent<HTMLInputElement>) =>
          onChange?.((event.currentTarget as unknown as { checked: boolean }).checked),
      });

    case "select": {
      const current = text(value);
      return createElement(
        "select",
        {
          ...common,
          value: current,
          onChange: (event: ChangeEvent<HTMLSelectElement>) =>
            onChange?.((event.currentTarget as unknown as { value: string }).value),
        },
        [
          createElement("option", { key: "", value: "" }, ""),
          ...(field.choices ?? []).map((choice, choiceIndex) => {
            const text = choiceText(field, choice);
            return createElement(
              "option",
              { key: `choice-${choiceIndex}`, value: text },
              text,
            );
          }),
        ],
      );
    }

    case "textarea":
      return createElement("textarea", {
        ...common,
        rows: 4,
        value: text(value),
        onChange: (event: ChangeEvent<HTMLTextAreaElement>) =>
          onChange?.((event.currentTarget as unknown as { value: string }).value),
      });

    case "number":
      return createElement("input", {
        ...common,
        type: "number",
        value: text(value),
        onChange: (event: ChangeEvent<HTMLInputElement>) =>
          onChange?.((event.currentTarget as unknown as { value: string }).value),
      });

    case "text":
      return createElement("input", {
        ...common,
        type: field.secret ? "password" : "text",
        value: text(value),
        onChange: (event: ChangeEvent<HTMLInputElement>) =>
          onChange?.((event.currentTarget as unknown as { value: string }).value),
      });
  }
}

function fieldId(
  field: ArgumentDescriptor | OptionDescriptor,
  index: number,
): string {
  return `decli-${field.kind}-${field.name}-${index}`;
}

function text(value: FormFieldValue | undefined): string {
  return value === undefined ? "" : String(value);
}
