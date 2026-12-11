/**
 * Строгий подмножество-парсер XML SFC: один корень `<decli>`, один
 * `<config>` и произвольное число `<script>`; тела — ровно одна CDATA.
 * Никаких пространств имён, DOCTYPE, сущностей и внешних ссылок.
 */

export const MAX_XML_DOCUMENT_BYTES = 8 * 1024 * 1024;
export const MAX_XML_BODY_BYTES = 1024 * 1024;

export type XmlErrorCode =
  | "xml_parse_error"
  | "xml_structure_error"
  | "xml_unsupported_construct"
  | "xml_limit_exceeded";

export interface XmlPosition {
  readonly line: number;
  readonly column: number;
}

export class XmlError extends Error {
  readonly code: XmlErrorCode;
  readonly position?: XmlPosition;

  constructor(
    code: XmlErrorCode,
    message: string,
    position?: XmlPosition,
  ) {
    const location =
      position === undefined
        ? ""
        : ` at line ${position.line}, column ${position.column}`;
    super(`${code}: ${message}${location}`);
    this.name = "XmlError";
    this.code = code;
    this.position = position;
  }
}

export type XmlConfigLanguage = "json" | "toml" | "yaml";
export type XmlScriptLanguage = "ts" | "js";

export interface XmlConfigBody {
  readonly lang: XmlConfigLanguage;
  readonly body: string;
}

export interface XmlScriptBody {
  readonly id: string;
  readonly lang: XmlScriptLanguage;
  readonly body: string;
}

export interface XmlApplicationDocument {
  readonly config: XmlConfigBody;
  readonly scripts: readonly XmlScriptBody[];
}

const CONFIG_LANGUAGES: readonly string[] = ["json", "toml", "yaml"];
const SCRIPT_LANGUAGES: readonly string[] = ["ts", "js"];
const SCRIPT_ID = /^[a-z][a-z0-9-]*$/;
const TAG_NAME = /^[A-Za-z][A-Za-z0-9]*/;
const ATTRIBUTE_NAME = /^[A-Za-z_][A-Za-z0-9_.-]*/;

interface OpenTag {
  readonly name: string;
  readonly attributes: ReadonlyMap<string, string>;
  readonly selfClosing: boolean;
  readonly start: number;
}

interface ParsedBody {
  readonly body: string;
  readonly start: number;
}

class Parser {
  private index = 0;

  constructor(private readonly source: string) {}

