import { Link } from "react-router-dom";
import { MapPin, Plus, Sprout } from "lucide-react";
import { useLanguage, LanguageSelect } from "../../language-context";
import { Button } from "../../ui/button";

interface DashboardNavbarProps {
  onOpenNewListing: () => void;
}

export function DashboardNavbar({ onOpenNewListing }: DashboardNavbarProps) {
  const { t } = useLanguage();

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
          <span className="font-display text-3xl font-bold">
            {t("Biponi")}
          </span>
        </Link>

        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Button variant="outline" asChild>
            <Link to="/crop-map">
              <MapPin />
              {t("ফসল মানচিত্র")}
            </Link>
          </Button>

          <Button type="button" onClick={onOpenNewListing}>
            <Plus />
            {t("New Listing")}
          </Button>

          <LanguageSelect />
        </div>
      </div>
    </header>
  );
}