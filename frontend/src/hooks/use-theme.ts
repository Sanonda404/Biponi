import { useContext } from "react";
import { ThemeContext, type ThemeState } from "../lib/theme";

/** The current theme choice, the theme actually shown, and a setter (stored per device). */
export function useTheme(): ThemeState {
  return useContext(ThemeContext);
}
