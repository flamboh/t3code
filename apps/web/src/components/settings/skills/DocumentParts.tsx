import {
  agentName,
  type DiffLine,
  type ItemStatus,
  linesNearChanges,
  skillPreviewText,
  type StatusTone,
} from "@t3tools/client-runtime/skill-library";
import type { ProviderDriverKind } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { BotIcon, ChevronDownIcon, ChevronLeftIcon } from "lucide-react";
import { Fragment, type ReactElement, type ReactNode, useState } from "react";

import ChatMarkdown from "~/components/ChatMarkdown";
import { ProviderInstanceIcon } from "~/components/chat/ProviderInstanceIcon";
import { EnvironmentMachineIcon } from "~/components/EnvironmentMachineIcon";
import { Button, InlineButton } from "~/components/ui/button";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "~/components/ui/popover";
import { ScrollArea } from "~/components/ui/scroll-area";
import { Spinner } from "~/components/ui/spinner";
import { Textarea } from "~/components/ui/textarea";
import { Toggle, ToggleGroup } from "~/components/ui/toggle-group";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { cn } from "~/lib/utils";
import { useAskAgent } from "./useAskAgent";
import { type OpenLibrary, usePending } from "./useSkillLibrary";

const TONE_DOT: Record<StatusTone, string> = {
  good: "bg-success",
  quiet: "bg-muted-foreground/50",
  warning: "bg-warning",
};

export type EditorMode = "edit" | "preview";

export function MachineIcon({
  library,
  environmentId,
}: {
  readonly library: OpenLibrary;
  readonly environmentId: string;
}) {
  const machine = library.machines.find((entry) => entry.environmentId === environmentId);
  return (
    <EnvironmentMachineIcon
      aria-hidden
      kind={machine?.machine ?? "desktop"}
      className="size-3.5 shrink-0 text-muted-foreground"
    />
  );
}

export function AgentIcon({ driver }: { readonly driver: ProviderDriverKind }) {
  return (
    <ProviderInstanceIcon driverKind={driver} displayName={agentName(driver)} size="compact" />
  );
}

export function AgentIcons({ agents }: { readonly agents: ReadonlyArray<ProviderDriverKind> }) {
  return (
    <ul className="flex flex-wrap items-center gap-1.5">
      {agents.map((driver) => (
        <li key={driver}>
          <Tooltip>
            <TooltipTrigger render={<span className="flex" />}>
              <AgentIcon driver={driver} />
              <span className="sr-only">{agentName(driver)}</span>
            </TooltipTrigger>
            <TooltipPopup>{agentName(driver)}</TooltipPopup>
          </Tooltip>
        </li>
      ))}
    </ul>
  );
}

export function StatusLine({
  library,
  status,
}: {
  readonly library: OpenLibrary;
  readonly status: ItemStatus;
}) {
  const dot = (
    <span
      aria-hidden
      className={cn("me-1.5 inline-block size-1.5 shrink-0 rounded-full", TONE_DOT[status.tone])}
    />
  );
  if (status.rows.length < 2) {
    return (
      <p className="flex items-center text-muted-foreground">
        {dot}
        {status.text}
      </p>
    );
  }
  return (
    <Popover>
      <PopoverTrigger render={<InlineButton tone="muted" />}>
        {dot}
        {status.text}
        <ChevronDownIcon aria-hidden className="size-3 shrink-0" />
      </PopoverTrigger>
      <PopoverPopup align="start" width="lg" padding="compact">
        <PopoverTitle className="my-1.5">
          <T>Where this is</T>
        </PopoverTitle>
        <ul className="divide-y divide-border/60">
          {status.rows.map((row) => (
            <li key={row.environmentId} className="py-2 text-sm">
              <div className="flex items-center gap-2">
                <MachineIcon library={library} environmentId={row.environmentId} />
                <span dir="auto" className="min-w-0 truncate">
                  {row.label}
                </span>
                {row.home ? (
                  <span className="text-xs text-muted-foreground">
                    <T context="the computer that holds the library">Home</T>
                  </span>
                ) : null}
                <span
                  className={cn(
                    "ms-auto text-end text-xs",
                    row.tone === "warning" ? "text-warning-foreground" : "text-muted-foreground",
                  )}
                >
                  {row.text}
                </span>
              </div>
              {row.reason === null ? null : (
                <p className="mt-1 text-xs text-muted-foreground wrap-anywhere">{row.reason}</p>
              )}
            </li>
          ))}
        </ul>
      </PopoverPopup>
    </Popover>
  );
}

