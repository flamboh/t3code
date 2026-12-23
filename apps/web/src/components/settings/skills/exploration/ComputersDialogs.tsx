import { diffLines } from "diff";
import { TriangleAlertIcon } from "lucide-react";
import { useState } from "react";

import { cn } from "~/lib/utils";
import { Badge } from "../../../ui/badge";
import { Button } from "../../../ui/button";
import { Checkbox } from "../../../ui/checkbox";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../../ui/dialog";
import { Input } from "../../../ui/input";
import { toastManager } from "../../../ui/toast";
import {
  type ComputersPage,
  EXISTING_ON_COMPUTER,
  hasScripts,
  isDifferent,
  presence,
} from "./ComputersModel";
import {
  SAMPLE_REPO,
  SAMPLE_REPO_SKILLS,
  sampleActions,
  type SampleComputer,
  type SampleConflict,
  type SampleSkill,
} from "./sampleLibrary";

interface ComparedRow {
  readonly key: string;
  readonly mine: string | null;
  readonly theirs: string | null;
  readonly changed: boolean;
}

function compareVersions(mine: string, theirs: string): ReadonlyArray<ComparedRow> {
  const rows: ComparedRow[] = [];
  let removed: ReadonlyArray<string> = [];
  const push = (left: string | null, right: string | null, changed: boolean) =>
    rows.push({ key: `row-${rows.length}`, mine: left, theirs: right, changed });
  const flush = (added: ReadonlyArray<string>) => {
    for (let index = 0; index < Math.max(removed.length, added.length); index += 1) {
      push(removed[index] ?? null, added[index] ?? null, true);
    }
    removed = [];
  };
  for (const change of diffLines(mine, theirs)) {
    const lines = change.value.replace(/\n$/, "").split("\n");
    if (change.removed) {
      flush([]);
      removed = lines;
    } else if (change.added) {
      flush(lines);
    } else {
      flush([]);
      for (const line of lines) push(line, line, false);
    }
  }
  flush([]);
  return rows;
}

function VersionLine({
  text,
  changed,
}: {
  readonly text: string | null;
  readonly changed: boolean;
}) {
  return (
    <span
      dir="auto"
      className={cn(
        "min-h-5 px-3 py-0.5 wrap-anywhere whitespace-pre-wrap",
        changed
          ? text === null
            ? "bg-muted"
            : "bg-info/12 text-foreground"
          : "text-muted-foreground",
      )}
    >
      {text}
    </span>
  );
}

function ConflictBody({
  page,
  skill,
  conflict,
  onClose,
}: {
  readonly page: ComputersPage;
  readonly skill: SampleSkill;
  readonly conflict: SampleConflict;
  readonly onClose: () => void;
}) {
  const other =
    page.library.computers.find((computer) => computer.id === conflict.computerId)?.name ??
    "The other computer";
  const mine = skill.files.find((file) => file.path === "SKILL.md")?.contents ?? "";
  const settle = (choice: "mine" | "theirs" | "both", title: string) => {
    onClose();
    sampleActions.resolveConflict(skill.id, choice);
    toastManager.add({ type: "success", title });
  };
  return (
    <>
      <DialogHeader>
        <DialogTitle>Which {skill.name} do you want to keep?</DialogTitle>
        <DialogDescription>
          Both computers edited it. Lines that differ are marked. Your choice goes to every synced
          computer.
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <div className="overflow-hidden rounded-lg border">
          <div className="grid grid-cols-2 divide-x border-b bg-muted/40 text-xs rtl:divide-x-reverse">
            <div className="px-3 py-2">
              <p className="font-medium">{page.home.name}</p>
              <p className="text-2xs text-muted-foreground">Edited {skill.edited}</p>
            </div>
            <div className="px-3 py-2">
              <p className="font-medium">{other}</p>
              <p className="text-2xs text-muted-foreground">Edited {conflict.when}</p>
            </div>
          </div>
          <div className="py-1 font-mono text-2xs">
            {compareVersions(mine, conflict.theirs).map((row) => (
              <div key={row.key} className="grid grid-cols-2 divide-x rtl:divide-x-reverse">
                <VersionLine text={row.mine} changed={row.changed} />
                <VersionLine text={row.theirs} changed={row.changed} />
              </div>
            ))}
          </div>
        </div>
        <p className="text-xs text-muted-foreground">
          Keep both saves the {other} version as a new skill, {skill.name}-2.
        </p>
      </DialogPanel>
      <DialogFooter>
        <Button
          variant="ghost"
          onClick={() => settle("both", `Kept both versions of ${skill.name}`)}
        >
          Keep both
        </Button>
        <Button
          variant="outline"
          onClick={() => settle("theirs", `Every computer now uses ${other}'s ${skill.name}`)}
        >
          Use {other}'s
        </Button>
        <Button
          variant="outline"
          onClick={() =>
            settle("mine", `Every computer now uses ${page.home.name}'s ${skill.name}`)
          }
        >
          Keep {page.home.name}'s
        </Button>
      </DialogFooter>
    </>
  );
}

