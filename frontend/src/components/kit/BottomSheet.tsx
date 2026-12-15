import type { ReactNode } from "react";
import { Drawer as Sheet } from "vaul";
import { X } from "lucide-react";
import { useLanguage } from "../language-context";
import { cn } from "../../lib/utils";

/**
 * A sheet that slides up from the bottom (phones): drag the handle down, tap outside or press
 * Escape to close. Used for filters, the "More" menu, the account menu and contextual actions.
 */
export function BottomSheet({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  className,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  children: ReactNode;
  footer?: ReactNode;
  className?: string;
}) {
  const { t } = useLanguage();
  return (
    <Sheet.Root open={open} onOpenChange={onOpenChange} shouldScaleBackground={false}>
      <Sheet.Portal>
        <Sheet.Overlay className="fixed inset-0 z-50 bg-black/35" />
        <Sheet.Content
          className={cn(
            "fixed inset-x-0 bottom-0 z-50 mx-auto flex max-h-[88dvh] w-full max-w-lg flex-col rounded-t-2xl border bg-popover text-popover-foreground shadow-raised outline-none",
            className,
          )}
        >
          <div aria-hidden className="mx-auto mt-2.5 h-1.5 w-10 shrink-0 rounded-full bg-border" />
          <div className="flex items-start justify-between gap-3 px-5 pb-2 pt-3">
            <div className="min-w-0">
              <Sheet.Title className="font-display text-lg font-semibold leading-tight">{title}</Sheet.Title>
              {description ? (
                <Sheet.Description className="mt-0.5 text-sm text-muted-foreground">{description}</Sheet.Description>
              ) : (
                <Sheet.Description className="sr-only">{title}</Sheet.Description>
              )}
            </div>
            <Sheet.Close
              aria-label={t("Close")}
              className="-mr-2 flex size-10 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X className="size-5" />
            </Sheet.Close>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-4">{children}</div>
          {footer && <div className="border-t px-5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">{footer}</div>}
          {!footer && <div className="pb-safe" />}
        </Sheet.Content>
      </Sheet.Portal>
    </Sheet.Root>
  );
}
