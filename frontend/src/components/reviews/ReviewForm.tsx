// Write or edit a review (Milestone 7): stars, the categories that fit this relationship,
// title, comment and up to three photos. Content is saved first; photos are then sent one by
// one through the Biponi backend (which checks the file and strips its metadata), each with
// its own progress. A photo that fails can be retried without sending the review again.
import { useEffect, useReducer, useRef, useState, type FormEvent } from "react";
import { ImagePlus, Loader2, RotateCcw, Trash2, X } from "lucide-react";
import { useLanguage } from "../language-context";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Progress } from "../ui/progress";
import { Textarea } from "../ui/textarea";
import { ActionError, SuccessNote } from "../trade/TradeBits";
import { cn } from "../../lib/utils";
import { preparePhoto, uploadName } from "../../lib/listing-photos";
import { reviewApi, uploadReviewPhoto } from "../../lib/review-api";
import {
  EMPTY_DRAFT,
  categoryLabel,
  createSubmitGuard,
  draftBody,
  draftFromReview,
  hasErrors,
  overallProgress,
  photoReducer,
  pickPhotos,
  setCategory,
  validateDraft,
  type DraftErrors,
  type PendingPhoto,
  type ReviewDraft,
} from "../../lib/review-format";
import { REVIEW_LIMITS, type Review, type ReviewCategory, type ReviewRole } from "../../lib/review-types";
import { CharacterCount } from "./ReviewDialogs";
import { StarInput } from "./StarRating";

export type ReviewFormTarget =
  | { kind: "create"; orderId: string; rateeRole: ReviewRole; jobId?: string | null; rateeName: string }
  | { kind: "edit"; review: Review };

type Phase = "editing" | "saving" | "uploading" | "done";

const SCORE_WORDS = ["", "Poor", "Fair", "Good", "Very good", "Excellent"];