export function ConflictDialog({
  page,
  skillId,
  onClose,
}: {
  readonly page: ComputersPage;
  readonly skillId: string | null;
  readonly onClose: () => void;
}) {
  const skill = page.library.skills.find((candidate) => candidate.id === skillId);
  const conflict = skill?.conflict;
  return (
    <Dialog
      open={Boolean(conflict)}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogPopup className="max-w-4xl">
        {skill && conflict ? (
          <ConflictBody page={page} skill={skill} conflict={conflict} onClose={onClose} />
        ) : null}
      </DialogPopup>
    </Dialog>
  );
}

function TurnOnBody({
  page,
  computer,
  onConfirm,
  onClose,
}: {
  readonly page: ComputersPage;
  readonly computer: SampleComputer;
  readonly onConfirm: () => void;
  readonly onClose: () => void;
}) {
  const existing = EXISTING_ON_COMPUTER[computer.id] ?? [];
  const incoming = page.library.skills
    .filter((skill) => !computer.syncEnabled || isDifferent(skill.sync[computer.id] ?? "current"))
    .toSorted((left, right) => Number(hasScripts(right)) - Number(hasScripts(left)));
  const replaced = incoming.filter(
    (skill) => computer.syncEnabled || existing.includes(skill.id),
  ).length;
  const added = incoming.length - replaced;
  const withScripts = incoming.filter(hasScripts).length;
  return (
    <>
      <DialogHeader>
        <DialogTitle>Turn on sync for {computer.name}?</DialogTitle>
        <DialogDescription>
          {incoming.length === 0
            ? "Its skills already match. It will follow your edits from now on."
            : `Adds ${added}, replaces ${replaced}. Skills with scripts that agents can run: ${withScripts}.`}
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <ul className="divide-y rounded-lg border text-xs">
          <li className="flex min-h-10 items-center gap-3 px-3 py-2">
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium">Instructions</span>
              <span className="text-muted-foreground">
                Shared part, plus what you wrote for {computer.name}
              </span>
            </span>
            <span className="text-muted-foreground">Set</span>
          </li>
          {incoming.map((skill) => {
            const replaces = computer.syncEnabled || existing.includes(skill.id);
            const scripts = skill.files.filter((file) => file.script);
            return (
              <li key={skill.id} className="flex min-h-10 items-center gap-3 px-3 py-2">
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2">
                    <span className="truncate text-sm font-medium" dir="auto">
                      {skill.name}
                    </span>
                    {scripts.length > 0 ? <Badge variant="warning">Scripts</Badge> : null}
                  </span>
                  {scripts.length > 0 ? (
                    <span className="block truncate font-mono text-2xs text-muted-foreground">
                      {scripts.map((file) => file.path).join(", ")}
                    </span>
                  ) : null}
                </span>
                <span
                  className={
                    replaces
                      ? "shrink-0 font-medium text-warning-foreground"
                      : "shrink-0 text-muted-foreground"
                  }
                >
                  {replaces ? "Replaces its copy" : "Added"}
                </span>
              </li>
            );
          })}
        </ul>
      </DialogPanel>
      <DialogFooter>
        <Button variant="ghost" onClick={onClose}>
          Not now
        </Button>
        <Button onClick={onConfirm}>Turn on sync</Button>
      </DialogFooter>
    </>
  );
}

