import { ArrowLeftIcon } from "lucide-react";
import { useState } from "react";

import { EnvironmentMachineIcon } from "../../../EnvironmentMachineIcon";
import { Badge } from "../../../ui/badge";
import { Button } from "../../../ui/button";
import { ScrollArea } from "../../../ui/scroll-area";
import { toastManager } from "../../../ui/toast";
import { ToggleGroup, ToggleGroupItem } from "../../../ui/toggle-group";
import { type ComputersPage, isDifferent, presence } from "./ComputersModel";
import { CopyActions, CopyState, SourceEditor } from "./ComputersParts";
import { sampleActions, type SampleComputer } from "./sampleLibrary";

function ComposedPart({ label, text }: { readonly label: string; readonly text: string }) {
  return (
    <section className="space-y-1">
      <h4 className="text-2xs font-medium text-muted-foreground">{label}</h4>
      {text.trim() ? (
        <p
          dir="auto"
          className="font-mono text-xs leading-relaxed wrap-anywhere whitespace-pre-wrap"
        >
          {text.trim()}
        </p>
      ) : (
        <p className="text-xs text-muted-foreground">Nothing added.</p>
      )}
    </section>
  );
}

function ComputerInstructions({
  page,
  computer,
}: {
  readonly page: ComputersPage;
  readonly computer: SampleComputer;
}) {
  const [provider, setProvider] = useState(computer.providers[0] ?? "");
  const { shared, byComputer, byProvider } = page.library.instructions;
  const saved = byComputer[computer.id] ?? "";
  const key = `instructions:computer:${computer.id}`;
  const value = page.drafts.values[key] ?? saved;
  const dirty = value !== saved;
  const save = () => {
    if (!dirty) return;
    sampleActions.setInstructions({ kind: "computer", id: computer.id }, value);
    page.instructionsSaved([computer]);
    page.drafts.clear(key);
    toastManager.add({ type: "success", title: `Saved instructions for ${computer.name}` });
  };
  return (
    <section className="space-y-3">
      <div className="space-y-0.5">
        <h3 className="text-sm font-medium">Instructions on {computer.name}</h3>
        <p className="text-xs text-muted-foreground">
          What you write here is added to your shared instructions, on this computer only.
        </p>
      </div>
      <div className="grid gap-3 @3xl:grid-cols-2">
        <div className="flex h-120 min-w-0 flex-col overflow-hidden rounded-lg border">
          <div className="flex h-10 shrink-0 items-center border-b bg-muted/40 px-4 text-xs font-medium">
            Only for {computer.name}
          </div>
          <SourceEditor
            label={`Instructions only for ${computer.name}`}
            placeholder={`Say what is special about ${computer.name}.`}
            value={value}
            onChange={(next) => page.drafts.set(key, next)}
            onSave={save}
          />
          <div className="flex shrink-0 items-center justify-end gap-2 border-t px-3 py-2">
            {dirty ? (
              <Button size="xs" variant="ghost" onClick={() => page.drafts.clear(key)}>
                Discard
              </Button>
            ) : null}
            <Button size="xs" disabled={!dirty} onClick={save}>
              Save
            </Button>
          </div>
        </div>
        <div className="flex h-120 min-w-0 flex-col overflow-hidden rounded-lg border bg-muted/20">
          <div className="flex h-10 shrink-0 items-center justify-between gap-2 overflow-x-auto border-b bg-muted/40 ps-4 pe-2">
            <span className="text-xs font-medium whitespace-nowrap">What agents read</span>
            <ToggleGroup
              aria-label="Provider"
              value={[provider]}
              onValueChange={(next) => {
                if (next[0]) setProvider(next[0]);
              }}
            >
              {computer.providers.map((name) => (
                <ToggleGroupItem key={name} value={name}>
                  {name}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </div>
          <ScrollArea>
            <div className="space-y-4 px-4 py-3">
              <ComposedPart label="Shared" text={shared} />
              {byProvider[provider]?.trim() ? (
                <ComposedPart label={`${provider} only`} text={byProvider[provider]} />
              ) : null}
              <ComposedPart
                label={dirty ? `${computer.name} only, not saved` : `${computer.name} only`}
                text={value}
              />
            </div>
          </ScrollArea>
          <div className="flex shrink-0 justify-end border-t px-3 py-2">
            <Button size="xs" variant="outline" onClick={page.openInstructions}>
              Edit shared
            </Button>
          </div>
        </div>
      </div>
    </section>
  );
}

function Differences({
  page,
  computer,
}: {
  readonly page: ComputersPage;
  readonly computer: SampleComputer;
}) {
  const skills = page.library.skills.filter((skill) =>
    isDifferent(page.skillState(skill, computer)),
  );
  const instructionsState = page.instructionsState(computer);
  const instructionsDiffer = isDifferent(instructionsState);
  return (
    <section className="space-y-3">
      <h3 className="text-sm font-medium">Different from {page.home.name}</h3>
      {skills.length === 0 && !instructionsDiffer ? (
        <p className="text-xs text-muted-foreground">
          Nothing. {computer.name} has the same copies as {page.home.name}.
        </p>
      ) : (
        <ul className="divide-y rounded-lg border">
          {instructionsDiffer ? (
            <li className="flex min-h-11 items-center gap-3 px-3 py-1.5">
              <span className="min-w-0 flex-1 truncate text-sm font-medium">Instructions</span>
              <CopyState state={instructionsState} />
            </li>
          ) : null}
          {skills.map((skill) => (
            <li
              key={skill.id}
              className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 px-3 py-1.5"
            >
              <span className="min-w-0 flex-1 truncate text-sm font-medium" dir="auto">
                {skill.name}
              </span>
              <CopyState state={page.skillState(skill, computer)} />
              <CopyActions page={page} skill={skill} computer={computer} />
              <Button size="xs" variant="ghost" onClick={() => page.openSkill(skill.id)}>
                Open
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function ComputerView({
  page,
  computer,
  onBack,
}: {
  readonly page: ComputersPage;
  readonly computer: SampleComputer;
  readonly onBack: () => void;
}) {
  const syncOn = page.syncOn(computer);
  return (
    <div className="@container flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b px-4 py-2.5">
        <Button size="sm" variant="ghost" onClick={onBack}>
          <ArrowLeftIcon className="rtl:rotate-180" />
          All computers
        </Button>
        <div className="flex min-w-0 items-center gap-2">
          <EnvironmentMachineIcon
            aria-hidden
            kind={computer.kind}
            className="size-4 shrink-0 text-muted-foreground"
          />
          <h2 className="truncate text-sm font-semibold" dir="auto">
            {computer.name}
          </h2>
          {computer.home ? <Badge variant="secondary">Home</Badge> : null}
          <span className="text-xs whitespace-nowrap text-muted-foreground">
            {presence(computer)}
          </span>
        </div>
        {computer.home ? null : (
          <div className="ms-auto flex items-center gap-2">
            <span className="text-xs text-muted-foreground">
              {syncOn ? "Sync is on" : "Sync is off"}
            </span>
            {syncOn ? (
              <Button size="sm" variant="outline" onClick={() => page.turnOff(computer)}>
                Turn off
              </Button>
            ) : (
              <Button size="sm" onClick={() => page.openTurnOn(computer.id)}>
                See what changes
              </Button>
            )}
          </div>
        )}
      </div>
      <ScrollArea>
        <div className="space-y-8 p-4">
          {computer.home ? (
            <p className="text-xs text-muted-foreground">
              Your library lives on this computer. The others copy from it.
            </p>
          ) : syncOn ? (
            <Differences page={page} computer={computer} />
          ) : (
            <p className="text-xs text-muted-foreground">
              This computer does not follow your library. You see every change before sync starts.
            </p>
          )}
          <ComputerInstructions key={computer.id} page={page} computer={computer} />
        </div>
      </ScrollArea>
    </div>
  );
}
