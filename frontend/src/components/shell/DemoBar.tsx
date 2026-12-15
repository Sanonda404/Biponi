import { UserRound } from "lucide-react";
import { Button } from "../ui/button";
import { people, type Role } from "../../lib/market";
import { roleInfo } from "../marketplace/constants";
import { useLanguage } from "../language-context";
import { useMarket } from "../guard/market-context";

/** Demo builds only (VITE_DEMO_MODE): switch between sample identities. */
export function DemoBar() {
  const { t } = useLanguage();
  const { account, me, role, actAs } = useMarket();
  const Icon = roleInfo[role].icon;
  return (
    <div className="border-t bg-muted/60">
      <div className="flex flex-wrap items-center gap-2 px-4 py-2 text-sm lg:px-8">
        <span className="text-xs text-muted-foreground">{t("Demo workspace")}</span>
        <label className="flex items-center gap-2 rounded-md border bg-background px-2.5 py-1.5">
          <Icon className="size-4 text-primary" />
          <select
            aria-label={t("Choose your role")}
            value={role}
            onChange={(e) => {
              const value = e.target.value as Role;
              actAs(value === account.role ? account.id : roleInfo[value].id);
            }}
            className="min-w-0 bg-transparent font-medium outline-none"
          >
            {Object.entries(roleInfo).map(([value, info]) => (
              <option key={value} value={value}>
                {t(info.label)}
              </option>
            ))}
          </select>
        </label>
        <select
          aria-label={t("Choose demo account")}
          value={me.id}
          onChange={(e) => actAs(e.target.value)}
          className="max-w-52 rounded-md border bg-background px-2.5 py-1.5 text-xs outline-none"
        >
          {people
            .filter((p) => p.role === role)
            .map((p) => (
              <option key={p.id} value={p.id}>
                {p.id === account.id ? t("My account") : p.id}
                {t("· ")}
                {t(p.name)}
              </option>
            ))}
        </select>
        {me.id !== account.id && (
          <Button variant="ghost" size="sm" onClick={() => actAs(null)}>
            <UserRound />
            {t("My account")}
          </Button>
        )}
      </div>
    </div>
  );
}
