import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import { useLanguage } from "../language-context";
import { useAuth } from "../../hooks/use-auth";
import { cn } from "../../lib/utils";
import { BuyerShell } from "../buyer/BuyerShell";
import { DashboardNavbar } from "../farmer/dashboard/DashboardNavbar";
import { CreateListingModal } from "../farmer/dashboard/CreateListingModal";

/** Header, footer and page width shared by the trade pages (both roles). */
export function TradePageFrame({
  title,
  back,
  actions,
  children,
}: {
  title: string;
  back?: { to: string; label: string };
  actions?: ReactNode;
  children: ReactNode;
}) {
  const { t } = useLanguage();
  const { state: authState } = useAuth();
  const [createOpen, setCreateOpen] = useState(false);

  const isFarmer =
    authState.status === "authenticated" && authState.user.role === "farmer";
  const defaultUnionId =
    authState.status === "authenticated" ? authState.user.union_id : null;

  const mainContent = (
    <main className="mx-auto max-w-7xl space-y-5 px-4 py-6 sm:px-6">
      {back && (
        <Link
          to={back.to}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-primary underline-offset-4 hover:underline"
        >
          <ArrowLeft className="size-4" />
          {t(back.label)}
        </Link>
      )}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h1 className="font-display text-3xl font-bold">{t(title)}</h1>
        {actions}
      </div>
      {children}
    </main>
  );

  if (isFarmer) {
    return (
      <div className="min-h-screen bg-background">
        <DashboardNavbar onOpenNewListing={() => setCreateOpen(true)} />
        {mainContent}
        <CreateListingModal
          open={createOpen}
          onOpenChange={setCreateOpen}
          defaultUnionId={defaultUnionId}
          onCreated={() => {}}
        />
      </div>
    );
  }

  return <BuyerShell>{mainContent}</BuyerShell>;
}

/** Filter chips that write ?status= in the URL. */
export function StatusChips<S extends string>({
  options,
  value,
  onChange,
  label,
}: {
  options: readonly { value: S | null; label: string }[];
  value: S | null;
  onChange: (value: S | null) => void;
  label: string;
}) {
  const { t } = useLanguage();
  return (
    <div role="group" aria-label={t(label)} className="flex flex-wrap gap-2">
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.value ?? "all"}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(option.value)}
            className={cn(
              "rounded-full border px-3.5 py-1.5 text-sm font-medium transition-colors",
              active
                ? "border-primary bg-primary text-primary-foreground"
                : "bg-card hover:border-primary/60",
            )}
          >
            {t(option.label)}
          </button>
        );
      })}
    </div>
  );
}