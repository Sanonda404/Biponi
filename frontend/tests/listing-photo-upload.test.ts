// Listing photo uploads in the farmer's "Add Listing Photos" step: choosing several photos,
// checking and removing them before upload, the six-photo limit, drag and drop, and the
// modal using the shared ListingImageUploader (no inline placeholder). Server-side render
// checks and pure rules (no browser); the upload transport itself is covered in
// listing-components.test.ts.
import "./support/tsx-hooks.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement as h, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";

const { LanguageProvider } = await import("../src/components/language-context.tsx");
const { ListingImageUploader } = await import("../src/components/listing/ListingImageUploader.tsx");
const photos = await import("../src/lib/listing-photos.ts");
const fx = await import("../src/lib/trade-fixtures.ts");
const { translate } = await import("../src/lib/language.ts");

const render = (element: ReactElement) => renderToStaticMarkup(h(MemoryRouter, null, h(LanguageProvider, null, element)));
const pending = () => new Promise<never>(() => {});
const idleApi = { list: pending, policy: pending, upload: pending, remove: pending, reorder: pending };
const file = (type: string, size = 200_000) => ({ type, size });

test("selection: several photos at once, in order, each checked", () => {
  const chosen = [file("image/jpeg"), file("image/png"), file("image/webp")];
  const plan = photos.planSelection(chosen, 6);
  assert.equal(plan.full, false);
  assert.deepEqual(plan.items.map((i) => i.problem), [null, null, null]);
  assert.deepEqual(plan.items.map((i) => i.file), chosen);
});

test("selection: the six-photo limit counts saved and waiting photos", () => {
  const seven = Array.from({ length: 7 }, () => file("image/jpeg"));
  const empty = photos.planSelection(seven, photos.freeSlots(6, 0, 0));
  assert.equal(empty.items.length, 6);
  assert.equal(empty.full, true);
  // 4 already saved, 1 waiting: one more fits.
  const some = photos.planSelection([file("image/jpeg"), file("image/png")], photos.freeSlots(6, 4, 1));
  assert.equal(some.items.length, 1);
  assert.equal(some.full, true);
  assert.equal(photos.planSelection([file("image/jpeg")], 0).full, true);
  assert.equal(photos.PHOTO_MESSAGES.full, "A listing can have at most 6 photos. Remove one first.");
});

test("selection: unsupported and oversized files get a clear message and take no slot", () => {
  const plan = photos.planSelection(
    [file("application/pdf"), file("video/mp4"), file("image/jpeg", 50 * 1024 * 1024), file("image/jpeg")],
    1,
  );
  assert.deepEqual(plan.items.map((i) => i.problem), [
    "Use a JPEG, PNG or WebP photo.",
    "Use a JPEG, PNG or WebP photo.",
    "Each photo can be at most 5 MB.",
    null,
  ]);
  assert.equal(plan.full, false);
  for (const message of ["Use a JPEG, PNG or WebP photo.", "Each photo can be at most 5 MB."]) {
    assert.notEqual(translate(message, "bn"), message);
  }
});

test("uploader: drop zone, add tile, remaining slots and type hint", () => {
  const html = render(
    h(ListingImageUploader, {
      listingId: fx.fixtureListing.listing_id,
      api: idleApi,
      initialPhotos: fx.fixturePhotos.items,
      initialPolicy: fx.fixtureUploadPolicy,
    }),
  );
  for (const text of ['data-testid="photo-uploader"', "Add photos", "or drag them here", "Photos left", "2 / 6",
    'type="file"', "multiple", "JPEG, PNG or WebP, up to 5 MB each."]) {
    assert.ok(html.includes(text), `missing ${text}`);
  }
  // nothing chosen yet: no upload button and no "uploading" status
  assert.ok(!html.includes("Upload 1 photo") && !html.includes("Uploading photos…"));
});

test("uploader: no add tile when the listing is full", () => {
  const html = render(
    h(ListingImageUploader, {
      listingId: "x",
      api: idleApi,
      initialPhotos: fx.fixturePhotos.items,
      initialPolicy: { ...fx.fixtureUploadPolicy, can_upload: false, remaining: 0,
        reason: "A listing can have at most 6 photos. Remove one first." },
    }),
  );
  assert.ok(html.includes("at most 6 photos") && !html.includes('type="file"') && !html.includes("or drag them here"));
});

test("modal: the photo step uses the shared uploader, not a placeholder", () => {
  const modal = readFileSync(new URL("../src/components/farmer/listings/CreateListingModal.tsx", import.meta.url), "utf8");
  assert.match(modal, /<ListingImageUploader/);
  assert.match(modal, /onChange=\{handlePhotosChanged\}/);
  assert.match(modal, /onActivityChange=\{setPhotoActivity\}/);
  assert.doesNotMatch(modal, /Photo upload is currently unavailable/);
  assert.doesNotMatch(modal, /handleFileChange|uploadListingPhoto\(/);
  // Done waits for uploads and for chosen photos that were not uploaded yet; videos stay.
  assert.match(modal, /disabled=\{photoActivity\.uploading \|\| photoActivity\.waiting > 0\}/);
  assert.match(modal, /<PostMediaSection kind="listing"/);
});

test("uploader: new messages have Bangla", () => {
  for (const text of ["Ready to upload", "Remove this photo", "Cancel this upload", "or drag them here",
    "Check the photos, remove any you do not want, then upload.", "Upload 1 photo",
    "Uploading photos… Keep this window open.", "Photos uploaded. They are saved on your listing."]) {
    const bn = translate(text, "bn");
    assert.notEqual(bn, text, text);
    assert.match(bn, /[ঀ-৿]/, text);
  }
  assert.match(translate("Upload 3 photos", "bn"), /৩/); // the count is shown in Bangla digits
});
