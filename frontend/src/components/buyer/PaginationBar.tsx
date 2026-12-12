import { ChevronLeft, ChevronRight } from "lucide-react";
import { useLanguage } from "../language-context";
import { Button } from "../ui/button";
import { pageWindow, rangeLabel } from "../../lib/marketplace-query";

export function PaginationBar({
  page,
  pages,
  pageSize,
  total,
  onPage,
}: {
  page: number;
  pages: number;
  pageSize: number;
  total: number;
  onPage: (page: number) => void;
}) {
  const { t, language } = useLanguage();
  if (total === 0) return null;
  const { from, to } = rangeLabel(page, pageSize, total);

  return (
    <nav aria-label={t("Pagination")} className="flex flex-col items-center gap-3 border-t pt-4 sm:flex-row sm:justify-between">
      <p className="text-sm text-muted-foreground" aria-live="polite">
        {t(language === "bn" ? `মোট ${total}টির মধ্যে ${from}–${to}` : `Showing ${from}–${to} of ${total}`)}
      </p>
      {pages > 1 && (
        <div className="flex flex-wrap items-center justify-center gap-1">
          <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>
            <ChevronLeft />
            <span className="hidden sm:inline">{t("Previous")}</span>
          </Button>
          {pageWindow(page, pages).map((item, i) =>
            item === "gap" ? (
              <span key={`gap-${i}`} className="px-1 text-muted-foreground" aria-hidden="true">
                …
              </span>
            ) : (
              <Button
                key={item}
                size="sm"
                variant={item === page ? "default" : "ghost"}
                aria-current={item === page ? "page" : undefined}
                aria-label={t(`Page ${item}`)}
                onClick={() => onPage(item)}
              >
                {t(item)}
              </Button>
            ),
          )}
          <Button variant="outline" size="sm" disabled={page >= pages} onClick={() => onPage(page + 1)}>
            <span className="hidden sm:inline">{t("Next")}</span>
            <ChevronRight />
          </Button>
        </div>
      )}
    </nav>
  );
}
