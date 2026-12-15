import { createContext, useContext } from "react";
import { DEFAULT_DEVICE, type PreviewDevice, type ViewMode } from "./view-mode";

export interface ViewModeValue {
  mode: ViewMode;
  setMode: (mode: ViewMode) => void;
  /** This window is the phone inside the Mobile preview. */
  framed: boolean;
  device: PreviewDevice;
  setDevice: (device: PreviewDevice) => void;
}

const fallback: ViewModeValue = {
  mode: "auto",
  setMode: () => {},
  framed: false,
  device: DEFAULT_DEVICE,
  setDevice: () => {},
};

export const ViewModeContext = createContext<ViewModeValue>(fallback);

export function useViewMode(): ViewModeValue {
  return useContext(ViewModeContext);
}
