import { Monitor, MonitorSmartphone, Smartphone } from "lucide-react";
import { useLanguage } from "../language-context";
import { useViewMode } from "../../lib/view-mode-context";
import type { ViewMode } from "../../lib/view-mode";
import { SegmentedControl } from "../kit/SegmentedControl";

const OPTIONS: { value: ViewMode; label: string; icon: typeof Monitor }[] = [
  { value: "auto", label: "Auto", icon: MonitorSmartphone },
  { value: "desktop", label: "Desktop", icon: Monitor },
  { value: "mobile", label: "Mobile", icon: Smartphone },
];

/** [ Auto ] [ Desktop ] [ Mobile ]: in the account menu, the auth pages and the phone preview. */
export function ViewModeSwitch({ className }: { className?: string }) {
  const { t } = useLanguage();
  const { mode, setMode } = useViewMode();
  return (
    <SegmentedControl
      label={t("Layout")}
      value={mode}
      onChange={setMode}
      className={className}
      options={OPTIONS.map(({ value, label, icon: Icon }) => ({
        value,
        label: t(label),
        icon: <Icon aria-hidden />,
      }))}
    />
  );
}
