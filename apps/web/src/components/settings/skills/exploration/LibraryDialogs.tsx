import { FileTerminalIcon, TriangleAlertIcon } from "lucide-react";
import { useState } from "react";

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
import { SAMPLE_REPO, SAMPLE_REPO_SKILLS, type SampleSkill } from "./sampleLibrary";

export type LibraryDialog = "new" | "repo" | null;

const list = (names: ReadonlyArray<string>) => new Intl.ListFormat("en").format(names);

function NewSkillForm({
  skills,
  onCreate,
  onCancel,
}: {
  readonly skills: ReadonlyArray<SampleSkill>;
  readonly onCreate: (name: string, description: string) => void;
  readonly onCancel: () => void;
}) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const problem =
    name === ""
      ? null
      : !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(name)
        ? "Use small letters, numbers and single dashes."
        : skills.some((skill) => skill.name === name)
          ? `You already have a skill called ${name}.`
          : null;
  const ready = name !== "" && problem === null && description.trim() !== "";
  return (
    <form
      className="flex min-h-0 flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        if (ready) onCreate(name, description.trim());
      }}
    >
      <DialogHeader>
        <DialogTitle>New skill</DialogTitle>
        <DialogDescription>You write the steps next.</DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <div className="space-y-2">
          <Label htmlFor="library-new-name">Name</Label>
          <Input
            id="library-new-name"
            autoFocus
            dir="ltr"
            autoComplete="off"
            spellCheck={false}
            placeholder="release-notes"
            value={name}
            aria-invalid={problem !== null}
            aria-describedby="library-new-name-help"
            onChange={(event) => setName(event.target.value.toLowerCase().replaceAll(" ", "-"))}
          />
          <p
            id="library-new-name-help"
            className={
              problem ? "text-xs text-destructive-foreground" : "text-xs text-muted-foreground"
            }
          >
            {problem ?? "Small letters and dashes."}
          </p>
        </div>
        <div className="space-y-2">
          <Label htmlFor="library-new-description">When should an agent use it?</Label>
          <Input
            id="library-new-description"
            autoComplete="off"
            placeholder="Turn merged pull requests into notes users can read."
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
        </div>
      </DialogPanel>
      <DialogFooter>
        <Button variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={!ready}>
          Create skill
        </Button>
      </DialogFooter>
    </form>
  );
}

