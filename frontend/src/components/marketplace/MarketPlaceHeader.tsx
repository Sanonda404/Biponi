import { Link } from "react-router-dom";
import { MapPin, Sprout } from "lucide-react";
import { Button } from "../ui/button";
import { people, type Role } from "../../lib/market";
import { roleInfo } from "../marketplace/constants";
import { LanguageSelect, useLanguage } from '../language-context';

interface MarketplaceHeaderProps {
  role: Role;
  setRole: (role: Role) => void;
  identity: string;
  setIdentity: (id: string) => void;
}

export function MarketplaceHeader({
  role,
  setRole,
  identity,
  setIdentity,
}: MarketplaceHeaderProps) {
  const { t } = useLanguage();
  const Icon = roleInfo[role].icon;

  return (
    <header className="sticky top-0 z-20 border-b bg-card/95 backdrop-blur">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
        <Link
          to="/"
          className="flex items-center gap-2.5 text-primary"
          aria-label={t("Biponi home")}
        >
          <span className="flex size-10 items-center justify-center rounded-md bg-primary text-primary-foreground">
            <Sprout className="size-6" />
          </span>
          <span className="font-display text-3xl font-bold">{t("Biponi")}</span>
        </Link>

        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {role !== "driver" && (
            <Button variant="outline" asChild>
              <Link to="/crop-map">
                <MapPin />
                {t("ফসল মানচিত্র")}
              </Link>
            </Button>
          )}
          <LanguageSelect />
          <span className="hidden rounded bg-muted px-2 py-1 text-xs text-muted-foreground sm:inline">
            {t("Demo workspace")}
          </span>
          <label className="flex items-center gap-2 rounded-md border bg-background px-2.5 py-2 text-sm">
            <Icon className="size-4 text-primary" />
            <select
              aria-label={t("Choose your role")}
              value={role}
              onChange={(e) => {
                const value = e.target.value as Role;
                setRole(value);
                setIdentity(roleInfo[value].id);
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
            value={identity}
            onChange={(e) => setIdentity(e.target.value)}
            className="max-w-52 rounded-md border bg-background px-2.5 py-2 text-xs outline-none"
          >
            {people
              .filter((p) => p.role === role)
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {p.id}
                  {t("· ")}
                  {t(p.name)}
                </option>
              ))}
          </select>
        </div>
      </div>
    </header>
  );
}