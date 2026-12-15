import { useLanguage  } from "./language-context";
import { useState, type ReactNode, type FormEvent } from "react";
import {
  CalendarDays,
  Check,
  MapPin,
  MessageCircle,
  Send,
  Sprout,
  Upload,
  Users,
  X,
} from "lucide-react";
import { Button } from "./ui/button";
import {
  availableQty,
  displayId,
  people,
  personName,
  validMembers,
  type Listing,
  type Member,
  type Person,
  type Role,
} from "../lib/market";
import geography from "../data/bangladesh-map.json";
import { normalizedDistrict } from "../lib/crop-analysis";

export type UpdateFn = (id: string, fn: (listing: Listing) => Listing) => void;
export const field =
  "w-full min-w-0 rounded-md border border-input bg-background px-3 py-2 text-sm transition-[color,box-shadow,border-color] focus:outline-none focus:ring-2 focus:ring-ring disabled:cursor-not-allowed disabled:opacity-60 aria-[invalid=true]:border-destructive";
export const dateText = (date: string) =>
  new Date(`${date}T12:00:00`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
export const money = (n: number) => `৳${n.toLocaleString("en-BD")}`;

export function Status({ children, good = false }: { children: ReactNode; good?: boolean }) {
  
  return (
    <span
      className={`inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium ${good ? "bg-secondary text-secondary-foreground" : "bg-accent text-accent-foreground"}`}
    >
      {good && <Check className="size-3" />}
      {children}
    </span>
  );
}

export function CropCard({ listing: l, children }: { listing: Listing; children: ReactNode }) {
  const { t} = useLanguage();
  const remaining = availableQty(l);
  return (
    <article className="flex min-w-0 flex-col overflow-hidden rounded-lg border bg-card">
      <div className="relative">
        <img
          src={l.image}
          alt={t(l.crop)}
          loading="lazy"
          className="aspect-16/10 w-full object-cover"
        />
        <span className="absolute left-3 top-3 rounded bg-card px-2.5 py-1 text-xs font-medium">
          {t(l.category)}
        </span>
        {l.members.length > 0 && (
          <span className="absolute bottom-3 left-3 flex items-center gap-1.5 rounded bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground">
            <Users className="size-3.5" />
            {t(l.members.length)}
            {t("farms · Group lot")}
          </span>
        )}
      </div>
      <div className="flex flex-1 flex-col gap-3 p-4">
        <div>
          <h3 className="font-display text-xl font-semibold">{t(l.crop)}</h3>
          <p className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
            <Sprout className="size-3.5 shrink-0" />
            {t(personName(l.farmerId))}
            {t("· ")}
            {displayId(l.farmerId)}
          </p>
        </div>
        <div className="flex items-center justify-between gap-2">
          <p className="text-xl font-semibold text-primary">
            {t(money(l.price))}
            <span className="text-xs font-normal text-muted-foreground">
              {t("/ ")}
              {t(l.unit)}
            </span>
          </p>
          <p className="text-sm font-medium">
            {t(remaining.toLocaleString())} {t(l.unit)}
            {t(" available")}
          </p>
        </div>
        <div className="flex flex-wrap gap-x-3 gap-y-1 border-y py-2 text-xs text-muted-foreground">
          <span className="flex items-center gap-1">
            <MapPin className="size-3.5" />
            {t(l.location)}
          </span>
          <span className="flex items-center gap-1">
            <CalendarDays className="size-3.5" />
            {t(dateText(l.harvest))}
          </span>
        </div>
        <p className="text-sm leading-relaxed text-muted-foreground">{t(l.description)}</p>
        {l.members.length > 0 && (
          <div className="space-y-1 text-xs">
            {l.members.map((m) => (
              <p key={m.id} className="flex justify-between gap-2">
                <span>
                  {t(personName(m.id))} <span className="text-muted-foreground">{displayId(m.id)}</span>
                </span>
                <b className="shrink-0">
                  {t(m.qty.toLocaleString())} {t(l.unit)}
                </b>
              </p>
            ))}
          </div>
        )}
        <div className="mt-auto space-y-3">{children}</div>
      </div>
    </article>
  );
}

export function Thread({
  listing: l,
  me,
  update,
}: {
  listing: Listing;
  me: Person;
  update: UpdateFn;
}) {
  const { t} = useLanguage();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  function send(e: FormEvent) {
    e.preventDefault();
    if (!text.trim()) return;
    update(l.id, (x) => ({
      ...x,
      messages: [...x.messages, { from: me.name, role: me.role, text: text.trim() }],
    }));
    setText("");
  }
  return (
    <div className="border-t pt-2">
      <Button
        variant="ghost"
        size="sm"
        className="w-full justify-start px-0 text-muted-foreground"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
      >
        <MessageCircle />
        {t("Discussion · ")}
        {t(l.messages.length)}
      </Button>
      {open && (
        <div className="space-y-2 pt-2">
          <div className="max-h-48 space-y-2 overflow-y-auto">
            {l.messages.map((m, i) => (
              <div key={i} className="rounded bg-muted p-2 text-xs leading-relaxed">
                <b>{t(m.from)}</b>
                <p>
                  {t(m.text)}
                  {t(m.price ? ` · ${money(m.price)}` : "")}
                </p>
              </div>
            ))}
            {l.messages.length === 0 && (
              <p className="text-xs text-muted-foreground">{t("No replies yet.")}</p>
            )}
          </div>
          <form onSubmit={send} className="flex gap-2">
            <input
              aria-label={t(`Reply about ${l.crop}`)}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={t("Write a reply…")}
              className={field}
            />
            <Button type="submit" size="icon" title={t("Send reply")} aria-label={t("Send reply")}>
              <Send />
            </Button>
          </form>
        </div>
      )}
    </div>
  );
}

export function GroupFields({
  role,
  me,
  members,
  setMembers,
  unit,
}: {
  role: Role;
  me: Person;
  members: Member[];
  setMembers: (members: Member[]) => void;
  unit: string;
}) {
  const { t} = useLanguage();
  const selected = members.map((m) => m.id);
  return (
    <fieldset className="space-y-2 border-t pt-3">
      <legend className="text-xs font-semibold">
        {t("Group members · ")}
        {t(members.length)}
        {t("/3")}
      </legend>
      {people
        .filter((p) => p.role === role)
        .map((p) => {
          const active = selected.includes(p.id);
          return (
            <div key={p.id} className="grid grid-cols-[minmax(0,1fr)_5rem] items-center gap-2">
              <label className="flex min-w-0 items-start gap-2 text-xs">
                <input
                  type="checkbox"
                  className="mt-0.5 accent-primary"
                  checked={active}
                  disabled={p.id === me.id || (!active && members.length >= 3)}
                  onChange={(e) =>
                    setMembers(
                      e.target.checked
                        ? [...members, { id: p.id, qty: 0 }]
                        : members.filter((m) => m.id !== p.id),
                    )
                  }
                />
                <span>
                  {t(p.name)}
                  <span className="block text-muted-foreground">
                    {displayId(p.id)}
                    {t(p.id === me.id ? " · You" : "")}
                  </span>
                </span>
              </label>
              {active && (
                <label className="text-xs text-muted-foreground">
                  <span className="sr-only">
                    {p.id}
                    {t("share in ")}
                    {t(unit)}
                  </span>
                  <input
                    required
                    type="number"
                    min="0.01"
                    step="any"
                    aria-label={t(`${p.id} share in ${unit}`)}
                    value={members.find((m) => m.id === p.id)?.qty || ""}
                    onChange={(e) =>
                      setMembers(
                        members.map((m) =>
                          m.id === p.id ? { ...m, qty: Number(e.target.value) } : m,
                        ),
                      )
                    }
                    className={`${field} px-2`}
                    placeholder={t(unit)}
                  />
                </label>
              )}
            </div>
          );
        })}
      <p className="flex justify-between border-t pt-2 text-sm font-medium">
        <span>{t("Combined quantity")}</span>
        <span>
          {t(members.reduce((sum, m) => sum + m.qty, 0).toLocaleString())} {t(unit)}
        </span>
      </p>
    </fieldset>
  );
}

export function ApprovalButtons({
  onAccept,
  onReject,
  disabled = false,
  acceptText = "Accept offer",
}: {
  onAccept: () => void;
  onReject: () => void;
  disabled?: boolean;
  acceptText?: string;
}) {
  const { t} = useLanguage();
  return (
    <div className="flex flex-wrap gap-2">
      <Button size="sm" disabled={disabled} onClick={onAccept}>
        <Check />
        {t(acceptText)}
      </Button>
      <Button size="sm" variant="outline" onClick={onReject}>
        <X />
        {t("Decline")}
      </Button>
    </div>
  );
}

export function PostCrop({ me, add }: { me: Person; add: (l: Listing) => void }) {
  const { t} = useLanguage();
  const [form, setForm] = useState({
    crop: "",
    category: "Vegetable",
    qty: "",
    unit: "kg",
    price: "",
    harvest: "",
    location: me.location,
    description: "",
  });
  const [image, setImage] = useState("");
  const [fileName, setFileName] = useState("");
  const [group, setGroup] = useState(false);
  const [members, setMembers] = useState<Member[]>([{ id: me.id, qty: 0 }]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [upazila, setUpazila] = useState("");
  const [union, setUnion] = useState("");
  const [village, setVillage] = useState("");
  const district = geography.districts.find(
    (d) =>
      normalizedDistrict(d.name) === normalizedDistrict(form.location) || d.bn === form.location,
  );
  const localAreas = geography.upazilas.filter((u) => u.district === district?.id);
  const local = localAreas.find((u) => u.bn === upazila);
  const unionAreas = geography.unions.filter((u) => u.upazila === local?.code);
  const set = (key: keyof typeof form, value: string) => setForm((f) => ({ ...f, [key]: value }));
  function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    const qty = group ? members.reduce((sum, m) => sum + m.qty, 0) : Number(form.qty);
    if (!image) {
      setError("Choose a product photo first.");
      return;
    }
    if (!validMembers(group ? members : [], "farmer", me.id, qty)) {
      setError("Choose two or three farmers and enter each farm’s quantity.");
      return;
    }
    if (
      !Number.isFinite(qty) ||
      qty <= 0 ||
      !Number.isFinite(Number(form.price)) ||
      Number(form.price) <= 0
    ) {
      setError("Enter a positive quantity and price.");
      return;
    }
    add({
      id: crypto.randomUUID(),
      crop: form.crop.trim(),
      category: form.category,
      farmerId: me.id,
      location: form.location,
      ...(upazila ? { upazila } : {}),
      ...(union ? { union } : {}),
      ...(village.trim() ? { village: village.trim() } : {}),
      qty,
      unit: form.unit,
      price: Number(form.price),
      harvest: form.harvest,
      description: form.description,
      image,
      members: group ? members : [],
      messages: [],
      offers: [],
      samples: [],
    });
    setNotice(`${form.crop} listed successfully.`);
    setForm({ ...form, crop: "", qty: "", price: "", harvest: "", description: "" });
    setImage("");
    setFileName("");
    setMembers([{ id: me.id, qty: 0 }]);
  }
  return (
    <form onSubmit={submit} className="space-y-4">
      <h2 className="font-display text-2xl font-semibold">{t("Post your harvest")}</h2>
      <div className="flex gap-1 rounded-md bg-muted p-1">
        <Button
          type="button"
          className="flex-1"
          variant={!group ? "default" : "ghost"}
          onClick={() => setGroup(false)}
        >
          <Sprout />
          {t("My farm")}
        </Button>
        <Button
          type="button"
          className="flex-1"
          variant={group ? "default" : "ghost"}
          onClick={() => setGroup(true)}
        >
          <Users />
          {t("Group selling")}
        </Button>
      </div>
      <label className="block text-xs font-medium">
        {t("Product name")}
        <input
          required
          value={form.crop}
          onChange={(e) => set("crop", e.target.value)}
          placeholder={t("e.g. Fresh potatoes")}
          className={`${field} mt-1`}
        />
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className="text-xs font-medium">
          {t("Category")}
          <select
            value={form.category}
            onChange={(e) => set("category", e.target.value)}
            className={`${field} mt-1`}
          >
            {["Vegetable", "Fruit", "Grain", "Other"].map((c) => (
              <option key={c} value={c}>
                {t(c)}
              </option>
            ))}
          </select>
        </label>
        <label className="text-xs font-medium">
          {t("Unit")}
          <select
            value={form.unit}
            onChange={(e) => set("unit", e.target.value)}
            className={`${field} mt-1`}
          >
            {["kg", "maund", "ton", "piece"].map((c) => (
              <option key={c}>{t(c)}</option>
            ))}
          </select>
        </label>
      </div>
      {group ? (
        <GroupFields
          role="farmer"
          me={me}
          members={members}
          setMembers={setMembers}
          unit={form.unit}
        />
      ) : (
        <label className="block text-xs font-medium">
          {t("Available quantity (")}
          {t(form.unit)}
          {t(")")}
          <input
            required
            type="number"
            min="0.01"
            step="any"
            value={form.qty}
            onChange={(e) => set("qty", e.target.value)}
            className={`${field} mt-1`}
          />
        </label>
      )}
      <div className="grid grid-cols-2 gap-3">
        <label className="text-xs font-medium">
          {t("Price (৳/")}
          {t(form.unit)}
          {t(")")}
          <input
            required
            type="number"
            min="0.01"
            step="any"
            value={form.price}
            onChange={(e) => set("price", e.target.value)}
            className={`${field} mt-1`}
          />
        </label>
        <label className="text-xs font-medium">
          {t("Harvest date")}
          <input
            required
            type="date"
            value={form.harvest}
            onChange={(e) => set("harvest", e.target.value)}
            className={`${field} mt-1`}
          />
        </label>
      </div>
      <label className="block text-xs font-medium">
        {t("District")}
        <input
          required
          value={form.location}
          onChange={(e) => {
            set("location", e.target.value);
            setUpazila("");
            setUnion("");
            setVillage("");
          }}
          className={`${field} mt-1`}
        />
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className="text-xs font-medium">
          {t("উপজেলা (ঐচ্ছিক)")}
          <select
            aria-label={t("Post upazila")}
            disabled={!district}
            value={upazila}
            onChange={(e) => {
              setUpazila(e.target.value);
              setUnion("");
            }}
            className={`${field} mt-1`}
          >
            <option value="">{t("নির্বাচন করুন")}</option>
            {localAreas.map((u) => (
              <option key={u.id} value={u.bn}>
                {t(u.bn)}
              </option>
            ))}
          </select>
        </label>
        <label className="text-xs font-medium">
          {t("ইউনিয়ন (ঐচ্ছিক)")}
          <select
            aria-label={t("Post union")}
            disabled={!local}
            value={union}
            onChange={(e) => setUnion(e.target.value)}
            className={`${field} mt-1`}
          >
            <option value="">{t("নির্বাচন করুন")}</option>
            {unionAreas.map((u) => (
              <option key={u.id} value={u.bn}>
                {t(u.bn)}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className="block text-xs font-medium">
        {t("গ্রাম (ঐচ্ছিক)")}
        <input
          aria-label={t("Post village")}
          value={village}
          onChange={(e) => setVillage(e.target.value)}
          className={`${field} mt-1`}
        />
      </label>
      <label className="block text-xs font-medium">
        {t("Crop details")}
        <textarea
          rows={3}
          value={form.description}
          onChange={(e) => set("description", e.target.value)}
          placeholder={t("Variety, quality, packing…")}
          className={`${field} mt-1`}
        />
      </label>
      <label className="block cursor-pointer rounded-md border border-dashed border-primary/40 bg-secondary/30 p-4 text-center text-sm">
        <Upload className="mx-auto mb-2 size-6 text-primary" />
        <span className="block font-medium">{fileName || "Upload product photo"}</span>
        <input
          key={fileName || "empty"}
          type="file"
          accept="image/*"
          aria-label={t("Upload product photo")}
          className="mt-3 block w-full min-w-0 text-xs file:mr-2 file:rounded file:border-0 file:bg-secondary file:px-2 file:py-1 file:text-secondary-foreground"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (!file) return;
            if (!file.type.startsWith("image/")) {
              setError("Please choose an image file.");
              return;
            }
            const reader = new FileReader();
            reader.onload = () => {
              if (typeof reader.result === "string") {
                setImage(reader.result);
                setFileName(file.name);
                setError("");
              }
            };
            reader.onerror = () => setError("The photo could not be opened. Please try another.");
            reader.readAsDataURL(file);
          }}
        />
        {image && (
          <img
            src={image}
            alt={t("Product photo preview")}
            className="mt-3 aspect-16/10 w-full rounded object-cover"
          />
        )}
      </label>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {t(error)}
        </p>
      )}
      {notice && (
        <p role="status" className="text-sm text-primary">
          {t(notice)}
        </p>
      )}
      <Button type="submit" className="w-full">
        <Upload />
        {t(group ? "Publish group listing" : "Publish listing")}
      </Button>
    </form>
  );
}