export function TurnOnDialog({
  page,
  computerId,
  onConfirm,
  onClose,
}: {
  readonly page: ComputersPage;
  readonly computerId: string | null;
  readonly onConfirm: (computer: SampleComputer) => void;
  readonly onClose: () => void;
}) {
  const computer = page.library.computers.find((candidate) => candidate.id === computerId);
  return (
    <Dialog
      open={computer !== undefined}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogPopup className="max-w-xl">
        {computer ? (
          <TurnOnBody
            page={page}
            computer={computer}
            onConfirm={() => onConfirm(computer)}
            onClose={onClose}
          />
        ) : null}
      </DialogPopup>
    </Dialog>
  );
}

function NewSkillBody({
  page,
  onClose,
}: {
  readonly page: ComputersPage;
  readonly onClose: () => void;
}) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const slug = name.replace(/^-+|-+$/g, "");
  const taken = page.library.skills.some((skill) => skill.id === slug);
  const ready = slug !== "" && description.trim() !== "" && !taken;
  return (
    <form
      className="contents"
      onSubmit={(event) => {
        event.preventDefault();
        if (!ready) return;
        sampleActions.createSkill(slug, description.trim());
        onClose();
        page.openSkill(slug);
      }}
    >
      <DialogHeader>
        <DialogTitle>New skill</DialogTitle>
        <DialogDescription>
          It is saved on {page.home.name}, then goes to your other computers.
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <label className="block space-y-1.5">
          <span className="text-sm font-medium">Name</span>
          <Input
            autoFocus
            aria-invalid={taken || undefined}
            placeholder="weekly-report"
            value={name}
            onChange={(event) =>
              setName(event.target.value.toLowerCase().replace(/[^a-z0-9]+/g, "-"))
            }
          />
          {taken ? (
            <span className="block text-xs text-destructive-foreground">
              You already have a skill called {slug}.
            </span>
          ) : null}
        </label>
        <label className="block space-y-1.5">
          <span className="text-sm font-medium">When should an agent use it?</span>
          <Input
            placeholder="Write the weekly report from merged pull requests."
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
        </label>
      </DialogPanel>
      <DialogFooter>
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={!ready}>
          Create and write
        </Button>
      </DialogFooter>
    </form>
  );
}

export function NewSkillDialog({
  page,
  open,
  onClose,
}: {
  readonly page: ComputersPage;
  readonly open: boolean;
  readonly onClose: () => void;
}) {
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogPopup className="max-w-md">
        {open ? <NewSkillBody page={page} onClose={onClose} /> : null}
      </DialogPopup>
    </Dialog>
  );
}