export function AskAgent({
  library,
  title,
  promptFor,
  trigger,
}: {
  readonly library: OpenLibrary;
  readonly title: string;
  readonly promptFor: (request: string) => string;
  readonly trigger?: ReactElement;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const [request, setRequest] = useState("");
  const { pending, run } = usePending();
  const { available, ask } = useAskAgent(library.environmentId);
  if (!available) return null;
  const ideas = [gt`Make it shorter`, gt`Check it for mistakes`, gt`Test it on a real task`];
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          trigger ?? (
            <Button size="sm" variant="outline">
              <BotIcon />
              <T>Ask an agent</T>
            </Button>
          )
        }
      />
      <PopoverPopup align="end" width="md">
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (request.trim() !== "" && pending === null) {
              void run("ask", () => ask(promptFor(request)));
            }
          }}
        >
          <PopoverTitle>{title}</PopoverTitle>
          <Textarea
            size="sm"
            rows={3}
            aria-label={gt`Request`}
            placeholder={gt`Add a step about screenshots`}
            value={request}
            onChange={(event) => setRequest(event.target.value)}
          />
          <div className="flex flex-wrap gap-1.5">
            {ideas.map((idea) => (
              <Button key={idea} size="xs" variant="outline" onClick={() => setRequest(idea)}>
                {idea}
              </Button>
            ))}
          </div>
          <div className="flex items-center justify-between gap-3">
            <p className="text-xs text-muted-foreground">
              <T>Opens a new thread. You pick the agent there.</T>
            </p>
            <Button type="submit" size="sm" disabled={request.trim() === "" || pending !== null}>
              {pending === null ? null : <Spinner size="sm" />}
              <T>Continue</T>
            </Button>
          </div>
        </form>
      </PopoverPopup>
    </Popover>
  );
}

export function DocumentFrame({
  status,
  dirty,
  saving,
  actions,
  children,
  onSave,
  onDiscard,
  onBack,
}: {
  readonly status: ReactNode;
  readonly dirty: boolean;
  readonly saving: boolean;
  readonly actions: ReactNode;
  readonly children: ReactNode;
  readonly onSave: () => void;
  readonly onDiscard: () => void;
  readonly onBack: () => void;
}) {
  const gt = useGT();
  return (
    <div
      className="flex min-h-0 min-w-0 flex-1 flex-col"
      onKeyDown={(event) => {
        if (event.key.toLowerCase() !== "s" || !(event.metaKey || event.ctrlKey)) return;
        event.preventDefault();
        if (dirty && !saving) onSave();
      }}
    >
      <div className="flex shrink-0 flex-wrap items-center gap-x-1 gap-y-1.5 border-b border-border/60 px-3 py-2 @2xl/library:min-h-12 @2xl/library:px-5">
        <div className="me-auto @2xl/library:hidden">
          <Button size="icon-sm" variant="ghost" aria-label={gt`Back to the list`} onClick={onBack}>
            <ChevronLeftIcon className="rtl:-scale-x-100" />
          </Button>
        </div>
        <div className="order-last w-full min-w-0 text-xs [--inline-button-text-align:start] [--inline-button-white-space:normal] @2xl/library:order-none @2xl/library:w-auto @2xl/library:flex-1">
          {status}
        </div>
        {actions}
      </div>
      <ScrollArea radius="none" focusRing={false}>
        <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col gap-4 px-4 py-5 @2xl/library:px-8">
          {children}
        </div>
      </ScrollArea>
      {dirty ? (
        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-border/60 px-3 py-2 @2xl/library:px-5">
          <p role="status" className="me-auto text-xs text-muted-foreground">
            <T>Unsaved edits</T>
          </p>
          <Button size="sm" variant="ghost" disabled={saving} onClick={onDiscard}>
            <T context="button, throws away unsaved edits">Discard</T>
          </Button>
          <Button size="sm" disabled={saving} onClick={onSave}>
            {saving ? <Spinner size="sm" /> : null}
            <T>Save</T>
          </Button>
        </div>
      ) : null}
    </div>
  );
}

