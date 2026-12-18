// The product-specific facts of a post (migration 016): the fields a fish, meat or egg post
// adds to the form, the same facts shown to buyers and reviewers, and the Crops / Fish /
// Meat / Eggs choice. Driven by lib/product-groups.ts, so a new group needs no new component.
import { useLanguage } from "../language-context";
import { GROUP_ICONS } from "./group-icons";
import {
  DETAIL_FIELDS,
  GROUP_HINTS,
  GROUP_LABELS,
  MAX_DETAIL_TEXT,
  PRODUCT_GROUPS,
  productDetailRows,
  type ProductGroup,
} from "../../lib/product-groups";
import { cn } from "../../lib/utils";

/** Crops / Fish / Meat / Eggs as one row of radio buttons (keyboard and screen-reader friendly). */
export function ProductGroupPicker({
  value,
  onChange,
  includeAll = false,
  label = "Product category",
  name = "product-group",
  wrap = false,
  className,
}: {
  value: ProductGroup | null;
  onChange: (group: ProductGroup | null) => void;
  /** Adds "All products" (null) first: for browsing, not for a new post. */
  includeAll?: boolean;
  label?: string;
  name?: string;
  /** Wrap onto several lines (narrow side panels) instead of scrolling sideways. */
  wrap?: boolean;
  className?: string;
}) {
  const { t } = useLanguage();
  const options: (ProductGroup | null)[] = includeAll ? [null, ...PRODUCT_GROUPS] : [...PRODUCT_GROUPS];
  return (
    <fieldset className={cn("min-w-0", className)}>
      <legend className="mb-1.5 text-sm font-medium">{t(label)}</legend>
      <div className={wrap ? "flex flex-wrap gap-2" : "no-scrollbar -mx-1 flex gap-2 overflow-x-auto px-1 pb-1"}>
        {options.map((group) => {
          const checked = value === group;
          const Icon = group ? GROUP_ICONS[group] : null;
          return (
            <label
              key={group ?? "all"}
              title={group ? t(GROUP_HINTS[group]) : undefined}
              className={cn(
                "inline-flex min-h-10 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-3.5 text-sm font-medium transition-colors focus-within:ring-2 focus-within:ring-ring",
                checked ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-secondary",
              )}
            >
              <input
                type="radio"
                name={name}
                className="sr-only"
                checked={checked}
                onChange={() => onChange(group)}
              />
              {Icon && <Icon className="size-4" aria-hidden />}
              {t(group ? GROUP_LABELS[group] : "All products")}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

/** The extra fields of a fish, meat or egg post. Renders nothing for crops. */
export function ProductDetailsFields({
  group,
  values,
  onChange,
  fieldClassName,
}: {
  group: ProductGroup;
  values: Record<string, string>;
  onChange: (values: Record<string, string>) => void;
  fieldClassName?: string;
}) {
  const { t } = useLanguage();
  const fields = DETAIL_FIELDS[group];
  if (fields.length === 0) return null;
  const set = (key: string, value: string) => onChange({ ...values, [key]: value });
  return (
    <fieldset className="space-y-3 rounded-xl border bg-secondary/30 p-3.5">
      <legend className="px-1 text-sm font-semibold">{t(`${GROUP_LABELS[group]} details`)}</legend>
      <div className="grid gap-3 sm:grid-cols-2">
        {fields.map((field) => (
          <label key={field.key} className="block text-sm font-medium">
            {t(field.label)} <span className="font-normal text-muted-foreground">({t("optional")})</span>
            {field.options ? (
              <select
                value={values[field.key] ?? ""}
                onChange={(e) => set(field.key, e.target.value)}
                className={cn(fieldClassName, "mt-1")}
              >
                <option value="">{t("Not specified")}</option>
                {field.options.map((option) => (
                  <option key={option.value} value={option.value}>
                    {t(option.label)}
                  </option>
                ))}
              </select>
            ) : (
              <input
                type="text"
                maxLength={MAX_DETAIL_TEXT}
                value={values[field.key] ?? ""}
                onChange={(e) => set(field.key, e.target.value)}
                placeholder={field.placeholder ? t(field.placeholder) : undefined}
                className={cn(fieldClassName, "mt-1")}
              />
            )}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** A post's details for buyers, farmers and reviewers. Renders nothing when there are none. */
export function ProductDetailsList({
  group,
  details,
  className,
}: {
  group: ProductGroup;
  details: Record<string, string> | null | undefined;
  className?: string;
}) {
  const { t } = useLanguage();
  const rows = productDetailRows(group, details);
  if (rows.length === 0) return null;
  return (
    <dl className={cn("grid gap-x-4 gap-y-2 text-sm sm:grid-cols-2", className)}>
      {rows.map(([label, value]) => (
        <div key={label}>
          <dt className="text-xs text-muted-foreground">{t(label)}</dt>
          <dd className="font-medium">{t(value)}</dd>
        </div>
      ))}
    </dl>
  );
}