  parse(): XmlApplicationDocument {
    this.skipDeclaration();
    this.skipWhitespaceAndComments();

    if (!this.source.startsWith("<", this.index)) {
      this.fail("xml_structure_error", "expected the <decli> root element", this.index);
    }

    const root = this.readOpenTag();

    if (root.name !== "decli") {
      this.fail(
        "xml_structure_error",
        `unexpected root element <${root.name}>, expected <decli>`,
        root.start,
      );
    }

    this.assertNoAttributes(root, ["decli"]);
    this.index = this.endOfOpenTag(root);

    if (root.selfClosing) {
      this.fail("xml_structure_error", "<decli> must contain exactly one <config>", root.start);
    }

    let config: XmlConfigBody | undefined;
    const scripts: XmlScriptBody[] = [];
    const scriptIds = new Set<string>();

    while (true) {
      this.skipWhitespaceAndComments();

      if (this.index >= this.source.length) {
        this.fail("xml_parse_error", "unexpected end of document: </decli> is missing", this.index);
      }

      if (this.source.startsWith("</", this.index)) {
        const closeStart = this.index;
        const name = this.readClosingTag();

        if (name !== "decli") {
          this.fail("xml_parse_error", `unexpected closing tag </${name}>`, closeStart);
        }

        break;
      }

      if (this.source.startsWith("<!", this.index) || this.source.startsWith("<?", this.index)) {
        this.failUnsupported(this.index, "processing instructions and declarations inside <decli>");
      }

      const tagStart = this.index;
      const tag = this.readOpenTag();

      if (tag.name === "config") {
        if (config !== undefined) {
          this.fail("xml_structure_error", "<decli> must contain exactly one <config>", tagStart);
        }
        if (scripts.length > 0) {
          this.fail("xml_structure_error", "<config> must come before <script>", tagStart);
        }

        const attributes = this.readAttributes(tag, ["lang"], "config");
        const lang = attributes.get("lang");

        if (lang === undefined) {
          this.fail("xml_structure_error", "<config> requires a lang attribute", tagStart);
        }
        if (!CONFIG_LANGUAGES.includes(lang)) {
          this.fail(
            "xml_structure_error",
            `unsupported config language "${lang}", expected json, toml or yaml`,
            tagStart,
          );
        }

        const body = this.readBody(tag, "config");

        config = { lang: lang as XmlConfigLanguage, body: body.body };
        continue;
      }

      if (tag.name === "script") {
        if (config === undefined) {
          this.fail("xml_structure_error", "<script> must come after <config>", tagStart);
        }

        const attributes = this.readAttributes(tag, ["id", "lang"], "script");
        const id = attributes.get("id");
        const lang = attributes.get("lang");

        if (id === undefined) {
          this.fail("xml_structure_error", "<script> requires an id attribute", tagStart);
        }
        if (!SCRIPT_ID.test(id)) {
          this.fail(
            "xml_structure_error",
            `invalid script id "${id}", expected kebab-case`,
            tagStart,
          );
        }
        if (scriptIds.has(id)) {
          this.fail("xml_structure_error", `duplicate script id "${id}"`, tagStart);
        }
        if (lang === undefined) {
          this.fail("xml_structure_error", "<script> requires a lang attribute", tagStart);
        }
        if (!SCRIPT_LANGUAGES.includes(lang)) {
          this.fail(
            "xml_structure_error",
            `unsupported script language "${lang}", expected ts or js`,
            tagStart,
          );
        }

        const body = this.readBody(tag, "script");

        scriptIds.add(id);
        scripts.push({
          id,
          lang: lang as XmlScriptLanguage,
          body: body.body,
        });
        continue;
      }

      this.fail(
        "xml_structure_error",
        `unexpected element <${tag.name}> inside <decli>`,
        tagStart,
      );
    }

    if (config === undefined) {
      this.fail(
        "xml_structure_error",
        "<decli> must contain exactly one <config>",
        this.index,
      );
    }

    this.skipWhitespaceAndComments();

    if (this.index < this.source.length) {
      if (this.source.startsWith("<?", this.index) || this.source.startsWith("<!", this.index)) {
        this.failUnsupported(this.index, "content after </decli>");
      }
      this.fail("xml_structure_error", "unexpected content after </decli>", this.index);
    }

    return { config, scripts };
  }

  private skipDeclaration(): void {
    if (!this.source.startsWith("<?xml", 0)) {
      if (this.source.startsWith("<?", 0)) {
        this.failUnsupported(0, "processing instruction before <decli>");
      }
      return;
    }

    const next = this.source[5];
    if (next !== undefined && next !== "?" && !isWhitespace(next)) {
      this.failUnsupported(0, "processing instruction before <decli>");
    }

    const end = this.source.indexOf("?>", 5);
    if (end === -1) {
      this.fail("xml_parse_error", "unterminated XML declaration", 0);
    }

    this.index = end + 2;
  }

  private skipWhitespaceAndComments(): void {
    while (true) {
      this.skipWhitespace();

      if (!this.source.startsWith("<!--", this.index)) {
        return;
      }

      this.index += 4;
      const end = this.source.indexOf("-->", this.index);

      if (end === -1) {
        this.fail("xml_parse_error", "unterminated comment", this.index - 4);
      }

      this.index = end + 3;
    }
  }

  private skipWhitespace(): void {
    while (
      this.index < this.source.length &&
      isWhitespace(this.source[this.index]!)
    ) {
      this.index += 1;
    }
  }

