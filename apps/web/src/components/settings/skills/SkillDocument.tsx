import {
  askAgentPrompt,
  editText,
  isUnsaved,
  itemConflicts,
  itemStatus,
  openText,
  type SavedText,
  SKILL_FILE,
  skillCommandOutcome,
  skillFileProblem,
  skillHints,
  skillKey,
  skillNameProblem,
  skillSlug,
  type TextDraft,
  textSaved,
  usesOf,
} from "@t3tools/client-runtime/skill-library";
import type { LibrarySkill, SkillId } from "@t3tools/contracts";
import { T, part, plural, useGT, useMessages } from "gt-react";
import {
  CopyIcon,
  EllipsisIcon,
  FileTerminalIcon,
  PencilIcon,
  PlusIcon,
  RefreshCwIcon,
  Trash2Icon,
  TriangleAlertIcon,
} from "lucide-react";
import { useState } from "react";

import { Alert, AlertAction, AlertDescription, AlertTitle } from "~/components/ui/alert";
import { Button } from "~/components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "~/components/ui/menu";
import { Spinner } from "~/components/ui/spinner";
import { toastManager } from "~/components/ui/toast";
import { Toggle, ToggleGroup } from "~/components/ui/toggle-group";
import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { ConfirmDialog } from "./ConfirmDialog";
import {
  AgentIcons,
  AskAgent,
  DocumentFrame,
  type EditorMode,
  EditorToolbar,
  StatusLine,
  TextEditor,
} from "./DocumentParts";
import { SideBySide } from "./SideBySide";
import { SkillConflict } from "./SkillConflict";
import { NameDialog } from "./SkillDialogs";
import { HistoryButton } from "./SkillHistory";
import {
  failureToast,
  type OpenLibrary,
  useAgo,
  usePending,
  useSkillChange,
} from "./useSkillLibrary";
import { FilePicker } from "./VersionText";

const MAX_FILE_TABS = 5;

export interface DraftStore {
  readonly drafts: Readonly<Record<string, TextDraft>>;
  readonly write: (key: string, next: (draft: TextDraft | undefined) => TextDraft) => void;
  readonly drop: (keys: ReadonlyArray<string>) => void;
  readonly move: (from: string, to: string) => void;
}

export interface DocumentProps {
  readonly library: OpenLibrary;
  readonly store: DraftStore;
  readonly mode: EditorMode;
  readonly onModeChange: (mode: EditorMode) => void;
  readonly onBack: () => void;
}

export const skillDraftPrefix = (
  library: OpenLibrary,
  skill: Pick<LibrarySkill, "id" | "itemId">,
) => `${library.environmentId}:skill:${skillKey(skill)}:`;

type OpenDialog =
  | "copyLink"
  | "rename"
  | "addFile"
  | "renameFile"
  | "deleteFile"
  | "discard"
  | "keepCopy"
  | null;

export function ChangedElsewhere({
  theirs,
  mine,
  busy,
  onKeepMine,
  onUseTheirs,
}: {
  readonly theirs: string;
  readonly mine: string;
  readonly busy: boolean;
  readonly onKeepMine: () => void;
  readonly onUseTheirs: () => void;
}) {
  const [whole, setWhole] = useState(false);
  return (
    <section className="@container/versions space-y-3 rounded-xl border border-warning/32 bg-warning-surface p-3">
      <div className="flex items-start gap-2 text-sm">
        <TriangleAlertIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-warning" />
        <div>
          <h3 className="font-medium text-warning-foreground">
            <T>This file changed while you were editing</T>
          </h3>
          <p className="text-xs text-muted-foreground">
            <T>Nothing was saved yet. Pick the version to keep.</T>
          </p>
        </div>
      </div>
      <SideBySide
        whole={whole}
        left={{
          title: <T>Your edits</T>,
          version: { kind: "text", text: mine },
          action: (
            <Button size="xs" variant="outline" disabled={busy} onClick={onKeepMine}>
              <T>Keep mine</T>
            </Button>
          ),
        }}
        right={{
          title: <T>Saved version</T>,
          version: { kind: "text", text: theirs },
          action: (
            <Button size="xs" variant="outline" disabled={busy} onClick={onUseTheirs}>
              <T>Use the saved one</T>
            </Button>
          ),
        }}
      />
      <Button size="xs" variant="ghost-muted" onClick={() => setWhole(!whole)}>
        {whole ? <T>Show changes only</T> : <T>Show whole files</T>}
      </Button>
    </section>
  );
}

