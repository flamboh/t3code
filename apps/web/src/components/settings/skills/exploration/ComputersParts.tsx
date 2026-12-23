import {
  CheckIcon,
  CircleAlertIcon,
  ClockIcon,
  DownloadIcon,
  MinusIcon,
  RefreshCwIcon,
  ShieldAlertIcon,
  type LucideIcon,
} from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "~/lib/utils";
import { Button } from "../../../ui/button";
import { type CellState, type ComputersPage, STATE_LABELS } from "./ComputersModel";
import type { SampleComputer, SampleSkill } from "./sampleLibrary";

const STATE_STYLES: Record<CellState, { readonly icon: LucideIcon; readonly tone: string }> = {
  current: { icon: CheckIcon, tone: "text-muted-foreground" },
  waiting: { icon: ClockIcon, tone: "text-muted-foreground" },
  updating: { icon: RefreshCwIcon, tone: "text-info-foreground" },
  conflict: { icon: CircleAlertIcon, tone: "font-medium text-destructive-foreground" },
  notInstalled: { icon: DownloadIcon, tone: "text-foreground" },
  needsApproval: { icon: ShieldAlertIcon, tone: "text-warning-foreground" },
  off: { icon: MinusIcon, tone: "text-muted-foreground/60" },
};

export function CopyState({
  state,
  quiet = false,
}: {
  readonly state: CellState;
  readonly quiet?: boolean;
}) {
  const { icon: Icon, tone } = STATE_STYLES[state];
  const iconOnly = quiet && (state === "current" || state === "off");
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-xs whitespace-nowrap", tone)}>
      <Icon aria-hidden className="size-3.5 shrink-0" />
      <span className={iconOnly ? "sr-only" : undefined}>{STATE_LABELS[state]}</span>
    </span>
  );
}

export function CopyActions({
  page,
  skill,
  computer,
  onAct,
  showOpen = false,
}: {
  readonly page: ComputersPage;
  readonly skill: SampleSkill;
  readonly computer: SampleComputer;
  readonly onAct?: () => void;
  readonly showOpen?: boolean;
}) {
  const state = page.skillState(skill, computer);
  const run = (action: () => void) => () => {
    onAct?.();
    action();
  };
  return (
    <>
      {state === "conflict" ? (
        <Button size="xs" onClick={run(() => page.openConflict(skill.id))}>
          Resolve
        </Button>
      ) : null}
      {state === "notInstalled" ? (
        <Button size="xs" onClick={run(() => page.putOn(skill, computer))}>
          Install
        </Button>
      ) : null}
      {state === "needsApproval" ? (
        <Button size="xs" onClick={run(() => page.putOn(skill, computer))}>
          Allow
        </Button>
      ) : null}
      {state === "off" ? (
        <Button size="xs" onClick={run(() => page.openTurnOn(computer.id))}>
          See what changes
        </Button>
      ) : null}
      {showOpen ? (
        <Button size="xs" variant="outline" onClick={run(() => page.openSkill(skill.id))}>
          Open skill
        </Button>
      ) : null}
      {showOpen && !computer.home && (state === "current" || state === "waiting") ? (
        <Button size="xs" variant="ghost-muted" onClick={run(() => page.takeOff(skill, computer))}>
          Remove from here
        </Button>
      ) : null}
    </>
  );
}

export function SourceEditor({
  label,
  value,
  onChange,
  onSave,
  placeholder,
}: {
  readonly label: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly onSave: () => void;
  readonly placeholder?: string;
}) {
  return (
    <textarea
      aria-label={label}
      dir="auto"
      spellCheck={false}
      placeholder={placeholder}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      onKeyDown={(event) => {
        if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
          event.preventDefault();
          onSave();
        }
      }}
      className="block min-h-0 w-full flex-1 resize-none bg-transparent px-4 py-3 font-mono text-xs leading-relaxed text-foreground outline-none placeholder:text-placeholder focus-visible:ring-2 focus-visible:ring-ring/40 focus-visible:ring-inset"
    />
  );
}

export function Notice({
  children,
  action,
  tone,
}: {
  readonly children: ReactNode;
  readonly action: ReactNode;
  readonly tone: "error" | "info";
}) {
  return (
    <div
      className={cn(
        "flex flex-wrap items-center justify-between gap-2 rounded-lg px-3 py-2 text-xs",
        tone === "error"
          ? "bg-destructive/8 text-destructive-foreground dark:bg-destructive/16"
          : "bg-info/8 text-info-foreground dark:bg-info/16",
      )}
    >
      <p className="min-w-0 flex-1 basis-48">{children}</p>
      {action}
    </div>
  );
}