  private readOpenTag(): OpenTag {
    const start = this.index;

    if (!this.source.startsWith("<", start)) {
      this.fail("xml_parse_error", "expected an element", start);
    }

    if (this.source.startsWith("<!", start)) {
      this.failUnsupported(start, "declarations and CDATA outside an element");
    }
    if (this.source.startsWith("<?", start)) {
      this.failUnsupported(start, "processing instruction");
    }
    if (this.source.startsWith("</", start)) {
      this.fail("xml_parse_error", "unexpected closing tag", start);
    }

    this.index = start + 1;
    const name = this.readName(TAG_NAME, "element name");

    if (this.source.startsWith(":", this.index)) {
      this.failUnsupported(start, "XML namespaces");
    }

    const attributes = new Map<string, string>();
    let selfClosing = false;

    while (true) {
      this.skipWhitespace();

      if (this.index >= this.source.length) {
        this.fail("xml_parse_error", `unterminated <${name}> tag`, start);
      }

      if (this.source.startsWith("/>", this.index)) {
        this.index += 2;
        selfClosing = true;
        break;
      }

      if (this.source.startsWith(">", this.index)) {
        this.index += 1;
        break;
      }

      if (this.source.startsWith("<", this.index)) {
        this.fail("xml_parse_error", `unexpected "<" inside <${name}>`, this.index);
      }

      const attributeStart = this.index;
      const attributeName = this.readName(ATTRIBUTE_NAME, "attribute name");

      if (attributeName === "xmlns" || attributeName.startsWith("xmlns:")) {
        this.failUnsupported(attributeStart, "XML namespaces");
      }
      if (this.source.startsWith(":", this.index)) {
        this.failUnsupported(attributeStart, "XML namespaces");
      }
      if (attributes.has(attributeName)) {
        this.fail("xml_structure_error", `duplicate attribute "${attributeName}"`, attributeStart);
      }

      this.skipWhitespace();

      if (!this.source.startsWith("=", this.index)) {
        this.fail("xml_parse_error", `expected "=" after attribute "${attributeName}"`, this.index);
      }

      this.index += 1;
      this.skipWhitespace();

      const quote = this.source[this.index];

      if (quote !== '"' && quote !== "'") {
        this.fail("xml_parse_error", "attribute value must be quoted", this.index);
      }

      const valueStart = this.index + 1;
      const valueEnd = this.source.indexOf(quote, valueStart);

      if (valueEnd === -1) {
        this.fail("xml_parse_error", "unterminated attribute value", valueStart);
      }

      const value = this.source.slice(valueStart, valueEnd);

      if (value.includes("&")) {
        this.failUnsupported(valueStart, "XML entities");
      }
      if (value.includes("<")) {
        this.fail("xml_parse_error", "attribute value must not contain \"<\"", valueStart);
      }

      attributes.set(attributeName, value);
      this.index = valueEnd + 1;
    }

    return { name, attributes, selfClosing, start };
  }

  private readAttributes(
    tag: OpenTag,
    allowed: readonly string[],
    element: string,
  ): ReadonlyMap<string, string> {
    for (const name of tag.attributes.keys()) {
      if (!allowed.includes(name)) {
        this.fail(
          "xml_structure_error",
          `unsupported attribute "${name}" on <${element}>`,
          tag.start,
        );
      }
    }

    return tag.attributes;
  }

  private assertNoAttributes(tag: OpenTag, names: readonly string[]): void {
    if (tag.attributes.size === 0) {
      return;
    }

    const [name] = tag.attributes.keys();

    this.fail(
      "xml_structure_error",
      `<${names[0]}> must not have attributes (found "${name}")`,
      tag.start,
    );
  }

  private endOfOpenTag(tag: OpenTag): number {
    return this.index;
  }

