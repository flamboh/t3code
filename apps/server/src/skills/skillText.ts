import { parse as parseYamlDocument } from "yaml";

import { quoteSpecialValues } from "../provider/Drivers/skillFrontmatter.ts";

const SCRIPT_EXTENSION = /\.(?:sh|bash|zsh|fish|ps1|bat|cmd|py|rb|pl|js|mjs|cjs|ts|mts|php)$/i;

export const isScriptPath = (path: string) =>
  path.startsWith("bin/") || SCRIPT_EXTENSION.test(path);

const trimDotsAndHyphens = (name: string) => name.replace(/^[.-]+/, "").replace(/[.-]+$/, "");

// Matches the skills CLI's sanitizeName, which decides the folder an install lands in.
export function skillFolderName(name: string): string {
  const normalized = name.toLowerCase().normalize("NFC");
  const ascii = trimDotsAndHyphens(normalized.replace(/[^a-z0-9._]+/g, "-")).slice(0, 255);
  if (/[a-z0-9]/.test(ascii)) return ascii;
  const cleaned = normalized
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, "-")
    .replace(/(^|-)[\p{M}-]+/gu, "$1");
  let unicode = "";
  let bytes = 0;
  for (const { segment } of new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(
    cleaned,
  )) {
    bytes += new TextEncoder().encode(segment).byteLength;
    if (bytes > 255) break;
    unicode += segment;
  }
  return unicode.replace(/-+$/, "") || ascii || "unnamed-skill";
}

function parseFrontmatter(yaml: string): unknown {
  for (const text of [yaml, quoteSpecialValues(yaml)]) {
    try {
      return parseYamlDocument(text);
    } catch {
      continue;
    }
  }
  return undefined;
}

export function describeSkill(contents: string): {
  readonly name: string | undefined;
  readonly description: string;
} {
  const match = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(contents);
  const parsed = match === null ? undefined : parseFrontmatter(match[1] ?? "");
  const field = (key: "name" | "description") => {
    const value =
      typeof parsed === "object" && parsed !== null && key in parsed
        ? (parsed as Readonly<Record<string, unknown>>)[key]
        : undefined;
    return typeof value === "string" ? value.trim() : "";
  };
  return { name: field("name") || undefined, description: field("description") };
}
