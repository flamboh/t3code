import { T } from "gt-react";
import type { ReactNode } from "react";

import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "~/components/ui/alert-dialog";
import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";

export function ConfirmDialog({
  open,
  title,
  description,
  confirm,
  destructive = false,
  pending = false,
  disabled = false,
  children,
  onConfirm,
  onClose,
}: {
  readonly open: boolean;
  readonly title: ReactNode;
  readonly description: ReactNode;
  readonly confirm: ReactNode;
  readonly destructive?: boolean;
  readonly pending?: boolean;
  readonly disabled?: boolean;
  readonly children?: ReactNode;
  readonly onConfirm: () => void;
  readonly onClose: () => void;
}) {
  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !pending) onClose();
      }}
    >
      <AlertDialogPopup>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        {children === undefined ? null : (
          <div className="min-h-0 space-y-3 overflow-y-auto px-6 pb-6 text-sm">{children}</div>
        )}
        <AlertDialogFooter>
          <AlertDialogClose
            disabled={pending}
            render={<Button variant="outline" disabled={pending} />}
          >
            <T>Cancel</T>
          </AlertDialogClose>
          <Button
            variant={destructive ? "destructive" : "default"}
            disabled={pending || disabled}
            onClick={onConfirm}
          >
            {pending ? <Spinner size="sm" /> : null}
            {confirm}
          </Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}

export function FileContents({ children }: { readonly children: string }) {
  return (
    <pre
      dir="ltr"
      className="max-h-56 overflow-y-auto rounded-lg border border-border bg-muted/40 px-3 py-2 font-mono text-xs leading-relaxed whitespace-pre-wrap wrap-anywhere"
    >
      {children}
    </pre>
  );
}
