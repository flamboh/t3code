import {
  installOutcomeText,
  installSelection,
  skillCommandOutcome,
  skillNameProblem,
  skillSlug,
} from "@t3tools/client-runtime/skill-library";
import { formatConjunctionList } from "@t3tools/client-runtime/list-format";
import type { SkillId, SkillInstallOutcome, SkillPreviewItem } from "@t3tools/contracts";
import { T, part, plural, useGT, useMessages } from "gt-react";
import { FileTerminalIcon, TriangleAlertIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { Spinner } from "~/components/ui/spinner";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { type OpenLibrary, usePending, useSkillChange } from "./useSkillLibrary";

export function ScriptsBadge() {
  return (
    <Badge variant="outline">
      <FileTerminalIcon aria-hidden />
      <T>Has scripts</T>
    </Badge>
  );
}

export function NameDialog({
  title,
  description,
  label,
  initial,
  submit,
  normalize,
  problemOf,
  onSubmit,
  onClose,
}: {
  readonly title: ReactNode;
  readonly description: ReactNode;
  readonly label: string;
  readonly initial: string;
  readonly submit: ReactNode;
  readonly normalize?: (value: string) => string;
  readonly problemOf: (value: string) => string | null;
  readonly onSubmit: (value: string) => Promise<string | null>;
  readonly onClose: () => void;
}) {
  const [value, setValue] = useState(initial);
  const [failure, setFailure] = useState<string | null>(null);
  const { busy, run } = usePending();
  const problem = problemOf(value) ?? failure;
  const ready = value !== "" && value !== initial && problemOf(value) === null && !busy;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogPopup className="max-w-md">
        <form
          className="flex min-h-0 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            if (!ready) return;
            void run("submit", () => onSubmit(value)).then((message) =>
              message === null ? onClose() : setFailure(message),
            );
          }}
        >
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{description}</DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="space-y-2">
              <Label htmlFor="skill-name-field">{label}</Label>
              <Input
                id="skill-name-field"
                autoFocus
                dir="ltr"
                autoComplete="off"
                spellCheck={false}
                value={value}
                aria-invalid={problem !== null}
                aria-describedby="skill-name-problem"
                onChange={(event) => {
                  setValue(normalize?.(event.target.value) ?? event.target.value);
                  setFailure(null);
                }}
              />
              <p
                id="skill-name-problem"
                role={problem === null ? undefined : "alert"}
                className="min-h-4 text-xs text-destructive-foreground"
              >
                {problem}
              </p>
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={onClose}>
              <T>Cancel</T>
            </Button>
            <Button type="submit" disabled={!ready}>
              {busy ? <Spinner size="sm" /> : null}
              {submit}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}

function NewSkillForm({
  library,
  onCreated,
  onCancel,
}: {
  readonly library: OpenLibrary;
  readonly onCreated: (id: SkillId | undefined) => void;
  readonly onCancel: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const change = useSkillChange();
  const { busy, run } = usePending();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [failure, setFailure] = useState<string | null>(null);
  const found = skillNameProblem(name, library.state.skills);
  const problem = found === null ? failure : m(found);
  const ready = name !== "" && found === null && description.trim() !== "" && !busy;
  const create = async () => {
    const outcome = await run("create", () =>
      change(library.environmentId, { kind: "create", name, description: description.trim() }),
    );
    if (outcome.ok) onCreated(outcome.value.id);
    else setFailure(outcome.message);
  };
  return (
    <form
      className="flex min-h-0 flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        if (ready) void create();
      }}
    >
      <DialogHeader>
        <DialogTitle>
          <T>New skill</T>
        </DialogTitle>
        <DialogDescription>
          <T>A skill is a set of steps an agent can follow. You write the steps next.</T>
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <div className="space-y-2">
          <Label htmlFor="new-skill-name">
            <T>Name</T>
          </Label>
          <Input
            id="new-skill-name"
            autoFocus
            dir="ltr"
            autoComplete="off"
            spellCheck={false}
            placeholder="release-notes"
            value={name}
            aria-invalid={problem !== null}
            aria-describedby="new-skill-name-help"
            onChange={(event) => {
              setName(skillSlug(event.target.value));
              setFailure(null);
            }}
          />
          <p
            id="new-skill-name-help"
            className={
              problem === null
                ? "text-xs text-muted-foreground"
                : "text-xs text-destructive-foreground"
            }
          >
            {problem ?? <T>Small letters, numbers and dashes.</T>}
          </p>
        </div>
        <div className="space-y-2">
          <Label htmlFor="new-skill-description">
            <T>When should an agent use it?</T>
          </Label>
          <Input
            id="new-skill-description"
            autoComplete="off"
            maxLength={1024}
            placeholder={gt`Turn merged pull requests into notes users can read.`}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
        </div>
      </DialogPanel>
      <DialogFooter>
        <Button variant="outline" disabled={busy} onClick={onCancel}>
          <T>Cancel</T>
        </Button>
        <Button type="submit" disabled={!ready}>
          {busy ? <Spinner size="sm" /> : null}
          <T>Create skill</T>
        </Button>
      </DialogFooter>
    </form>
  );
}

