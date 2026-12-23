import {
  agentName,
  itemLabel,
  joinGroups,
  joinInput,
  skillCommandOutcome,
} from "@t3tools/client-runtime/skill-library";
import type {
  EnvironmentId,
  ProviderDriverKind,
  SkillsJoinPreviewItem,
  SkillsJoinPreviewResult,
} from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import { type ReactNode, useState } from "react";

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
import { Spinner } from "~/components/ui/spinner";
import { toastManager } from "~/components/ui/toast";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { AgentIcon } from "./DocumentParts";
import { ScriptsBadge } from "./SkillDialogs";
import { useFullAccessLinks } from "./useFullAccessLinks";
import { type OpenLibrary, usePending, useSkillChange } from "./useSkillLibrary";

const toggled = <Value,>(values: ReadonlySet<Value>, value: Value, on: boolean) =>
  new Set(on ? [...values, value] : [...values].filter((entry) => entry !== value));

function Group({
  title,
  note,
  children,
}: {
  readonly title: string;
  readonly note?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <section className="space-y-1.5">
      <h3 className="text-sm font-medium">{title}</h3>
      {note === undefined ? null : <p className="text-xs text-muted-foreground">{note}</p>}
      <ul className="max-h-60 divide-y divide-border/60 overflow-y-auto rounded-lg border border-border">
        {children}
      </ul>
    </section>
  );
}

function ItemRow({
  library,
  item,
  children,
}: {
  readonly library: OpenLibrary;
  readonly item: SkillsJoinPreviewItem;
  readonly children?: ReactNode;
}) {
  const m = useMessages();
  return (
    <span className="min-w-0 flex-1">
      <span className="flex flex-wrap items-center gap-2 text-sm">
        <span dir="auto" className="min-w-0 wrap-anywhere">
          {itemLabel(item, library.computers, m)}
        </span>
        {item.scripts ? <ScriptsBadge /> : null}
      </span>
      {children}
    </span>
  );
}

function Preview({
  library,
  preview,
  computer,
  kept,
  shared,
  onKept,
  onShared,
}: {
  readonly library: OpenLibrary;
  readonly preview: SkillsJoinPreviewResult;
  readonly computer: string;
  readonly kept: ReadonlySet<string>;
  readonly shared: ReadonlySet<ProviderDriverKind>;
  readonly onKept: (kept: ReadonlySet<string>) => void;
  readonly onShared: (shared: ReadonlySet<ProviderDriverKind>) => void;
}) {
  const gt = useGT();
  const { added, replaced, same, scripts, instructionFiles } = joinGroups(preview);
  return (
    <>
      {scripts.length > 0 ? (
        <p className="rounded-lg border border-warning/32 bg-warning-surface px-3 py-2 text-xs text-warning-foreground">
          {gt`Some skills have scripts. Agents on ${{ computer }} can run that code there.`}
        </p>
      ) : null}
      {added.length > 0 ? (
        <Group title={gt`Added (${{ count: added.length }})`}>
          {added.map((item) => (
            <li key={item.itemId} className="flex px-3 py-2">
              <ItemRow library={library} item={item} />
            </li>
          ))}
        </Group>
      ) : null}
      {replaced.length > 0 ? (
        <Group
          title={gt`Replaced (${{ count: replaced.length }})`}
          note={
            <T>
              The old copies go to Recently deleted on that computer. Untick one to leave it as it
              is. It then does not sync.
            </T>
          }
        >
          {replaced.map((item) => (
            <li key={item.itemId}>
              <label className="flex cursor-pointer items-start gap-3 px-3 py-2">
                <Checkbox
                  checked={!kept.has(item.itemId)}
                  onCheckedChange={(on) => onKept(toggled(kept, item.itemId, !on))}
                />
                <ItemRow library={library} item={item}>
                  {item.copies.map((copy) => (
                    <span
                      key={copy}
                      dir="ltr"
                      className="block font-mono text-2xs text-muted-foreground wrap-anywhere"
                    >
                      {copy}
                    </span>
                  ))}
                </ItemRow>
              </label>
            </li>
          ))}
        </Group>
      ) : null}
      {same.length > 0 ? (
        <Group title={gt`Already the same (${{ count: same.length }})`}>
          {same.map((item) => (
            <li key={item.itemId} className="flex px-3 py-2">
              <ItemRow library={library} item={item} />
            </li>
          ))}
        </Group>
      ) : null}
      {preview.onlyHere.length > 0 ? (
        <Group
          title={gt`Only on ${{ computer }} (${{ count: preview.onlyHere.length }})`}
          note={<T>These stay there and are not shared.</T>}
        >
          {preview.onlyHere.map((name) => (
            <li key={name} dir="ltr" className="px-3 py-2 text-sm wrap-anywhere">
              {name}
            </li>
          ))}
        </Group>
      ) : null}
      {instructionFiles.length > 0 ? (
        <Group
          title={gt`Instruction files on ${{ computer }}`}
          note={
            <T>
              Tick an agent to give it your shared instructions in place of its own file. You can do
              this later too.
            </T>
          }
        >
          {instructionFiles.map((target) => (
            <li key={target.driver}>
              <label className="flex cursor-pointer items-start gap-3 px-3 py-2">
                <Checkbox
                  checked={shared.has(target.driver)}
                  onCheckedChange={(on) => onShared(toggled(shared, target.driver, on))}
                />
                <AgentIcon driver={target.driver} />
                <span className="min-w-0 flex-1 text-sm">
                  {agentName(target.driver)}
                  <span
                    dir="ltr"
                    className="block font-mono text-2xs text-muted-foreground wrap-anywhere"
                  >
                    {target.path}
                  </span>
                </span>
              </label>
            </li>
          ))}
        </Group>
      ) : null}
    </>
  );
}

