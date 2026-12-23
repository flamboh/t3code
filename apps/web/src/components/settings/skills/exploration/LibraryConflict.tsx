import { TriangleAlertIcon } from "lucide-react";
import { Fragment, type ReactNode, useState } from "react";

import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";
import { type ComparedLine, compareLines, skillContents } from "./LibraryModel";
import type { SampleComputer, SampleConflict, SampleSkill } from "./sampleLibrary";

function Version({
  name,
  when,
  lines,
  whole,
  action,
}: {
  readonly name: string;
  readonly when: string;
  readonly lines: ReadonlyArray<ComparedLine>;
  readonly whole: boolean;
  readonly action: ReactNode;
}) {
  const shown = lines.filter(
    (_, index) => whole || lines.slice(Math.max(0, index - 1), index + 2).some((l) => l.changed),
  );
  return (
    <section
      aria-label={`${name}'s version`}
      className="flex min-w-0 flex-col overflow-hidden rounded-lg border border-border bg-background"
    >
      <div className="flex min-h-10 items-center justify-between gap-2 border-b border-border/60 py-1.5 ps-3 pe-1.5">
        <p className="min-w-0 truncate text-xs text-muted-foreground">
          <span className="font-medium text-foreground">{name}</span>, {when}
        </p>
        {action}
      </div>
      <div dir="ltr" className="max-h-64 overflow-y-auto py-1.5 font-mono text-xs leading-5">
        {shown.length === 0 ? (
          <p className="px-3 text-muted-foreground">Nothing extra in this version.</p>
        ) : null}
        {shown.map((line, index) => (
          <Fragment key={line.number}>
            {index > 0 && shown[index - 1]?.number !== line.number - 1 ? (
              <div aria-hidden className="mx-3 my-1.5 border-t border-dashed border-border" />
            ) : null}
            <div
              className={cn(
                "flex gap-3 px-3",
                line.changed ? "bg-warning/12 text-foreground" : "text-muted-foreground",
              )}
            >
              <span
                aria-hidden
                className="w-5 shrink-0 text-end text-muted-foreground tabular-nums"
              >
                {line.number}
              </span>
              <span className="min-h-5 min-w-0 whitespace-pre-wrap wrap-anywhere">{line.text}</span>
            </div>
          </Fragment>
        ))}
      </div>
    </section>
  );
}

export function LibraryConflict({
  skill,
  conflict,
  computers,
  dirty,
  onResolve,
}: {
  readonly skill: SampleSkill;
  readonly conflict: SampleConflict;
  readonly computers: ReadonlyArray<SampleComputer>;
  readonly dirty: boolean;
  readonly onResolve: (choice: "mine" | "theirs" | "both") => void;
}) {
  const [whole, setWhole] = useState(false);
  const home = computers.find((computer) => computer.home)?.name ?? "Home";
  const other =
    computers.find((computer) => computer.id === conflict.computerId)?.name ?? "Other computer";
  const compared = compareLines(skillContents(skill), conflict.theirs);
  return (
    <section
      aria-label="Two versions"
      className="@container/conflict space-y-3 rounded-xl border border-warning/32 bg-warning-surface p-3"
    >
      <div className="flex items-start gap-2 text-sm">
        <TriangleAlertIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-warning" />
        <div className="min-w-0">
          <h3 className="font-medium text-warning-foreground">
            {home} and {other} both changed this skill
          </h3>
          <p className="text-xs text-muted-foreground">
            {dirty
              ? "Save or discard your edits below, then pick a version."
              : "Pick the version every computer should have. Changed lines are marked."}
          </p>
        </div>
      </div>
      <div className="grid gap-2 @xl/conflict:grid-cols-2">
        <Version
          name={home}
          when={skill.edited}
          lines={compared.mine}
          whole={whole}
          action={
            <Button size="xs" variant="outline" disabled={dirty} onClick={() => onResolve("mine")}>
              Keep {home}'s
            </Button>
          }
        />
        <Version
          name={other}
          when={conflict.when}
          lines={compared.theirs}
          whole={whole}
          action={
            <Button
              size="xs"
              variant="outline"
              disabled={dirty}
              onClick={() => onResolve("theirs")}
            >
              Use {other}'s
            </Button>
          }
        />
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Button size="xs" variant="outline" disabled={dirty} onClick={() => onResolve("both")}>
          Keep both
        </Button>
        <p className="min-w-52 flex-1 text-xs text-muted-foreground">
          {other}'s becomes a second skill, {skill.name}-2.
        </p>
        <Button size="xs" variant="ghost-muted" onClick={() => setWhole(!whole)}>
          {whole ? "Show changes only" : "Show whole files"}
        </Button>
      </div>
    </section>
  );
}