function FoundSkill({
  item,
  ticked,
  outcome,
  onTick,
}: {
  readonly item: SkillPreviewItem;
  readonly ticked: boolean;
  readonly outcome: SkillInstallOutcome | undefined;
  readonly onTick: (ticked: boolean) => void;
}) {
  const m = useMessages();
  return (
    <li>
      <label className="flex cursor-pointer items-start gap-3 px-3 py-2.5">
        <Checkbox
          aria-label={item.name}
          checked={ticked}
          disabled={outcome?.status === "installed"}
          onCheckedChange={onTick}
        />
        <span className="min-w-0 flex-1 space-y-0.5">
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
            <span dir="ltr" className="font-medium wrap-anywhere">
              {item.name}
            </span>
            {item.scripts ? <ScriptsBadge /> : null}
          </span>
          <span dir="auto" className="line-clamp-3 text-xs text-muted-foreground">
            {item.description}
          </span>
          {outcome !== undefined ? (
            <span
              className={
                outcome.status === "installed"
                  ? "block text-xs text-success-foreground"
                  : "block text-xs text-destructive-foreground"
              }
            >
              {m(installOutcomeText(outcome.status))}
              {outcome.error === undefined ? null : ` ${outcome.error}`}
            </span>
          ) : item.existing === undefined ? null : (
            <span className="flex items-center gap-1 text-xs text-muted-foreground">
              {item.existing === "different" ? (
                <TriangleAlertIcon aria-hidden className="size-3 shrink-0" />
              ) : null}
              {item.existing === "same" ? (
                <T>Already added from there</T>
              ) : (
                <T>You have a different skill with this name</T>
              )}
            </span>
          )}
        </span>
      </label>
    </li>
  );
}