function SkillFacts({
  library,
  skill,
  locked,
  updating,
  onUpdate,
  onCopyLink,
}: {
  readonly library: OpenLibrary;
  readonly skill: LibrarySkill;
  readonly locked: boolean;
  readonly updating: boolean;
  readonly onUpdate: () => void;
  readonly onCopyLink: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const ago = useAgo();
  const uses = usesOf(library.uses, skill.name);
  const count = uses?.usesLast30Days ?? 0;
  return (
    <div className="space-y-1.5 text-xs text-muted-foreground">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span>
          {gt`${plural({ words: skill.words }, { one: part`${{ words: skill.words }} word`, other: part`${{ words: skill.words }} words` })}`}
        </span>
        {library.uses === null ? null : uses === undefined ? (
          <span>
            <T>No uses in T3 Code yet</T>
          </span>
        ) : (
          <>
            <span>
              {gt`${plural({ count }, { one: part`${{ count }} use in 30 days`, other: part`${{ count }} uses in 30 days` })}`}
            </span>
            <span>{gt`Last used: ${{ when: ago(uses.lastUsedAt) }}`}</span>
          </>
        )}
        <span>{gt`Edited: ${{ when: ago(skill.updatedAt) }}`}</span>
        {skill.agents.length > 0 ? (
          <span className="flex items-center gap-1.5">
            <T>Read by</T>
            <AgentIcons agents={skill.agents} />
          </span>
        ) : null}
      </div>
      {skill.source === undefined ? null : (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="wrap-anywhere">
            {skill.editedSinceInstall
              ? gt`From ${{ source: skill.source }}, with your edits`
              : gt`From ${{ source: skill.source }}`}
          </span>
          {skill.itemId === null || !library.canChange ? null : (
            <Button size="xs" variant="outline" disabled={locked} onClick={onUpdate}>
              {updating ? <Spinner size="xs" /> : <RefreshCwIcon />}
              <T context="verb, gets the newest version from the repo">Update</T>
            </Button>
          )}
        </div>
      )}
      {skill.linkTarget === undefined ? null : (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="wrap-anywhere">
            {gt`This folder is a link to ${{ path: skill.linkTarget }}. Saving changes that folder.`}
          </span>
          {skill.itemId === null || !library.canChange ? null : (
            <Button size="xs" variant="outline" disabled={locked} onClick={onCopyLink}>
              <T>Copy into the library</T>
            </Button>
          )}
        </div>
      )}
      {skillHints(skill).map((hint) => {
        const text = m(hint);
        return <p key={text}>{text}</p>;
      })}
    </div>
  );
}

export function SkillDocument({
  library,
  skill,
  store,
  mode,
  onModeChange,
  onBack,
  onOpenSkill,
  onDeleted,
}: DocumentProps & {
  readonly skill: LibrarySkill;
  readonly onOpenSkill: (id: SkillId) => void;
  readonly onDeleted: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const change = useSkillChange();
  const read = useAtomCommand(serverEnvironment.readSkillFile, { reportFailure: false });
  const updateSkill = useAtomCommand(serverEnvironment.updateSkill, { reportFailure: false });
  const { copyToClipboard } = useCopyToClipboard();
  const { pending, busy, run } = usePending();
  const { environmentId, state, locale } = library;
  const [path, setPath] = useState(SKILL_FILE);
  const [addedPath, setAddedPath] = useState<string | null>(null);
  const [dialog, setDialog] = useState<OpenDialog>(null);
  const [clash, setClash] = useState<{ readonly path: string; readonly theirs: SavedText } | null>(
    null,
  );
  const paths = skill.files.map((entry) => entry.path);
  const activePath = paths.includes(path) || path === addedPath ? path : SKILL_FILE;
  const file = useEnvironmentQuery(
    serverEnvironment.skillFile({
      environmentId,
      input: { subject: { kind: "skill", id: skill.id }, path: activePath },
    }),
  );
  const prefix = skillDraftPrefix(library, skill);
  const activeKey = `${prefix}${activePath}`;
  const draft = store.drafts[activeKey];
  const unsaved = Object.entries(store.drafts).filter(
    ([key, entry]) => key.startsWith(prefix) && isUnsaved(entry),
  );
  const unsavedPaths = unsaved.map(([key]) => key.slice(prefix.length));
  const dirty = unsaved.length > 0;
  const editable = library.canChange && skill.itemId !== null;
  const locked = busy || dirty;
  const saved: SavedText | null =
    file.data === null || file.data.contents === null
      ? null
      : { contents: file.data.contents, hash: file.data.hash };
  const shown = saved ?? draft?.base ?? null;
  const open = shown === null ? null : openText(draft, shown);
  const markdown = activePath.toLowerCase().endsWith(".md");
  const conflicts = itemConflicts(state, skill.itemId);
  const pickFile = (next: string) => {
    setPath(next);
    setClash(null);
  };

  const saveFile = async (key: string, entry: TextDraft, hash: string | null) => {
    const filePath = key.slice(prefix.length);
    const outcome = await change(environmentId, {
      kind: "writeFile",
      id: skill.id,
      path: filePath,
      contents: entry.contents,
      expectedHash: hash,
    });
    if (outcome.ok) {
      store.write(key, (current) =>
        textSaved(current, {
          contents: entry.contents,
          hash: outcome.value.hash ?? "",
          replacedHash: hash,
        }),
      );
      return true;
    }
    setPath(filePath);
    if (outcome.reason !== "changed") {
      failureToast(gt`Could not save ${{ file: filePath }}`, outcome.message);
      return false;
    }
    const now = skillCommandOutcome(
      await read({
        environmentId,
        input: { subject: { kind: "skill", id: skill.id }, path: filePath },
      }),
      m,
    );
    if (now.ok && now.value.contents !== null) {
      setClash({
        path: filePath,
        theirs: { contents: now.value.contents, hash: now.value.hash },
      });
    } else if (!now.ok && now.reason === "notFound") {
      setClash({ path: filePath, theirs: { contents: "", hash: null } });
    } else {
      failureToast(
        gt`Could not save ${{ file: filePath }}`,
        now.ok ? outcome.message : now.message,
      );
    }
    return false;
  };
  const save = () =>
    run("save", async () => {
      setClash(null);
      for (const [key, entry] of unsaved) {
        if (!(await saveFile(key, entry, entry.base.hash))) return;
      }
    });
  const keepMine = async () => {
    if (clash === null) return;
    const key = `${prefix}${clash.path}`;
    const mine = store.drafts[key];
    if (mine === undefined) return;
    if (await run("save", () => saveFile(key, mine, clash.theirs.hash))) setClash(null);
  };
  const update = async (discardEdits: boolean) => {
    const outcome = skillCommandOutcome(
      await run("update", () =>
        updateSkill({ environmentId, input: { id: skill.id, discardEdits } }),
      ),
      m,
    );
    if (outcome.ok) {
      setDialog(null);
      toastManager.add({
        type: "success",
        title: gt`${{ skill: skill.name }} is up to date with its repo`,
      });
    } else if (outcome.reason === "edited" && !discardEdits) setDialog("discard");
    else failureToast(gt`Could not update ${{ skill: skill.name }}`, outcome.message);
  };
  const takeIn = async (kind: "addToLibrary" | "keepOnlyCopy" | "copyLinkIntoLibrary") => {
    const outcome = await run(kind, () => change(environmentId, { kind, id: skill.id }));
    setDialog(null);
    if (!outcome.ok) {
      failureToast(gt`Could not change ${{ skill: skill.name }}`, outcome.message);
    } else if (outcome.value.id !== undefined) onOpenSkill(outcome.value.id);
  };
  const remove = async () => {
    const outcome = await run("delete", () =>
      change(environmentId, { kind: "delete", id: skill.id }),
    );
    if (!outcome.ok) {
      failureToast(gt`Could not delete ${{ skill: skill.name }}`, outcome.message);
      return;
    }
    store.drop(Object.keys(store.drafts).filter((key) => key.startsWith(prefix)));
    onDeleted();
  };
  const removeFile = async () => {
    const outcome = await run("deleteFile", () =>
      change(environmentId, { kind: "deleteFile", id: skill.id, path: activePath }),
    );
    setDialog(null);
    if (!outcome.ok) {
      failureToast(gt`Could not delete ${{ file: activePath }}`, outcome.message);
      return;
    }
    store.drop([activeKey]);
    pickFile(SKILL_FILE);
  };

  const status = itemStatus(state, skill.itemId, locale, m);
  const toolbar = (
    <FileTools
      skill={skill}
      activePath={activePath}
      unsavedPaths={unsavedPaths}
      editable={editable}
      busy={busy}
      onPick={pickFile}
      onDialog={setDialog}
    />
  );

  return (
    <DocumentFrame
      status={
        skill.itemId === null ? (
          <p className="text-muted-foreground wrap-anywhere">
            {gt`Not in your library. It is only in ${{ folder: skill.folder }}.`}
          </p>
        ) : (
          <StatusLine library={library} status={status} />
        )
      }
      dirty={dirty}
      saving={pending === "save"}
      onSave={() => void save()}
      onDiscard={() => {
        setClash(null);
        store.drop(unsaved.map(([key]) => key));
      }}
      onBack={onBack}
      actions={
        <>
          <AskAgent
            library={library}
            title={gt`What should it do with ${{ skill: skill.name }}?`}
            promptFor={(request) =>
              askAgentPrompt({ state, request, skill, instructionsPath: null })
            }
          />
          <HistoryButton
            library={library}
            subject={{ kind: "skill", id: skill.id }}
            now={{ kind: "skill", id: skill.id, hash: skill.hash, files: paths }}
            canRestore={editable && !dirty}
          />
          <Menu>
            <MenuTrigger
              render={<Button size="icon-sm" variant="ghost" aria-label={gt`More actions`} />}
            >
              <EllipsisIcon />
            </MenuTrigger>
            <MenuPopup align="end">
              <MenuItem disabled={!editable || busy} onClick={() => setDialog("rename")}>
                <PencilIcon />
                <T>Rename</T>
              </MenuItem>
              <MenuItem onClick={() => copyToClipboard(skill.folder)}>
                <CopyIcon />
                <T>Copy path</T>
              </MenuItem>
              <MenuSeparator />
              <MenuItem
                variant="destructive"
                disabled={!editable || busy}
                onClick={() => void remove()}
              >
                <Trash2Icon />
                <T>Delete</T>
              </MenuItem>
            </MenuPopup>
          </Menu>
        </>
      }
    >
      {conflicts.map((conflict) => (
        <SkillConflict key={conflict.id} library={library} conflict={conflict} dirty={dirty} />
      ))}
      {skill.sameNameIds.length > 0 ? (
        <Alert variant="warning">
          <TriangleAlertIcon aria-hidden />
          <AlertTitle>
            <T>There is another skill with this name</T>
          </AlertTitle>
          <AlertDescription>
            <p>
              <T>Some agents, such as Codex, may then load neither copy.</T>
            </p>
            <ul className="wrap-anywhere">
              {skill.sameNameIds.map((id) => (
                <li key={id} dir="ltr" className="font-mono text-xs">
                  {id}
                </li>
              ))}
            </ul>
          </AlertDescription>
          {library.canChange ? (
            <AlertAction>
              <Button
                size="xs"
                variant="outline"
                disabled={locked}
                onClick={() => setDialog("keepCopy")}
              >
                <T>Keep this copy</T>
              </Button>
            </AlertAction>
          ) : null}
        </Alert>
      ) : skill.itemId === null && library.canChange ? (
        <Alert>
          <PlusIcon aria-hidden />
          <AlertDescription>
            <T>Add this skill to your library to edit it and to sync it to other computers.</T>
          </AlertDescription>
          <AlertAction>
            <Button size="xs" disabled={busy} onClick={() => void takeIn("addToLibrary")}>
              {pending === "addToLibrary" ? <Spinner size="xs" /> : null}
              <T>Add to library</T>
            </Button>
          </AlertAction>
        </Alert>
      ) : null}
      {clash === null || clash.path !== activePath || draft === undefined ? null : (
        <ChangedElsewhere
          theirs={clash.theirs.contents}
          mine={draft.contents}
          busy={busy}
          onKeepMine={() => void keepMine()}
          onUseTheirs={() => {
            setClash(null);
            store.drop([activeKey]);
            file.refresh();
          }}
        />
      )}
      <header className="space-y-1.5">
        <h2 dir="ltr" className="text-xl font-semibold wrap-anywhere">
          {skill.name}
        </h2>
        {skill.description === "" ? null : (
          <p dir="auto" className="text-sm text-muted-foreground wrap-anywhere">
            {skill.description}
          </p>
        )}
        <SkillFacts
          library={library}
          skill={skill}
          locked={locked}
          updating={pending === "update"}
          onUpdate={() => void update(false)}
          onCopyLink={() => setDialog("copyLink")}
        />
      </header>
      {open === null ? (
        <div className="space-y-3">
          <EditorToolbar markdown={false} mode={mode} onModeChange={onModeChange}>
            {toolbar}
          </EditorToolbar>
          {file.data?.contents === null ? (
            <p className="text-sm text-muted-foreground">
              <T>This file is too large or not text, so it can't be shown.</T>
            </p>
          ) : file.error !== null ? (
            <p className="text-sm text-destructive-foreground">{file.error}</p>
          ) : (
            <Spinner size="md" tone="muted" />
          )}
        </div>
      ) : (
        <TextEditor
          label={`${skill.name}, ${activePath}`}
          value={open.contents}
          markdown={markdown}
          readOnly={!editable}
          mode={mode}
          onModeChange={onModeChange}
          onChange={(contents) =>
            store.write(activeKey, (current) => editText(current, shown ?? open, contents))
          }
          placeholder={activePath === SKILL_FILE ? gt`Write the steps an agent should follow` : ""}
          toolbar={toolbar}
        />
      )}
      {dialog === "rename" ? (
        <NameDialog
          title={gt`Rename ${{ skill: skill.name }}`}
          description={<T>Its folder and the name in its file change too.</T>}
          label={gt`Name`}
          initial={skill.name}
          submit={<T>Rename</T>}
          normalize={skillSlug}
          problemOf={(name) => {
            const problem = skillNameProblem(name, state.skills, skill.itemId);
            return problem === null ? null : m(problem);
          }}
          onSubmit={async (name) => {
            const outcome = await change(environmentId, { kind: "rename", id: skill.id, name });
            return outcome.ok ? null : outcome.message;
          }}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog === "addFile" || dialog === "renameFile" ? (
        <NameDialog
          title={dialog === "addFile" ? <T>Add a file</T> : gt`Rename ${{ file: activePath }}`}
          description={<T>Use slashes for folders, such as scripts/check.sh.</T>}
          label={gt`Path`}
          initial={dialog === "addFile" ? "" : activePath}
          submit={dialog === "addFile" ? <T>Add file</T> : <T>Rename</T>}
          problemOf={(value) => {
            const problem = skillFileProblem(
              value,
              paths.filter((entry) => dialog === "addFile" || entry !== activePath),
            );
            return problem === null ? null : m(problem);
          }}
          onSubmit={async (value) => {
            const outcome = await change(
              environmentId,
              dialog === "addFile"
                ? {
                    kind: "writeFile",
                    id: skill.id,
                    path: value,
                    contents: "",
                    expectedHash: null,
                  }
                : { kind: "moveFile", id: skill.id, path: activePath, to: value },
            );
            if (!outcome.ok) return outcome.message;
            if (dialog === "renameFile") store.move(activeKey, `${prefix}${value}`);
            setAddedPath(value);
            pickFile(value);
            return null;
          }}
          onClose={() => setDialog(null)}
        />
      ) : null}
      <ConfirmDialog
        open={dialog === "deleteFile"}
        title={gt`Delete ${{ file: activePath }}?`}
        description={<T>You can bring it back from History.</T>}
        confirm={<T>Delete</T>}
        destructive
        pending={pending === "deleteFile"}
        onConfirm={() => void removeFile()}
        onClose={() => setDialog(null)}
      />
      <ConfirmDialog
        open={dialog === "discard"}
        title={gt`Replace your edits to ${{ skill: skill.name }}?`}
        description={
          <T>
            You changed this skill since you added it. The update replaces those edits. Your version
            stays in History.
          </T>
        }
        confirm={<T>Update anyway</T>}
        pending={pending === "update"}
        onConfirm={() => void update(true)}
        onClose={() => setDialog(null)}
      />
      <ConfirmDialog
        open={dialog === "copyLink"}
        title={gt`Copy ${{ skill: skill.name }} into the library?`}
        description={
          <T>
            Other computers can't send edits to a linked skill. This puts a real copy in place of
            the link. The original folder stays as it is, and later changes there no longer reach
            the library.
          </T>
        }
        confirm={<T>Copy into the library</T>}
        pending={pending === "copyLinkIntoLibrary"}
        onConfirm={() => void takeIn("copyLinkIntoLibrary")}
        onClose={() => setDialog(null)}
      />
      <ConfirmDialog
        open={dialog === "keepCopy"}
        title={<T>Keep only this copy?</T>}
        description={
          <T>The other copies move to Recently deleted, where you can bring them back.</T>
        }
        confirm={<T>Keep this copy</T>}
        pending={pending === "keepOnlyCopy"}
        onConfirm={() => void takeIn("keepOnlyCopy")}
        onClose={() => setDialog(null)}
      >
        <ul className="space-y-1 font-mono text-xs text-muted-foreground wrap-anywhere">
          {skill.sameNameIds.map((id) => (
            <li key={id} dir="ltr">
              {id}
            </li>
          ))}
        </ul>
      </ConfirmDialog>
    </DocumentFrame>
  );
}

function FileTools({
  skill,
  activePath,
  unsavedPaths,
  editable,
  busy,
  onPick,
  onDialog,
}: {
  readonly skill: LibrarySkill;
  readonly activePath: string;
  readonly unsavedPaths: ReadonlyArray<string>;
  readonly editable: boolean;
  readonly busy: boolean;
  readonly onPick: (path: string) => void;
  readonly onDialog: (dialog: "addFile" | "renameFile" | "deleteFile") => void;
}) {
  const gt = useGT();
  const active = skill.files.find((entry) => entry.path === activePath);
  const paths = skill.files.map((entry) => entry.path);
  return (
    <>
      {paths.length > MAX_FILE_TABS ? (
        <div className="min-w-0">
          <FilePicker label={gt`File`} files={paths} value={activePath} onChange={onPick} />
        </div>
      ) : (
        <ToggleGroup
          aria-label={gt`Files`}
          variant="default"
          size="xs"
          value={[activePath]}
          onValueChange={(next) => {
            if (next[0]) onPick(next[0]);
          }}
        >
          {skill.files.map((entry) => (
            <Toggle key={entry.path} value={entry.path}>
              {entry.script ? <FileTerminalIcon aria-label={gt`Script`} /> : null}
              <span dir="ltr">{entry.path}</span>
              {unsavedPaths.includes(entry.path) ? <UnsavedDot /> : null}
            </Toggle>
          ))}
        </ToggleGroup>
      )}
      {paths.length > MAX_FILE_TABS && active?.script ? (
        <FileTerminalIcon
          aria-label={gt`Script`}
          className="size-3.5 shrink-0 text-muted-foreground"
        />
      ) : null}
      {skill.filesTruncated ? (
        <span className="shrink-0 text-xs text-muted-foreground">
          <T>Not all files are listed</T>
        </span>
      ) : null}
      {editable ? (
        <Menu>
          <MenuTrigger
            render={<Button size="icon-xs" variant="ghost-muted" aria-label={gt`File actions`} />}
          >
            <EllipsisIcon />
          </MenuTrigger>
          <MenuPopup align="start">
            <MenuItem disabled={busy} onClick={() => onDialog("addFile")}>
              <PlusIcon />
              <T>Add file</T>
            </MenuItem>
            {activePath === SKILL_FILE ? null : (
              <>
                <MenuItem disabled={busy} onClick={() => onDialog("renameFile")}>
                  <PencilIcon />
                  <T>Rename file</T>
                </MenuItem>
                <MenuItem
                  variant="destructive"
                  disabled={busy}
                  onClick={() => onDialog("deleteFile")}
                >
                  <Trash2Icon />
                  <T>Delete file</T>
                </MenuItem>
              </>
            )}
          </MenuPopup>
        </Menu>
      ) : null}
    </>
  );
}

export function UnsavedDot() {
  return (
    <span className="size-1.5 shrink-0 rounded-full bg-foreground/60">
      <span className="sr-only">
        <T>Unsaved edits</T>
      </span>
    </span>
  );
}
