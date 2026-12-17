// The payment arrangement saved on an offer or an order (migration 012), as one readable line.
import { useLanguage } from "../language-context";
import { formatDate, formatTaka } from "../../lib/marketplace-query";
import { needsAdvance, needsDueDate, termsLabel, type PaymentTerms } from "../../lib/payment-terms";

export function PaymentTermsLine({
  terms,
  advance,
  dueDate,
}: {
  terms: string | null | undefined;
  advance?: string | null;
  dueDate?: string | null;
}) {
  const { t } = useLanguage();
  if (!terms) return null;
  const kind = terms as PaymentTerms;
  return (
    <span>
      {t(termsLabel(kind))}
      {needsAdvance(kind) && advance ? (
        <>
          {" · "}
          {t("Advance payment")}: {t(formatTaka(advance))}
        </>
      ) : null}
      {needsDueDate(kind) && dueDate ? (
        <>
          {" · "}
          {t("Payment due date")}: {t(formatDate(dueDate))}
        </>
      ) : null}
    </span>
  );
}