export function TextEditor({
  label,
  value,
  markdown,
  readOnly,
  mode,
  onModeChange,
  onChange,
  toolbar,
  placeholder,
  preview,
}: {
  readonly label: string;
  readonly value: string;
  readonly markdown: boolean;
  readonly readOnly: boolean;
  readonly mode: EditorMode;
  readonly onModeChange: (mode: EditorMode) => void;
  readonly onChange: (value: string) => void;
  readonly toolbar: ReactNode;
  readonly placeholder: string;
  readonly preview?: ReactNode;
}) {
  return (
    <div className="flex flex-1 flex-col gap-3">
      <EditorToolbar markdown={markdown} mode={mode} onModeChange={onModeChange}>
        {toolbar}
      </EditorToolbar>
      {markdown && mode === "preview" ? (
        (preview ?? <MarkdownPreview text={value} />)
      ) : (
        <textarea
          key={label}
          aria-label={label}
          dir={markdown ? "auto" : "ltr"}
          spellCheck={markdown}
          readOnly={readOnly}
          placeholder={placeholder}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          className="field-sizing-content min-h-72 w-full flex-1 resize-none bg-transparent font-mono text-base leading-relaxed text-foreground outline-none wrap-anywhere placeholder:text-placeholder sm:text-sm"
        />
      )}
    </div>
  );
}

export function MarkdownPreview({ text }: { readonly text: string }) {
  return text.trim() === "" ? (
    <p className="text-sm text-muted-foreground">
      <T>Nothing to preview yet.</T>
    </p>
  ) : (
    <ChatMarkdown text={skillPreviewText(text)} cwd={undefined} />
  );
}

export function EditorToolbar({
  markdown,
  mode,
  onModeChange,
  children,
}: {
  readonly markdown: boolean;
  readonly mode: EditorMode;
  readonly onModeChange: (mode: EditorMode) => void;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  return (
    <div className="flex min-h-9 items-center gap-3 border-b border-border/60 pb-2">
      <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">{children}</div>
      {markdown ? (
        <ToggleGroup
          aria-label={gt`Editor mode`}
          value={[mode]}
          onValueChange={(next) => {
            if (next[0] === "edit" || next[0] === "preview") onModeChange(next[0]);
          }}
        >
          <Toggle value="edit">
            <T context="verb, shows the text editor">Edit</T>
          </Toggle>
          <Toggle value="preview">
            <T context="shows the formatted text">Preview</T>
          </Toggle>
        </ToggleGroup>
      ) : null}
    </div>
  );
}

export function DiffView({ lines }: { readonly lines: ReadonlyArray<DiffLine> }) {
  const shown = linesNearChanges(lines, (line) => line.kind !== "same", 3);
  if (shown.length === 0) {
    return (
      <p className="p-3 text-sm text-muted-foreground">
        <T>This file is the same as now.</T>
      </p>
    );
  }
  return (
    <div dir="ltr" className="py-1.5 font-mono text-xs leading-5">
      {shown.map(({ line, gap }, index) => (
        <Fragment key={line.key}>
          {gap && index > 0 ? <LineGap /> : null}
          <div
            className={cn(
              "flex gap-2 px-3",
              line.kind === "added" && "bg-success/12",
              line.kind === "removed" && "bg-destructive/12",
              line.kind === "same" && "text-muted-foreground",
            )}
          >
            <span className="w-2 shrink-0 select-none">
              {line.kind === "added" ? "+" : line.kind === "removed" ? "-" : ""}
            </span>
            <span className="min-h-5 min-w-0 whitespace-pre-wrap wrap-anywhere">{line.text}</span>
          </div>
        </Fragment>
      ))}
    </div>
  );
}

export function LineGap() {
  return <div aria-hidden className="mx-3 my-1.5 border-t border-dashed border-border" />;
}