export function JoinButton({
  library,
  environmentId,
  computer,
}: {
  readonly library: OpenLibrary;
  readonly environmentId: EnvironmentId;
  readonly computer: string;
}) {
  const gt = useGT();
  const m = useMessages();
  const change = useSkillChange();
  const previewJoin = useAtomCommand(serverEnvironment.previewSkillJoin, { reportFailure: false });
  const { pending, busy, run } = usePending();
  const homeEnvironmentId = library.environmentId;
  const home = library.state.computer;
  const links = useFullAccessLinks([environmentId], homeEnvironmentId);
  const [open, setOpen] = useState(false);
  const [preview, setPreview] = useState<SkillsJoinPreviewResult | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [kept, setKept] = useState<ReadonlySet<string>>(new Set());
  const [shared, setShared] = useState<ReadonlySet<ProviderDriverKind>>(new Set());
  const [linkGone, setLinkGone] = useState(false);
  const linked = links.unlinked.length === 0 && !linkGone;
  const look = () =>
    run("look", async () => {
      setFailure(null);
      if (!linked) {
        const problem = await links.linkFrom(environmentId);
        if (problem !== null) {
          setFailure(problem);
          return;
        }
        setLinkGone(false);
      }
      const outcome = skillCommandOutcome(
        await previewJoin({ environmentId, input: { homeEnvironmentId } }),
        m,
      );
      if (outcome.ok) setPreview(outcome.value);
      else if (outcome.reason === "notLinked") setLinkGone(true);
      else setFailure(outcome.message);
    });
  const join = async () => {
    if (preview === null) return;
    setFailure(null);
    const outcome = await run("join", () =>
      change(environmentId, joinInput(preview, homeEnvironmentId, kept, shared)),
    );
    if (!outcome.ok) {
      setFailure(outcome.message);
      return;
    }
    setOpen(false);
    toastManager.add({ type: "success", title: gt`${{ computer }} now gets your library` });
  };
  return (
    <>
      <Button
        size="xs"
        variant="outline"
        onClick={() => {
          setOpen(true);
          setPreview(null);
          setFailure(null);
          setKept(new Set());
          setShared(new Set());
          if (!links.loading && linked) void look();
        }}
      >
        {gt`Add ${{ computer }}`}
      </Button>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!busy) setOpen(next);
        }}
      >
        <DialogPopup className="max-w-xl">
          <DialogHeader>
            <DialogTitle>{gt`Add ${{ computer }} to your library`}</DialogTitle>
            <DialogDescription>
              {preview === null ? (
                <T>You see every change before anything is written there.</T>
              ) : (
                gt`This is what changes on ${{ computer }}. After that it stays in step with ${{ home }}.`
              )}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            {preview !== null ? (
              <Preview
                library={library}
                preview={preview}
                computer={computer}
                kept={kept}
                shared={shared}
                onKept={setKept}
                onShared={setShared}
              />
            ) : pending === "look" ? (
              <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
                <Spinner size="sm" />
                <T>Comparing the two computers…</T>
              </p>
            ) : linked || links.loading ? null : (
              <p className="text-sm">
                {gt`${{ computer }} needs a link to ${{ home }} first. The link gives ${{ computer }} full access to ${{ home }}: agents there can read files and run commands on ${{ home }}. You can remove it later under Settings, Connections.`}
              </p>
            )}
            {failure === null ? null : (
              <p role="alert" className="text-sm text-destructive-foreground wrap-anywhere">
                {failure}
              </p>
            )}
          </DialogPanel>
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={() => setOpen(false)}>
              <T>Cancel</T>
            </Button>
            {preview === null ? (
              <Button disabled={busy || links.loading} onClick={() => void look()}>
                {linked ? <T>See what changes</T> : <T>Link and see what changes</T>}
              </Button>
            ) : (
              <Button disabled={busy} onClick={() => void join()}>
                {busy ? <Spinner size="sm" /> : null}
                {gt`Add ${{ computer }}`}
              </Button>
            )}
          </DialogFooter>
        </DialogPopup>
      </Dialog>
    </>
  );
}
