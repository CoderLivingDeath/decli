import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { CommandDescriptor, FormValues } from "@decli/sdk";
import { CommandForm } from "./form";

/** Серверный рендер формы без браузерного окружения. */
export function renderCommandForm(
  command: CommandDescriptor,
  onSubmit?: (values: FormValues) => void,
): string {
  return renderToStaticMarkup(createElement(CommandForm, { command, onSubmit }));
}
