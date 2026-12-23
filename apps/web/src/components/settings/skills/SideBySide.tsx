import {
  type ComparedLine,
  compareTexts,
  linesNearChanges,
} from "@t3tools/client-runtime/skill-library";
import { T } from "gt-react";
import { Fragment, type ReactNode } from "react";

import { cn } from "~/lib/utils";
import { LineGap } from "./DocumentParts";
import { type VersionText, VersionNote } from "./VersionText";

interface Side {
  readonly title: ReactNode;
  readonly version: VersionText;
  readonly action: ReactNode;
}

function Version({
  side,
  lines,
  whole,
}: {
  readonly side: Side;
  readonly lines: ReadonlyArray<ComparedLine>;
  readonly whole: boolean;
}) {
  const shown = whole
    ? lines.map((line) => ({ line, gap: false }))
    : linesNearChanges(lines, (line) => line.changed, 1);
  return (
    <section className="flex min-w-0 flex-col overflow-hidden rounded-lg border border-border bg-background">
      <div className="flex min-h-10 flex-wrap items-center justify-between gap-2 border-b border-border/60 py-1.5 ps-3 pe-1.5">
        <p className="min-w-0 text-xs text-muted-foreground wrap-anywhere">{side.title}</p>
        {side.action}
      </div>
      {side.version.kind === "text" ? (
        <div dir="ltr" className="max-h-64 overflow-y-auto py-1.5 font-mono text-xs leading-5">
          {shown.length === 0 ? (
            <p className="px-3 font-sans text-muted-foreground">
              <T>Nothing extra in this version.</T>
            </p>
          ) : null}
          {shown.map(({ line, gap }, index) => (
            <Fragment key={line.number}>
              {gap && index > 0 ? <LineGap /> : null}
              <div
                className={cn(
                  "flex gap-3 px-3",
                  line.changed ? "bg-warning/12 text-foreground" : "text-muted-foreground",
                )}
              >
                <span
                  aria-hidden
                  className="w-7 shrink-0 text-end text-muted-foreground tabular-nums select-none"
                >
                  {line.number}
                </span>
                <span className="min-h-5 min-w-0 whitespace-pre-wrap wrap-anywhere">
                  {line.text}
                </span>
              </div>
            </Fragment>
          ))}
        </div>
      ) : (
        <VersionNote version={side.version} />
      )}
    </section>
  );
}

export function SideBySide({
  left,
  right,
  whole,
}: {
  readonly left: Side;
  readonly right: Side;
  readonly whole: boolean;
}) {
  const textOf = (version: VersionText) => (version.kind === "text" ? version.text : "");
  const compared = compareTexts(textOf(left.version), textOf(right.version));
  return (
    <div className="grid gap-2 @xl/versions:grid-cols-2">
      <Version side={left} lines={compared.left} whole={whole} />
      <Version side={right} lines={compared.right} whole={whole} />
    </div>
  );
}
