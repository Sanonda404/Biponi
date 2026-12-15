import { useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { cn } from "../../lib/utils";

export interface TabItem<T extends string> {
  value: T;
  label: string;
  badge?: ReactNode;
  icon?: ReactNode;
}

/**
 * Section tabs (orders by status, dashboard sections, review tabs...). The underline slides
 * to the chosen tab; on phones the row scrolls sideways instead of wrapping. Pair with
 * <TabPanel> so the content fades in when the tab changes.
 */
export function UnderlineTabs<T extends string>({
  label,
  value,
  onChange,
  items,
  idPrefix,
  className,
}: {
  label: string;
  value: T;
  onChange: (value: T) => void;
  items: readonly TabItem<T>[];
  idPrefix: string;
  className?: string;
}) {
  const list = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<{ x: number; w: number } | null>(null);

  useLayoutEffect(() => {
    const container = list.current;
    if (!container) return;
    const measure = () => {
      const active = container.querySelector<HTMLElement>('[aria-selected="true"]');
      setBox(active ? { x: active.offsetLeft, w: active.offsetWidth } : null);
      active?.scrollIntoView({ block: "nearest", inline: "nearest" });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(container);
    return () => observer.disconnect();
  }, [value, items]);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const keys: Record<string, number> = { ArrowRight: 1, ArrowLeft: -1 };
    let index = items.findIndex((i) => i.value === value);
    if (event.key === "Home") index = 0;
    else if (event.key === "End") index = items.length - 1;
    else if (keys[event.key]) index = (index + keys[event.key] + items.length) % items.length;
    else return;
    event.preventDefault();
    onChange(items[index].value);
    requestAnimationFrame(() => document.getElementById(`${idPrefix}-tab-${items[index].value}`)?.focus());
  }

  return (
    <div className={cn("relative border-b", className)}>
      <div
        ref={list}
        role="tablist"
        aria-label={label}
        onKeyDown={onKeyDown}
        className="no-scrollbar relative -mb-px flex gap-1 overflow-x-auto"
      >
        {items.map((item) => {
          const active = item.value === value;
          return (
            <button
              key={item.value}
              id={`${idPrefix}-tab-${item.value}`}
              type="button"
              role="tab"
              aria-selected={active}
              aria-controls={`${idPrefix}-panel`}
              tabIndex={active ? 0 : -1}
              onClick={() => onChange(item.value)}
              className={cn(
                "relative inline-flex h-11 shrink-0 items-center gap-2 whitespace-nowrap px-3 text-sm font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring [&_svg]:size-4",
                active ? "text-foreground" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {item.icon}
              {item.label}
              {item.badge}
              {active && !box && <span aria-hidden className="absolute inset-x-2 bottom-0 h-0.5 rounded-full bg-primary" />}
            </button>
          );
        })}
        {box && (
          <span
            aria-hidden
            className="pointer-events-none absolute bottom-0 left-0 h-0.5 rounded-full bg-primary transition-[transform,width] duration-200 ease-[var(--ease-out-soft)]"
            style={{ width: box.w - 16, transform: `translateX(${box.x + 8}px)` }}
          />
        )}
      </div>
    </div>
  );
}

/** The content of the chosen tab; it fades in each time the tab changes. */
export function TabPanel({
  idPrefix,
  value,
  children,
  className,
}: {
  idPrefix: string;
  value: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      key={value}
      id={`${idPrefix}-panel`}
      role="tabpanel"
      aria-labelledby={`${idPrefix}-tab-${value}`}
      className={cn("animate-rise-in", className)}
    >
      {children}
    </div>
  );
}