function RepoForm({
  library,
  onInstalled,
  onClose,
}: {
  readonly library: OpenLibrary;
  readonly onInstalled: (names: ReadonlyArray<string>) => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { environmentId, state, locale } = library;
  const preview = useAtomCommand(serverEnvironment.previewSkills, { reportFailure: false });
  const install = useAtomCommand(serverEnvironment.installSkills, { reportFailure: false });
  const { pending, busy, run } = usePending();
  const [repo, setRepo] = useState("");
  const [found, setFound] = useState<{
    readonly source: string;
    readonly skills: ReadonlyArray<SkillPreviewItem>;
  } | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [outcomes, setOutcomes] = useState<ReadonlyArray<SkillInstallOutcome>>([]);
  const usedBefore = Array.from(
    new Set(state.skills.flatMap((skill) => (skill.source ? [skill.source] : []))),
  ).slice(0, 5);
  const selection = installSelection(found?.skills ?? [], ticked);
  const list = (names: ReadonlyArray<string>) => formatConjunctionList(names, locale, m);
  const find = async (value: string) => {
    const source = value.trim();
    setFailure(null);
    setFound(null);
    setTicked(new Set());
    setOutcomes([]);
    const outcome = skillCommandOutcome(
      await run("find", () => preview({ environmentId, input: { source } })),
      m,
    );
    if (!outcome.ok) {
      setFailure(outcome.message);
      return;
    }
    const { skills } = outcome.value;
    setFound({ source, skills });
    const [only] = skills;
    if (skills.length === 1 && only !== undefined && only.existing === undefined) {
      setTicked(new Set([only.name]));
    }
  };
  const add = async () => {
    if (found === null) return;
    setFailure(null);
    const { skills, replace } = selection;
    const outcome = skillCommandOutcome(
      await run("install", () =>
        install({ environmentId, input: { source: found.source, skills, replace } }),
      ),
      m,
    );
    if (!outcome.ok) {
      setFailure(outcome.message);
      return;
    }
    const results = outcome.value.outcomes;
    const added = results.flatMap((entry) => (entry.status === "installed" ? [entry.name] : []));
    if (added.length > 0) onInstalled(added);
    if (results.every((entry) => entry.status === "installed")) {
      onClose();
      return;
    }
    setOutcomes(results);
    setTicked(new Set(skills.filter((name) => !added.includes(name))));
  };
  return (
    <form
      className="flex min-h-0 flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        if (repo.trim() !== "" && !busy) void find(repo);
      }}
    >
      <DialogHeader>
        <DialogTitle>
          <T>Add skills from a repo</T>
        </DialogTitle>
        <DialogDescription>
          <T>Pick the ones you want. They become yours to edit.</T>
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <div className="space-y-2">
          <Label htmlFor="skills-repo">
            <T>Repo</T>
          </Label>
          <div className="flex items-center gap-2">
            <Input
              id="skills-repo"
              autoFocus
              dir="ltr"
              autoComplete="off"
              spellCheck={false}
              placeholder={gt`owner/name or a link`}
              value={repo}
              onChange={(event) => setRepo(event.target.value)}
            />
            <Button type="submit" variant="outline" disabled={repo.trim() === "" || busy}>
              {pending === "find" ? <Spinner size="sm" /> : null}
              <T>Find skills</T>
            </Button>
          </div>
          {found === null && !busy && usedBefore.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
              <T>Used before</T>
              {usedBefore.map((source) => (
                <Button
                  key={source}
                  size="xs"
                  variant="outline"
                  onClick={() => {
                    setRepo(source);
                    void find(source);
                  }}
                >
                  <bdi dir="ltr">{source}</bdi>
                </Button>
              ))}
            </div>
          ) : null}
        </div>
        {pending === "find" ? (
          <p role="status" className="text-sm text-muted-foreground">
            <T>Reading the repo. This can take a minute.</T>
          </p>
        ) : null}
        {failure === null ? null : (
          <p role="alert" className="text-sm text-destructive-foreground wrap-anywhere">
            {failure}
          </p>
        )}
        {found?.skills.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            <T>This repo has no skills.</T>
          </p>
        ) : null}
        {found !== null && found.skills.length > 0 ? (
          <ul className="divide-y divide-border/60 rounded-lg border border-border">
            {found.skills.map((item) => (
              <FoundSkill
                key={item.name}
                item={item}
                ticked={ticked.has(item.name)}
                outcome={outcomes.find((entry) => entry.name === item.name)}
                onTick={(on) =>
                  setTicked(
                    new Set(
                      on
                        ? [...ticked, item.name]
                        : [...ticked].filter((name) => name !== item.name),
                    ),
                  )
                }
              />
            ))}
          </ul>
        ) : null}
      </DialogPanel>
      <DialogFooter>
        {selection.replace.length > 0 || selection.scripts.length > 0 ? (
          <div role="status" className="w-full space-y-1 text-xs text-warning-foreground">
            {selection.replace.length > 0 ? (
              <p>
                {gt`This replaces your ${{ skills: list(selection.replace) }}. Your version stays in History.`}
              </p>
            ) : null}
            {selection.scripts.length > 0 ? (
              <p>{gt`Agents can run the scripts in ${{ skills: list(selection.scripts) }}.`}</p>
            ) : null}
          </div>
        ) : null}
        <Button variant="outline" disabled={pending === "install"} onClick={onClose}>
          {outcomes.length > 0 ? <T context="button, closes the dialog">Close</T> : <T>Cancel</T>}
        </Button>
        <Button disabled={ticked.size === 0 || busy} onClick={() => void add()}>
          {pending === "install" ? <Spinner size="sm" /> : null}
          {ticked.size === 0 ? (
            <T>Add skills</T>
          ) : (
            gt`${plural({ count: ticked.size }, { one: part`Add ${{ count: ticked.size }} skill`, other: part`Add ${{ count: ticked.size }} skills` })}`
          )}
        </Button>
      </DialogFooter>
    </form>
  );
}

export type AddDialog = "new" | "repo" | null;

export function AddSkillDialogs({
  open,
  library,
  onClose,
  onCreated,
  onInstalled,
}: {
  readonly open: AddDialog;
  readonly library: OpenLibrary;
  readonly onClose: () => void;
  readonly onCreated: (id: SkillId | undefined) => void;
  readonly onInstalled: (names: ReadonlyArray<string>) => void;
}) {
  const onOpenChange = (next: boolean) => {
    if (!next) onClose();
  };
  return (
    <>
      <Dialog open={open === "new"} onOpenChange={onOpenChange}>
        <DialogPopup>
          <NewSkillForm library={library} onCreated={onCreated} onCancel={onClose} />
        </DialogPopup>
      </Dialog>
      <Dialog open={open === "repo"} onOpenChange={onOpenChange}>
        <DialogPopup>
          <RepoForm library={library} onInstalled={onInstalled} onClose={onClose} />
        </DialogPopup>
      </Dialog>
    </>
  );
}