const repoName = (value: string) =>
  value
    .trim()
    .replace(/^(https?:\/\/)?github\.com\//, "")
    .replace(/(\.git)?\/?$/, "");

const toggled = (values: ReadonlyArray<string>, value: string, on: boolean) =>
  on ? [...values, value] : values.filter((candidate) => candidate !== value);

function RepoBody({
  page,
  onInstall,
  onClose,
}: {
  readonly page: ComputersPage;
  readonly onInstall: (names: ReadonlyArray<string>, computerIds: ReadonlyArray<string>) => void;
  readonly onClose: () => void;
}) {
  const [repo, setRepo] = useState(SAMPLE_REPO);
  const [searched, setSearched] = useState<string | null>(null);
  const [names, setNames] = useState<ReadonlyArray<string>>([]);
  const others = page.library.computers.filter((computer) => !computer.home);
  const [computerIds, setComputerIds] = useState<ReadonlyArray<string>>(() =>
    others.filter(page.syncOn).map((computer) => computer.id),
  );
  const found = searched === SAMPLE_REPO;
  const replaced = names.filter((name) => page.library.skills.some((skill) => skill.id === name));
  return (
    <>
      <DialogHeader>
        <DialogTitle>Add skills from a repo</DialogTitle>
        <DialogDescription>
          Pick the skills you want and the computers that get them.
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <form
          className="space-y-1.5"
          onSubmit={(event) => {
            event.preventDefault();
            setNames([]);
            setSearched(repoName(repo));
          }}
        >
          <div className="flex items-center gap-2">
            <Input
              autoFocus
              aria-label="Repo"
              dir="ltr"
              placeholder="owner/repo or a GitHub link"
              value={repo}
              onChange={(event) => {
                setRepo(event.target.value);
                setSearched(null);
              }}
            />
            <Button
              type="submit"
              variant={found ? "outline" : "default"}
              disabled={repoName(repo) === ""}
            >
              Find skills
            </Button>
          </div>
          {searched !== null && !found ? (
            <p className="text-xs text-destructive-foreground">
              No skills found in <bdi dir="ltr">{searched}</bdi>.
            </p>
          ) : null}
        </form>
        {found ? (
          <>
            <ul className="divide-y rounded-lg border">
              {SAMPLE_REPO_SKILLS.map((item) => {
                const existing = page.library.skills.find((skill) => skill.id === item.name);
                const installed = existing?.source === SAMPLE_REPO;
                const checked = names.includes(item.name);
                return (
                  <li key={item.name}>
                    <label
                      className={cn(
                        "flex items-start gap-3 px-3 py-2",
                        installed ? "opacity-64" : "cursor-pointer hover:bg-muted/40",
                      )}
                    >
                      <span className="flex h-5 items-center">
                        <Checkbox
                          checked={checked}
                          disabled={installed}
                          onCheckedChange={(on) => setNames(toggled(names, item.name, on))}
                        />
                      </span>
                      <span className="min-w-0 flex-1 text-xs">
                        <span className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-medium">{item.name}</span>
                          {item.scripts ? <Badge variant="warning">Scripts</Badge> : null}
                          <span className="ms-auto text-2xs text-muted-foreground">
                            {installed
                              ? "Already in your library"
                              : `${item.files} ${item.files === 1 ? "file" : "files"}`}
                          </span>
                        </span>
                        <span className="block text-muted-foreground">{item.description}</span>
                        {existing && !installed ? (
                          <span className="mt-1 flex items-start gap-1.5 text-warning-foreground">
                            <TriangleAlertIcon aria-hidden className="mt-0.5 size-3 shrink-0" />
                            You have your own {item.name}. This one takes its place, and yours moves
                            to Recently deleted.
                          </span>
                        ) : null}
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
            <fieldset className="space-y-2">
              <legend className="mb-2 text-sm font-medium">Computers</legend>
              <div className="flex flex-wrap gap-x-5 gap-y-2">
                <label className="flex items-center gap-2 text-xs text-muted-foreground">
                  <Checkbox checked disabled />
                  {page.home.name} (home)
                </label>
                {others.map((computer) => {
                  const on = page.syncOn(computer);
                  return (
                    <label key={computer.id} className="flex items-center gap-2 text-xs">
                      <Checkbox
                        checked={on && computerIds.includes(computer.id)}
                        disabled={!on}
                        onCheckedChange={(checked) =>
                          setComputerIds(toggled(computerIds, computer.id, checked))
                        }
                      />
                      <span>
                        {computer.name}
                        {on && computer.online ? null : (
                          <span className="text-muted-foreground">
                            {" "}
                            ({on ? presence(computer).toLowerCase() : "sync off"})
                          </span>
                        )}
                      </span>
                    </label>
                  );
                })}
              </div>
            </fieldset>
          </>
        ) : null}
      </DialogPanel>
      <DialogFooter>
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button disabled={names.length === 0} onClick={() => onInstall(names, computerIds)}>
          {names.length === 0 ? "Install" : `Install ${names.length}`}
          {replaced.length > 0 ? `, replacing ${replaced.length}` : null}
        </Button>
      </DialogFooter>
    </>
  );
}

export function RepoDialog({
  page,
  open,
  onInstall,
  onClose,
}: {
  readonly page: ComputersPage;
  readonly open: boolean;
  readonly onInstall: (names: ReadonlyArray<string>, computerIds: ReadonlyArray<string>) => void;
  readonly onClose: () => void;
}) {
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogPopup className="max-w-xl">
        {open ? <RepoBody page={page} onInstall={onInstall} onClose={onClose} /> : null}
      </DialogPopup>
    </Dialog>
  );
}