const repoName = (value: string) =>
  value
    .trim()
    .replace(/^(https?:\/\/)?(www\.)?github\.com\//, "")
    .replace(/(\.git)?\/?$/, "");

function RepoForm({
  skills,
  onInstall,
  onCancel,
}: {
  readonly skills: ReadonlyArray<SampleSkill>;
  readonly onInstall: (names: ReadonlyArray<string>) => void;
  readonly onCancel: () => void;
}) {
  const [repo, setRepo] = useState("");
  const [searched, setSearched] = useState<string | null>(null);
  const [ticked, setTicked] = useState<ReadonlyArray<string>>([]);
  const found = searched === SAMPLE_REPO ? SAMPLE_REPO_SKILLS : [];
  const usedBefore = Array.from(
    new Set(skills.flatMap((skill) => (skill.source ? [skill.source] : []))),
  );
  const replaced = ticked.filter((name) => skills.some((skill) => skill.name === name));
  const withScripts = found.filter((skill) => skill.scripts && ticked.includes(skill.name));
  const find = (value: string) => {
    setSearched(repoName(value));
    setTicked([]);
  };
  return (
    <form
      className="flex min-h-0 flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        if (repo.trim() !== "") find(repo);
      }}
    >
      <DialogHeader>
        <DialogTitle>Add skills from a repo</DialogTitle>
        <DialogDescription>Pick the ones you want. They sync like your own.</DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <div className="space-y-2">
          <Label htmlFor="library-repo">Repo</Label>
          <div className="flex items-center gap-2">
            <Input
              id="library-repo"
              autoFocus
              dir="ltr"
              autoComplete="off"
              spellCheck={false}
              placeholder="owner/name or a GitHub link"
              value={repo}
              onChange={(event) => setRepo(event.target.value)}
            />
            <Button type="submit" variant="outline" disabled={repo.trim() === ""}>
              Find skills
            </Button>
          </div>
          {searched === null && usedBefore.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
              Used before
              {usedBefore.map((source) => (
                <Button
                  key={source}
                  size="xs"
                  variant="outline"
                  onClick={() => {
                    setRepo(source);
                    find(source);
                  }}
                >
                  {source}
                </Button>
              ))}
            </div>
          ) : null}
        </div>
        {searched !== null && found.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No skills found in <bdi>{searched}</bdi>. This sample only knows {SAMPLE_REPO}.
          </p>
        ) : null}
        {found.length > 0 ? (
          <ul className="divide-y divide-border/60 rounded-lg border border-border">
            {found.map((item) => {
              const existing = skills.find((skill) => skill.name === item.name);
              return (
                <li key={item.name}>
                  <label className="flex cursor-pointer items-start gap-3 px-3 py-2.5">
                    <Checkbox
                      aria-label={item.name}
                      checked={ticked.includes(item.name)}
                      onCheckedChange={(checked) =>
                        setTicked(
                          checked
                            ? [...ticked, item.name]
                            : ticked.filter((name) => name !== item.name),
                        )
                      }
                    />
                    <span className="min-w-0 flex-1 space-y-0.5">
                      <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                        <span dir="ltr" className="font-medium">
                          {item.name}
                        </span>
                        {item.scripts ? (
                          <Badge variant="outline">
                            <FileTerminalIcon aria-hidden />
                            Has scripts
                          </Badge>
                        ) : null}
                        <span className="ms-auto text-xs text-muted-foreground">
                          {item.files} {item.files === 1 ? "file" : "files"}
                        </span>
                      </span>
                      <span className="block text-xs text-muted-foreground">
                        {item.description}
                      </span>
                      {existing ? (
                        <span className="flex items-center gap-1 text-xs text-warning-foreground">
                          <TriangleAlertIcon aria-hidden className="size-3 shrink-0" />
                          {existing.source === SAMPLE_REPO
                            ? "Already in your library"
                            : "Your library has a different skill with this name"}
                        </span>
                      ) : null}
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        ) : null}
      </DialogPanel>
      <DialogFooter>
        {replaced.length > 0 || withScripts.length > 0 ? (
          <div role="status" className="w-full space-y-1 text-xs text-warning-foreground">
            {replaced.length > 0 ? (
              <p>This replaces your {list(replaced)}, with any edits you made.</p>
            ) : null}
            {withScripts.length > 0 ? (
              <p>Agents can run the scripts in {list(withScripts.map((skill) => skill.name))}.</p>
            ) : null}
          </div>
        ) : null}
        <Button variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button disabled={ticked.length === 0} onClick={() => onInstall(ticked)}>
          {ticked.length === 0
            ? "Add skills"
            : `Add ${ticked.length} ${ticked.length === 1 ? "skill" : "skills"}`}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function LibraryDialogs({
  open,
  skills,
  onClose,
  onCreate,
  onInstall,
}: {
  readonly open: LibraryDialog;
  readonly skills: ReadonlyArray<SampleSkill>;
  readonly onClose: () => void;
  readonly onCreate: (name: string, description: string) => void;
  readonly onInstall: (names: ReadonlyArray<string>) => void;
}) {
  const onOpenChange = (next: boolean) => {
    if (!next) onClose();
  };
  return (
    <>
      <Dialog open={open === "new"} onOpenChange={onOpenChange}>
        <DialogPopup>
          <NewSkillForm skills={skills} onCreate={onCreate} onCancel={onClose} />
        </DialogPopup>
      </Dialog>
      <Dialog open={open === "repo"} onOpenChange={onOpenChange}>
        <DialogPopup>
          <RepoForm skills={skills} onInstall={onInstall} onCancel={onClose} />
        </DialogPopup>
      </Dialog>
    </>
  );
}