  private readBody(tag: OpenTag, element: string): ParsedBody {
    if (tag.selfClosing) {
      this.fail(
        "xml_structure_error",
        `<${element}> body must be one CDATA section`,
        tag.start,
      );
    }

    this.skipWhitespace();

    const start = this.index;

    if (!this.source.startsWith("<![CDATA[", start)) {
      if (this.index >= this.source.length) {
        this.fail("xml_parse_error", `unexpected end of document inside <${element}>`, start);
      }
      if (this.source.startsWith("<", start)) {
        this.fail("xml_structure_error", `<${element}> body must be one CDATA section`, start);
      }
      this.fail(
        "xml_structure_error",
        `character data outside CDATA in <${element}>`,
        start,
      );
    }

    const contentStart = start + 9;
    const end = this.source.indexOf("]]>", contentStart);

    if (end === -1) {
      this.fail(
        "xml_parse_error",
        `unterminated CDATA section in <${element}>`,
        contentStart,
      );
    }

    const body = this.source.slice(contentStart, end);

    if (body.length === 0) {
      this.fail(
        "xml_structure_error",
        `<${element}> body must not be empty`,
        start,
      );
    }

    const bodyBytes = Buffer.byteLength(body, "utf8");

    if (bodyBytes > MAX_XML_BODY_BYTES) {
      const id = tag.attributes.get("id");
      const label = id === undefined ? `<${element}>` : `<${element} id="${id}">`;
      throw new XmlError(
        "xml_limit_exceeded",
        `${label} body is ${bodyBytes} bytes, limit is ${MAX_XML_BODY_BYTES}`,
        positionAt(this.source, start),
      );
    }

    this.index = end + 3;
    this.skipWhitespace();

    if (this.source.startsWith("<![CDATA[", this.index)) {
      this.fail(
        "xml_structure_error",
        `<${element}> body must contain exactly one CDATA section`,
        this.index,
      );
    }

    if (!this.source.startsWith("</", this.index)) {
      if (this.index >= this.source.length) {
        this.fail("xml_parse_error", `unexpected end of document inside <${element}>`, this.index);
      }
      if (this.source.startsWith("<", this.index)) {
        this.fail(
          "xml_structure_error",
          `<${element}> must not contain nested elements`,
          this.index,
        );
      }
      this.fail(
        "xml_structure_error",
        `character data outside CDATA in <${element}>`,
        this.index,
      );
    }

    const closeStart = this.index;
    const closing = this.readClosingTag();

    if (closing !== element) {
      this.fail(
        "xml_parse_error",
        `expected </${element}> but found </${closing}>`,
        closeStart,
      );
    }

    return { body, start };
  }

  private readClosingTag(): string {
    const start = this.index;

    if (!this.source.startsWith("</", start)) {
      this.fail("xml_parse_error", "expected a closing tag", start);
    }

    this.index = start + 2;
    const name = this.readName(TAG_NAME, "closing tag name");

    if (this.source.startsWith(":", this.index)) {
      this.failUnsupported(start, "XML namespaces");
    }

    this.skipWhitespace();

    if (!this.source.startsWith(">", this.index)) {
      this.fail("xml_parse_error", `unterminated </${name}> tag`, start);
    }

    this.index += 1;
    return name;
  }

  private readName(pattern: RegExp, label: string): string {
    const match = pattern.exec(this.source.slice(this.index));

    if (match === null) {
      this.fail("xml_parse_error", `expected an ${label}`, this.index);
    }

    this.index += match[0].length;
    return match[0];
  }

  private fail(code: XmlErrorCode, message: string, index: number): never {
    throw new XmlError(code, message, positionAt(this.source, index));
  }

  private failUnsupported(index: number, construct: string): never {
    this.fail("xml_unsupported_construct", `${construct} are not supported`, index);
  }
}

function isWhitespace(char: string): boolean {
  return char === " " || char === "\t" || char === "\n" || char === "\r";
}

function positionAt(source: string, index: number): XmlPosition {
  const limit = Math.min(index, source.length);
  let line = 1;
  let column = 1;

  for (let cursor = 0; cursor < limit; cursor += 1) {
    if (source[cursor] === "\n") {
      line += 1;
      column = 1;
    } else {
      column += 1;
    }
  }

  return { line, column };
}

/**
 * Разбирает документ целиком. Любая ошибка — `XmlError`; частичный
 * результат наружу не отдаётся.
 */
export function parseXmlApplication(source: string): XmlApplicationDocument {
  const bytes = Buffer.byteLength(source, "utf8");

  if (bytes > MAX_XML_DOCUMENT_BYTES) {
    throw new XmlError(
      "xml_limit_exceeded",
      `document is ${bytes} bytes, limit is ${MAX_XML_DOCUMENT_BYTES}`,
    );
  }

  return new Parser(source).parse();
}
