"use client";
import { X } from "lucide-react";
import { AlertDialog as A, Dialog as D, DropdownMenu as M, Popover as P, Tooltip as T } from "radix-ui";
import { useEffect, useRef, useState } from "react";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Button } from "./button";

const veil = "fixed inset-0 z-40 bg-black/40";
const box = "pop fixed inset-x-3 top-[max(1rem,8vh)] z-50 mx-auto max-h-[84vh] max-w-lg overflow-y-auto rounded-lg border bg-raised p-5 shadow-xl shadow-black/15";

export function Dialog({ open, onOpenChange, title, description, children, className }: { open: boolean; onOpenChange: (v: boolean) => void; title: string; description?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Overlay className={veil} />
        <D.Content className={cn(box, className)} {...(description ? {} : { "aria-describedby": undefined })}>
          <div className="mb-4 flex items-start justify-between gap-4">
            <div><D.Title className="text-lg font-semibold">{title}</D.Title>{description && <D.Description className="mt-1 text-ink-2">{description}</D.Description>}</div>
            <D.Close asChild><Button variant="ghost" size="icon" aria-label="Close" className="-mr-2 -mt-1.5"><X /></Button></D.Close>
          </div>
          {children}
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
export function Sheet({ open, onOpenChange, title, children }: { open: boolean; onOpenChange: (v: boolean) => void; title: string; children: ReactNode }) {
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Overlay className={veil} />
        <D.Content aria-describedby={undefined} className="fixed inset-y-0 left-0 z-50 w-72 max-w-[85vw] overflow-y-auto border-r bg-rail p-4 [animation:appear-sheet_160ms_ease-out]">
          <div className="mb-3 flex items-center justify-between"><D.Title className="font-semibold">{title}</D.Title><D.Close asChild><Button variant="ghost" size="icon" aria-label="Close"><X /></Button></D.Close></div>
          {children}
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
/** Asks before something that cannot be undone, and stays open until it is done. */
export function Confirm({ open, onOpenChange, title, children, action, onConfirm, busy }: { open: boolean; onOpenChange: (v: boolean) => void; title: string; children: ReactNode; action: string; onConfirm: () => void; busy?: boolean }) {
  return (
    <A.Root open={open} onOpenChange={onOpenChange}>
      <A.Portal>
        <A.Overlay className={veil} />
        <A.Content className={cn(box, "max-w-md")}>
          <A.Title className="text-lg font-semibold">{title}</A.Title>
          <A.Description asChild><div className="mt-2 space-y-2 text-ink-2">{children}</div></A.Description>
          <div className="mt-5 flex justify-end gap-2"><A.Cancel asChild><Button>Cancel</Button></A.Cancel><Button variant="danger" busy={busy ?? false} onClick={onConfirm}>{action}</Button></div>
        </A.Content>
      </A.Portal>
    </A.Root>
  );
}
export function Tip({ text, children }: { text: ReactNode; children: ReactNode }) {
  return (
    <T.Root><T.Trigger asChild>{children}</T.Trigger><T.Portal><T.Content sideOffset={5} className="pop z-50 max-w-64 rounded bg-ink px-2 py-1 text-sm text-bg">{text}</T.Content></T.Portal></T.Root>
  );
}
export function Popover({ trigger, children, className, open, onOpenChange, align = "start" }: { trigger: ReactNode; children: ReactNode; className?: string; open?: boolean; onOpenChange?: (v: boolean) => void; align?: "start" | "end" | "center" }) {
  return (
    <P.Root {...(open === undefined ? {} : { open })} {...(onOpenChange ? { onOpenChange } : {})}>
      <P.Trigger asChild>{trigger}</P.Trigger>
      <P.Portal><P.Content align={align} sideOffset={5} collisionPadding={8} className={cn("pop z-50 w-80 max-w-[calc(100vw-1rem)] rounded-lg border bg-raised p-3 shadow-lg shadow-black/10", className)}>{children}</P.Content></P.Portal>
    </P.Root>
  );
}
/** Opens on hover, on tap and with Enter. From the keyboard the focus moves inside, so links in it can be reached, and Escape brings it back. */
export function HoverInfo({ children, content, label, hint, className }: { children: ReactNode; content: ReactNode; label: string; hint: string; className?: string }) {
  const [open, setOpen] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined), keyboard = useRef(false);
  const stay = () => clearTimeout(timer.current);
  const later = (v: boolean, wait: number) => { stay(); timer.current = setTimeout(() => setOpen(v), wait); };
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <P.Root open={open} onOpenChange={(v) => { stay(); setOpen(v); }}>
      <P.Trigger className={cn("relative text-left", className)}
        onPointerEnter={(e) => { if (e.pointerType === "mouse") { keyboard.current = false; later(true, 250); } }} onPointerLeave={(e) => { if (e.pointerType === "mouse") later(false, 150); }}
        onClick={(e) => { e.stopPropagation(); e.preventDefault(); stay(); keyboard.current = e.detail === 0; setOpen(true); }}><span className="sr-only">{label}: </span>{children}<span className="sr-only">, {hint.toLowerCase()}</span></P.Trigger>
      <P.Portal>
        <P.Content aria-label={label} onOpenAutoFocus={(e) => { if (!keyboard.current) e.preventDefault(); }} onCloseAutoFocus={(e) => { if (!keyboard.current) e.preventDefault(); }}
          onPointerEnter={stay} onPointerLeave={(e) => { if (e.pointerType === "mouse" && !keyboard.current) later(false, 150); }} sideOffset={5} collisionPadding={8}
          className="pop z-50 w-72 max-w-[calc(100vw-1rem)] rounded-md border bg-raised p-3 text-sm shadow-lg shadow-black/10 outline-none">{content}</P.Content>
      </P.Portal>
    </P.Root>
  );
}
export const Menu = ({ trigger, children, align = "end" }: { trigger: ReactNode; children: ReactNode; align?: "start" | "end" }) => (
  <M.Root><M.Trigger asChild>{trigger}</M.Trigger><M.Portal><M.Content align={align} sideOffset={4} collisionPadding={8} className="pop z-50 min-w-44 rounded-md border bg-raised p-1 shadow-lg shadow-black/10">{children}</M.Content></M.Portal></M.Root>
);
export const MenuItem = ({ className, danger, ...p }: ComponentProps<typeof M.Item> & { danger?: boolean }) => <M.Item className={cn("flex cursor-default select-none items-center gap-2 rounded px-2.5 py-1.5 outline-none data-disabled:opacity-50 data-highlighted:bg-hover [&_svg]:size-4 [&_svg]:text-ink-2", danger && "text-bad [&_svg]:text-bad", className)} {...p} />;
export const MenuLine = () => <M.Separator className="my-1 h-px bg-line" />;
