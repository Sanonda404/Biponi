import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useLanguage } from "../language-context";
import { cn } from "../../lib/utils";

/**
 * A horizontal slider with native scroll snapping: swipe on phones, arrow buttons with a
 * mouse, arrow keys once focused. Vertical page scrolling is never captured. Use it for
 * discovery (categories, highlights, summaries), never to hide something essential.
 */
export function HScroller({
  label,
  children,
  className,
  trackClassName,
}: {
  label: string;
  children: ReactNode;
  className?: string;
  trackClassName?: string;
}) {
  const { t } = useLanguage();
  const track = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ start: true, end: true });

  const update = useCallback(() => {
    const el = track.current;
    if (!el) return;
    setEdges({ start: el.scrollLeft <= 4, end: el.scrollLeft + el.clientWidth >= el.scrollWidth - 4 });
  }, []);

  useEffect(() => {
    const el = track.current;
    if (!el) return;
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    el.addEventListener("scroll", update, { passive: true });
    return () => {
      observer.disconnect();
      el.removeEventListener("scroll", update);
    };
  }, [update]);

  const scroll = (direction: 1 | -1) => {
    const el = track.current;
    if (!el) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollBy({ left: direction * el.clientWidth * 0.8, behavior: reduce ? "auto" : "smooth" });
  };

  const fade =
    edges.start && edges.end
      ? undefined
      : `linear-gradient(to right, ${edges.start ? "#000" : "transparent"}, #000 2rem, #000 calc(100% - 2rem), ${edges.end ? "#000" : "transparent"})`;

  return (
    <div className={cn("group/scroller relative", className)}>
      <div
        ref={track}
        role="region"
        aria-label={label}
        tabIndex={0}
        className={cn(
          "h-scroller gap-3 py-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
          trackClassName,
        )}
        style={fade ? { maskImage: fade, WebkitMaskImage: fade } : undefined}
      >
        {children}
      </div>
      {!edges.start && (
        <button
          type="button"
          onClick={() => scroll(-1)}
          aria-label={t("Scroll back")}
          className="absolute left-0 top-1/2 hidden size-9 -translate-y-1/2 items-center justify-center rounded-full border bg-card text-foreground opacity-0 shadow-soft transition-opacity duration-150 group-hover/scroller:opacity-100 focus-visible:opacity-100 pointer-fine:flex"
        >
          <ChevronLeft className="size-4" />
        </button>
      )}
      {!edges.end && (
        <button
          type="button"
          onClick={() => scroll(1)}
          aria-label={t("Scroll forward")}
          className="absolute right-0 top-1/2 hidden size-9 -translate-y-1/2 items-center justify-center rounded-full border bg-card text-foreground opacity-0 shadow-soft transition-opacity duration-150 group-hover/scroller:opacity-100 focus-visible:opacity-100 pointer-fine:flex"
        >
          <ChevronRight className="size-4" />
        </button>
      )}
    </div>
  );
}
