import { useEffect, useState } from "react";

/** Whether a CSS media query matches now (updates live; false before the first render in tests). */
export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() =>
    typeof window !== "undefined" && typeof window.matchMedia === "function" ? window.matchMedia(query).matches : false,
  );
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const list = window.matchMedia(query);
    const update = () => setMatches(list.matches);
    update();
    list.addEventListener("change", update);
    return () => list.removeEventListener("change", update);
  }, [query]);
  return matches;
}

/** The desktop layout starts at Tailwind's lg breakpoint (1024px). */
export const DESKTOP_QUERY = "(min-width: 1024px)";
