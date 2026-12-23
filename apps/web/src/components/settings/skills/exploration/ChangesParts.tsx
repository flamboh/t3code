import { LaptopIcon, MonitorIcon, ServerIcon } from "lucide-react";
import type { ReactNode } from "react";

import { Button } from "../../../ui/button";
import {
  computerName,
  splitChange,
  versionHunks,
  type ChangesActions,
  type VersionHunk,
} from "./ChangesModel";
import type { SampleComputer, SampleLibrary, SampleSkill } from "./sampleLibrary";

const COMPUTER_ICONS = { laptop: LaptopIcon, desktop: MonitorIcon, server: ServerIcon } as const;

export function ComputerIcon({ kind }: { readonly kind: SampleComputer["kind"] }) {
  const Icon = COMPUTER_ICONS[kind];
  return <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />;
}

function VersionSide({
  label,
  note,
  hunks,
  side,
  action,
}: {
  readonly label: string;
  readonly note?: string | undefined;
  readonly hunks: ReadonlyArray<VersionHunk>;
  readonly side: "left" | "right";
  readonly action?: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col">
      <div className="flex min-w-0 items-baseline gap-2 px-3 pt-2 pb-1.5 text-xs">
        <span className="shrink-0 font-medium text-foreground">{label}</span>
        {note ? <span className="min-w-0 truncate text-muted-foreground">{note}</span> : null}
      </div>
      <div dir="ltr" className="flex-1 pb-2 font-mono text-xs leading-relaxed">
        {hunks.map((hunk, index) => {
          const lines = hunk[side];
          const others = hunk[side === "left" ? "right" : "left"];
          return (
            <div
              key={`${hunk.context}-${hunk.left.join()}-${hunk.right.join()}`}
              className={index > 0 ? "mt-1.5" : undefined}
            >
              {hunk.context === null ? null : (
                <p className="truncate px-3 text-muted-foreground/70">{hunk.context}</p>
              )}
              {lines.length === 0 ? (
                <p className="px-3 font-sans text-muted-foreground italic">Not in this version</p>
              ) : (
                lines.map((line, lineIndex) => {
                  const parts = splitChange(line, others[lineIndex]);
                  return (
                    <p
                      key={`${line}-${lines.slice(0, lineIndex).filter((item) => item === line).length}`}
                      className="min-h-5 whitespace-pre-wrap bg-info/6 px-3 wrap-anywhere"
                    >
                      {parts.before}
                      {parts.changed ? (
                        <mark className="rounded-xs bg-info/20 text-foreground">
                          {parts.changed}
                        </mark>
                      ) : null}
                      {parts.after}
                    </p>
                  );
                })
              )}
            </div>
          );
        })}
      </div>
      {action ? <div className="px-3 pb-3">{action}</div> : null}
    </div>
  );
}

export function VersionPair({
  left,
  right,
}: {
  readonly left: { label: string; note?: string; contents: string; action?: ReactNode };
  readonly right: { label: string; note?: string; contents: string; action?: ReactNode };
}) {
  const hunks = versionHunks(left.contents, right.contents);
  return (
    <div className="grid overflow-hidden rounded-lg border border-border/60 bg-background sm:grid-cols-2 sm:divide-x sm:divide-border/60 max-sm:divide-y max-sm:divide-border/60">
      <VersionSide
        label={left.label}
        note={left.note}
        hunks={hunks}
        side="left"
        action={left.action}
      />
      <VersionSide
        label={right.label}
        note={right.note}
        hunks={hunks}
        side="right"
        action={right.action}
      />
    </div>
  );
}

export function ConflictChoice({
  library,
  skill,
  actions,
}: {
  readonly library: SampleLibrary;
  readonly skill: SampleSkill;
  readonly actions: ChangesActions;
}) {
  if (!skill.conflict) return null;
  const home = library.computers.find((computer) => computer.home)?.name ?? "Home";
  const other = computerName(library, skill.conflict.computerId);
  return (
    <div className="space-y-2">
      <VersionPair
        left={{
          label: home,
          note: skill.edited,
          contents: skill.files[0]?.contents ?? "",
          action: (
            <Button size="sm" variant="outline" onClick={() => actions.settle(skill, "mine")}>
              Keep {home}'s
            </Button>
          ),
        }}
        right={{
          label: other,
          note: skill.conflict.when,
          contents: skill.conflict.theirs,
          action: (
            <Button size="sm" variant="outline" onClick={() => actions.settle(skill, "theirs")}>
              Use {other}'s
            </Button>
          ),
        }}
      />
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
        <Button size="sm" variant="ghost" onClick={() => actions.settle(skill, "both")}>
          Keep both
        </Button>
        <span>
          Saves {other}'s as {skill.id}-2.
        </span>
      </div>
    </div>
  );
}
