"use client";
import { Check, ChevronDown } from "lucide-react";
import { Checkbox as C, Select as S, Switch as W } from "radix-ui";
import { cloneElement, isValidElement, useId } from "react";
import type { ComponentProps, ReactElement, ReactNode } from "react";
import { cn } from "@/lib/utils";

const field = "w-full rounded-md border border-line-strong bg-bg px-3 text-base text-ink disabled:opacity-60 aria-invalid:border-bad max-sm:text-lg";
export const Input = ({ className, ...p }: ComponentProps<"input">) => <input className={cn(field, "h-9", className)} {...p} />;
export const Textarea = ({ className, ...p }: ComponentProps<"textarea">) => <textarea className={cn(field, "min-h-20 resize-y py-2 leading-normal", className)} {...p} />;

/** Label, control, help and error, connected for screen readers. */
export function Field({ label, help, error, children, className }: { label: string; help?: ReactNode; error?: string | undefined; children: ReactElement; className?: string }) {
  const id = useId();
  const described = [help ? `${id}-help` : null, error ? `${id}-error` : null].filter(Boolean).join(" ");
  return (
    <div className={cn("space-y-1.5", className)}>
      <label htmlFor={id} className="block font-medium">{label}</label>
      {isValidElement<Record<string, unknown>>(children) && cloneElement(children, { id, ...(described ? { "aria-describedby": described } : {}), ...(error ? { "aria-invalid": true } : {}) })}
      {help && <p id={`${id}-help`} className="text-sm text-ink-2">{help}</p>}
      {error && <p id={`${id}-error`} role="alert" className="text-sm text-bad">{error}</p>}
    </div>
  );
}

export function Select({ value, onChange, options, className, id, placeholder, disabled, ...aria }: {
  value: string; onChange: (v: string) => void; options: { value: string; label: string; note?: string }[]; className?: string; id?: string; placeholder?: string; disabled?: boolean; "aria-label"?: string; "aria-describedby"?: string; "aria-invalid"?: boolean;
}) {
  return (
    <S.Root value={value} onValueChange={onChange} disabled={disabled ?? false}>
      <S.Trigger id={id} {...aria} className={cn(field, "flex h-9 items-center justify-between gap-2 text-left data-placeholder:text-ink-2", className)}>
        <span className="truncate"><S.Value placeholder={placeholder} /></span><S.Icon><ChevronDown aria-hidden className="size-4 text-ink-2" /></S.Icon>
      </S.Trigger>
      <S.Portal>
        <S.Content position="popper" sideOffset={4} className="pop z-50 max-h-(--radix-select-content-available-height) min-w-(--radix-select-trigger-width) overflow-hidden rounded-md border bg-raised p-1 shadow-lg shadow-black/10">
          <S.Viewport>
            {options.map((o) => (
              <S.Item key={o.value} value={o.value} className="relative flex cursor-default select-none items-center rounded py-1.5 pl-7 pr-3 outline-none data-highlighted:bg-hover">
                <S.ItemIndicator className="absolute left-2"><Check aria-hidden className="size-3.5 text-accent" /></S.ItemIndicator><S.ItemText>{o.label}</S.ItemText>
                {o.note && <span className="ml-2 text-sm text-ink-2">{o.note}</span>}
              </S.Item>
            ))}
          </S.Viewport>
        </S.Content>
      </S.Portal>
    </S.Root>
  );
}
export const Checkbox = ({ className, ...p }: ComponentProps<typeof C.Root>) => (
  <C.Root className={cn("relative grid size-4 shrink-0 place-items-center rounded-[4px] border border-line-strong bg-bg after:absolute after:-inset-2 data-[state=checked]:border-accent data-[state=checked]:bg-accent data-[state=checked]:text-on-accent disabled:opacity-50", className)} {...p}>
    <C.Indicator><Check aria-hidden strokeWidth={3} className="size-3" /></C.Indicator>
  </C.Root>
);
export function CheckRow({ label, checked, onChange, note, disabled }: { label: ReactNode; checked: boolean; onChange: (v: boolean) => void; note?: ReactNode; disabled?: boolean }) {
  const id = useId();
  return (
    <div className="flex items-center gap-2.5 py-1">
      <Checkbox id={id} checked={checked} disabled={disabled ?? false} onCheckedChange={(v) => onChange(v === true)} />
      <label htmlFor={id} className="min-w-0 flex-1 cursor-pointer truncate">{label}</label>{note !== undefined && <span className="text-sm text-ink-2">{note}</span>}
    </div>
  );
}
export const Switch = (p: ComponentProps<typeof W.Root>) => (
  <W.Root className="relative h-5 w-9 shrink-0 rounded-full border border-line-strong bg-hover transition-colors data-[state=checked]:border-accent data-[state=checked]:bg-accent" {...p}>
    <W.Thumb className="block size-3.5 translate-x-0.5 rounded-full bg-ink-2 transition-transform data-[state=checked]:translate-x-[18px] data-[state=checked]:bg-on-accent" />
  </W.Root>
);
/** A small set of choices where all options should be visible. */
export function Segmented<T extends string>({ value, onChange, options, label, compact }: { compact?: boolean; value: T; onChange: (v: T) => void; options: { value: T; label: string; disabled?: boolean }[]; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex max-w-full flex-wrap rounded-md border p-0.5">
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value} disabled={o.disabled} onClick={() => onChange(o.value)}
          className={cn("h-7 rounded text-sm font-medium text-ink-2 hover:text-ink disabled:cursor-not-allowed disabled:opacity-45 aria-checked:bg-accent-soft aria-checked:text-accent", compact ? "px-1.5" : "px-2.5")}>{o.label}</button>
      ))}
    </div>
  );
}
