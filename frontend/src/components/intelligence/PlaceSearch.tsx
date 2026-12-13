import { useEffect, useId, useRef, useState } from "react";
import { Loader2, MapPin, Search, X } from "lucide-react";
import { useLanguage } from "../language-context";
import { intelligenceApi } from "../../lib/intelligence-api";
import { bilingual, LEVEL_LABELS, placeContext } from "../../lib/intelligence-format";
import type { PlaceHit } from "../../lib/intelligence-types";

const DEBOUNCE_MS = 250;

/** Find a division, district, upazila or union by its English or Bangla name. */
export function PlaceSearch({
  onPick,
  search = intelligenceApi.places,
}: {
  onPick: (hit: PlaceHit) => void;
  search?: (q: string, signal?: AbortSignal) => Promise<PlaceHit[]>;
}) {
  const { t, language } = useLanguage();
  const id = useId();
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<PlaceHit[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const searchRef = useRef(search);
  useEffect(() => {
    searchRef.current = search;
  });

  useEffect(() => {
    const q = query.trim();
    if (!q) {
      setHits(null);
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    const timer = setTimeout(() => {
      searchRef.current(q.slice(0, 60), controller.signal).then(
        (result) => {
          if (controller.signal.aborted) return;
          setHits(result);
          setError(false);
          setActive(0);
          setLoading(false);
        },
        () => {
          if (controller.signal.aborted) return;
          setError(true);
          setLoading(false);
        },
      );
    }, DEBOUNCE_MS);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [query]);

  function pick(hit: PlaceHit) {
    onPick(hit);
    setQuery("");
    setHits(null);
    setOpen(false);
  }

  const listId = `${id}-results`;
  const showList = open && query.trim().length > 0;

  return (
    <div className="relative w-full sm:w-72">
      <label htmlFor={`${id}-q`} className="sr-only">
        {t("Search places")}
      </label>
      <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
      <input
        id={`${id}-q`}
        role="combobox"
        aria-expanded={showList}
        aria-controls={listId}
        aria-autocomplete="list"
        type="search"
        value={query}
        maxLength={60}
        placeholder={t("Search district, upazila, union…")}
        autoComplete="off"
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onChange={(event) => {
          setQuery(event.target.value);
          setOpen(true);
        }}
        onKeyDown={(event) => {
          if (!hits?.length) return;
          if (event.key === "ArrowDown") {
            event.preventDefault();
            setActive((i) => Math.min(hits.length - 1, i + 1));
          } else if (event.key === "ArrowUp") {
            event.preventDefault();
            setActive((i) => Math.max(0, i - 1));
          } else if (event.key === "Enter") {
            event.preventDefault();
            pick(hits[active]!);
          } else if (event.key === "Escape") {
            setOpen(false);
          }
        }}
        className="h-9 w-full rounded-md border bg-background pl-9 pr-8 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
      />
      {loading ? (
        <Loader2 className="absolute right-2.5 top-1/2 size-4 -translate-y-1/2 animate-spin text-muted-foreground" />
      ) : (
        query && (
          <button
            type="button"
            aria-label={t("Clear search")}
            onClick={() => setQuery("")}
            className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:text-foreground"
          >
            <X className="size-4" />
          </button>
        )
      )}
      {showList && (
        <ul
          id={listId}
          role="listbox"
          className="absolute z-[1000] mt-1 max-h-72 w-full overflow-y-auto rounded-md border bg-popover p-1 text-popover-foreground shadow-lg"
        >
          {error && <li className="px-3 py-2 text-sm text-destructive">{t("Search failed. Try again.")}</li>}
          {!error && hits?.length === 0 && (
            <li className="px-3 py-2 text-sm text-muted-foreground">{t("No places found")}</li>
          )}
          {!error &&
            hits?.map((hit, index) => (
              <li key={`${hit.level}-${hit.id}`} role="option" aria-selected={index === active}>
                <button
                  type="button"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => pick(hit)}
                  className={`flex w-full items-start gap-2 rounded px-2 py-1.5 text-left text-sm ${
                    index === active ? "bg-muted" : "hover:bg-muted/70"
                  }`}
                >
                  <MapPin className="mt-0.5 size-4 shrink-0 text-primary" />
                  <span className="min-w-0">
                    <span className="block truncate font-medium">
                      {bilingual(hit, language)}{" "}
                      <span className="font-normal text-muted-foreground">
                        ({language === "bn" ? hit.name_en : hit.name_bn})
                      </span>
                    </span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {t(LEVEL_LABELS[hit.level])}
                      {placeContext(hit, language) && ` · ${placeContext(hit, language)}`}
                    </span>
                  </span>
                </button>
              </li>
            ))}
        </ul>
      )}
    </div>
  );
}