export function ReviewForm({
  target,
  categories,
  onSaved,
  onCancel,
}: {
  target: ReviewFormTarget;
  categories: readonly ReviewCategory[];
  onSaved: (review: Review) => void;
  onCancel?: () => void;
}) {
  const { t } = useLanguage();
  const editing = target.kind === "edit";
  const [draft, setDraft] = useState<ReviewDraft>(() => (editing ? draftFromReview(target.review) : EMPTY_DRAFT));
  const [errors, setErrors] = useState<DraftErrors>({});
  const [phase, setPhase] = useState<Phase>("editing");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [saved, setSaved] = useState<Review | null>(editing ? target.review : null);
  const [pending, dispatch] = useReducer(photoReducer, [] as PendingPhoto[]);
  const [removing, setRemoving] = useState<string | null>(null);
  const files = useRef(new Map<string, File>());
  const previews = useRef(new Map<string, string>());
  const guard = useRef(createSubmitGuard());
  const input = useRef<HTMLInputElement>(null);

  // Free the photo previews when the form goes away.
  useEffect(() => {
    const urls = previews.current;
    return () => urls.forEach((url) => URL.revokeObjectURL(url));
  }, []);

  const existing = saved?.photos ?? [];
  const waiting = pending.filter((p) => p.status !== "done");
  const busy = phase === "saving" || phase === "uploading";
  const created = target.kind === "create" && saved !== null;
  const name = target.kind === "create" ? target.rateeName : target.review.reviewee.full_name;

  function choose(list: FileList | null) {
    if (!list?.length) return;
    const { accepted, errors: problems } = pickPhotos([...list], existing.length + waiting.length);
    setError(problems.length ? problems.join(" ") : null);
    const added: PendingPhoto[] = accepted.map((file) => {
      const key = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      files.current.set(key, file);
      previews.current.set(key, URL.createObjectURL(file));
      return { key, name: file.name, size: file.size, status: "waiting", progress: 0, error: null };
    });
    if (added.length) dispatch({ type: "add", photos: added });
    if (input.current) input.current.value = "";
  }

  function discard(key: string) {
    const url = previews.current.get(key);
    if (url) URL.revokeObjectURL(url);
    previews.current.delete(key);
    files.current.delete(key);
    dispatch({ type: "remove", key });
  }

  async function removeSaved(mediaId: string) {
    if (!saved) return;
    setRemoving(mediaId);
    setError(null);
    try {
      setSaved(await reviewApi.removePhoto(saved.review_id, mediaId));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong");
    } finally {
      setRemoving(null);
    }
  }

  /** Send the photos still waiting (or failed); returns the review after the last success. */
  async function uploadAll(review: Review, photos: PendingPhoto[]): Promise<{ review: Review; failed: number }> {
    let latest = review;
    let failed = 0;
    for (const photo of photos) {
      const file = files.current.get(photo.key);
      if (!file) continue;
      dispatch({ type: "start", key: photo.key });
      try {
        const blob = await preparePhoto(file);
        latest = await uploadReviewPhoto(latest.review_id, blob, uploadName(blob.type), {
          onProgress: (progress) => dispatch({ type: "progress", key: photo.key, progress }),
        });
        dispatch({ type: "done", key: photo.key });
      } catch (e) {
        failed += 1;
        dispatch({ type: "failed", key: photo.key, error: e instanceof Error ? e.message : "Upload failed." });
      }
    }
    return { review: latest, failed };
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const problems = validateDraft(draft, categories);
    setErrors(problems);
    if (hasErrors(problems)) {
      setError("Check the highlighted fields.");
      return;
    }
    setError(null);
    setNotice(null);
    await guard.current.run(async () => {
      setPhase("saving");
      let review = saved;
      try {
        const body = draftBody(draft, categories);
        if (target.kind === "create" && !saved) {
          // first submission: create the review
          review = await reviewApi.create({
            ...body,
            order_id: target.orderId,
            ratee_role: target.rateeRole,
            ...(target.jobId ? { job_id: target.jobId } : {}),
          });
        } else if (review && target.kind === "edit") {
          review = await reviewApi.edit(review.review_id, body);
        }
        // (created earlier in this form: only the remaining photos are sent)
      } catch (e) {
        setPhase("editing");
        setError(e instanceof Error ? e.message : "Something went wrong");
        return;
      }
      if (!review) return;
      setSaved(review);
      const toSend = pending.filter((p) => p.status !== "done");
      if (toSend.length) {
        setPhase("uploading");
        const result = await uploadAll(review, toSend);
        review = result.review;
        setSaved(review);
        if (result.failed) {
          setPhase("editing");
          setError(
            result.failed === 1
              ? "Your review was saved, but 1 photo could not be uploaded. Try it again or remove it."
              : `Your review was saved, but ${result.failed} photos could not be uploaded. Try them again or remove them.`,
          );
          return;
        }
      }
      setPhase("done");
      setNotice(editing ? "Your changes were saved." : "Thank you! Your review was published.");
      onSaved(review);
    });
  }

  if (phase === "done") {
    return (
      <div className="space-y-4">
        <SuccessNote message={notice} />
        {onCancel && (
          <div className="flex justify-end">
            <Button onClick={onCancel}>{t("Close")}</Button>
          </div>
        )}
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="space-y-5" noValidate aria-busy={busy}>
      <section className="space-y-1.5">
        <h3 id="score-label" className="text-sm font-medium">
          {t("Your rating")} <span className="text-destructive">*</span>
        </h3>
        <div className="flex flex-wrap items-center gap-3">
          <StarInput
            value={draft.score}
            onChange={(score) => setDraft({ ...draft, score })}
            label={`${t("Your rating")}: ${name}`}
            invalid={!!errors.score}
            describedBy={errors.score ? "score-error" : undefined}
            disabled={busy || created}
          />
          {draft.score > 0 && <span className="text-sm font-medium text-muted-foreground">{t(SCORE_WORDS[draft.score])}</span>}
        </div>
        {errors.score && (
          <p id="score-error" className="text-xs text-destructive">
            {t(errors.score)}
          </p>
        )}
      </section>

      {categories.length > 0 && (
        <section className="space-y-2">
          <h3 className="text-sm font-medium">
            {t("Rate the details")} <span className="font-normal text-muted-foreground">({t("optional")})</span>
          </h3>
          <div className="grid gap-x-6 gap-y-1 sm:grid-cols-2">
            {categories.map((category) => (
              <div key={category} className="flex flex-wrap items-center justify-between gap-x-3">
                <span className="text-sm">{t(categoryLabel(category))}</span>
                <StarInput
                  value={draft.categories[category] ?? 0}
                  onChange={(score) => setDraft(setCategory(draft, category, score))}
                  label={categoryLabel(category)}
                  size="md"
                  disabled={busy || created}
                />
              </div>
            ))}
          </div>
          {errors.categories && <p className="text-xs text-destructive">{t(errors.categories)}</p>}
        </section>
      )}

      <label className="block space-y-1.5 text-sm font-medium">
        <span>
          {t("Title")} <span className="font-normal text-muted-foreground">({t("optional")})</span>
        </span>
        <Input
          value={draft.title}
          onChange={(e) => setDraft({ ...draft, title: e.target.value })}
          maxLength={REVIEW_LIMITS.title * 2}
          placeholder={t("Sum up your experience")}
          aria-invalid={!!errors.title || undefined}
          aria-describedby="title-count"
          disabled={busy || created}
        />
        <CharacterCount id="title-count" text={draft.title} max={REVIEW_LIMITS.title} />
      </label>

      <label className="block space-y-1.5 text-sm font-medium">
        <span>
          {t("Your review")} <span className="font-normal text-muted-foreground">({t("optional")})</span>
        </span>
        <Textarea
          value={draft.comment}
          onChange={(e) => setDraft({ ...draft, comment: e.target.value })}
          rows={5}
          maxLength={REVIEW_LIMITS.comment * 2}
          placeholder={t("What went well? What could be better?")}
          aria-invalid={!!errors.comment || undefined}
          aria-describedby="comment-count"
          disabled={busy || created}
        />
        <CharacterCount id="comment-count" text={draft.comment} max={REVIEW_LIMITS.comment} />
      </label>

      <section className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-medium">
            {t("Photos")}{" "}
            <span className="font-normal text-muted-foreground">
              ({t(`${existing.length + waiting.length}/${REVIEW_LIMITS.photos}`)})
            </span>
          </h3>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy || existing.length + waiting.length >= REVIEW_LIMITS.photos}
            onClick={() => input.current?.click()}
          >
            <ImagePlus />
            {t("Add photos")}
          </Button>
          <input
            ref={input}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            multiple
            className="sr-only"
            tabIndex={-1}
            aria-hidden
            onChange={(e) => choose(e.target.files)}
          />
        </div>
        <p className="text-xs text-muted-foreground">{t("JPEG, PNG or WebP, up to 5 MB each, at most 3 photos.")}</p>
        {(existing.length > 0 || pending.length > 0) && (
          <ul className="grid grid-cols-3 gap-2 sm:max-w-md">
            {existing.map((photo) => (
              <li key={photo.media_id} className="relative overflow-hidden rounded-md border">
                <img src={photo.url} alt="" className="aspect-square w-full object-cover" />
                {(editing || created) && (
                  <button
                    type="button"
                    onClick={() => removeSaved(photo.media_id)}
                    disabled={busy || removing !== null}
                    className="absolute right-1 top-1 rounded-full bg-background/90 p-1 shadow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    aria-label={t("Remove photo")}
                  >
                    {removing === photo.media_id ? <Loader2 className="size-4 animate-spin" /> : <Trash2 className="size-4" />}
                  </button>
                )}
              </li>
            ))}
            {pending
              .filter((p) => p.status !== "done")
              .map((photo) => (
                <li key={photo.key} className="relative overflow-hidden rounded-md border">
                  <img src={previews.current.get(photo.key)} alt="" className="aspect-square w-full object-cover" />
                  {photo.status === "waiting" && (
                    <button
                      type="button"
                      onClick={() => discard(photo.key)}
                      disabled={busy}
                      className="absolute right-1 top-1 rounded-full bg-background/90 p-1 shadow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      aria-label={t("Remove photo")}
                    >
                      <X className="size-4" />
                    </button>
                  )}
                  {photo.status === "uploading" && (
                    <div className="absolute inset-x-1 bottom-1 rounded bg-background/90 p-1">
                      <Progress value={Math.round(photo.progress * 100)} aria-label={t("Uploading photo")} />
                    </div>
                  )}
                  {photo.status === "failed" && (
                    <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-background/85 p-1 text-center text-[11px] text-destructive">
                      <span className="line-clamp-2">{t(photo.error ?? "Upload failed.")}</span>
                      <span className="flex gap-1">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-7 px-2"
                          disabled={busy}
                          onClick={async () => {
                            if (!saved) return;
                            await guard.current.run(async () => {
                              setPhase("uploading");
                              const result = await uploadAll(saved, [photo]);
                              setSaved(result.review);
                              setPhase("editing");
                              if (!result.failed) setError(null);
                            });
                          }}
                          aria-label={t("Try this photo again")}
                        >
                          <RotateCcw className="size-3.5" />
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-7 px-2"
                          disabled={busy}
                          onClick={() => discard(photo.key)}
                          aria-label={t("Remove photo")}
                        >
                          <X className="size-3.5" />
                        </Button>
                      </span>
                    </div>
                  )}
                </li>
              ))}
          </ul>
        )}
        {phase === "uploading" && (
          <div role="status" className="space-y-1 text-xs text-muted-foreground">
            <span>{t("Uploading photos…")}</span>
            <Progress value={Math.round(overallProgress(pending) * 100)} aria-label={t("Uploading photos…")} />
          </div>
        )}
      </section>

      <ActionError message={error} />

      <div className={cn("flex flex-wrap justify-end gap-2 border-t pt-4")}>
        {onCancel && (
          <Button type="button" variant="ghost" onClick={onCancel} disabled={busy}>
            {t(created ? "Close" : "Cancel")}
          </Button>
        )}
        {created && waiting.length === 0 ? (
          <Button type="button" onClick={() => saved && onSaved(saved)}>
            {t("Done")}
          </Button>
        ) : (
          <Button type="submit" disabled={busy}>
            {busy && <Loader2 className="animate-spin" />}
            {t(
              phase === "saving"
                ? "Saving…"
                : phase === "uploading"
                  ? "Uploading photos…"
                  : created
                    ? "Upload photos"
                    : editing
                      ? "Save changes"
                      : "Publish review",
            )}
          </Button>
        )}
      </div>
    </form>
  );
}
