import { Link } from "react-router-dom";
import { ArrowLeft, Sprout } from "lucide-react";
import { useLanguage, LanguageSelect } from "../language-context";
import { Button } from "../ui/button";

export function CropMapHeader() {
  const { t } = useLanguage();

  return (
    <header className="border-b bg-card">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-6">
        <Link to="/" className="flex items-center gap-2 text-primary">
          <Sprout className="size-7" />
          <span className="font-display text-2xl font-bold">
            {t("Biponi.")}
          </span>
        </Link>
        <div className="flex flex-wrap items-center gap-2">
          <LanguageSelect />
          <Button variant="outline" asChild>
            <Link to="/">
              <ArrowLeft />
              {t("বাজারে ফিরুন")}
            </Link>
          </Button>
        </div>
      </div>
    </header>
  );
}