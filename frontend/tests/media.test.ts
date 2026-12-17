// Photos, videos and voice messages (migration 013), the confirmation fee and the tracking title:
// pure helpers, the upload transport (a fake XMLHttpRequest), translations and server-rendered
// components. Run with `npm test`. No browser: this does not prove recording or playback works
// on a phone, only what each state shows and how failures are reported.
import "./support/tsx-hooks.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement as h, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import type { XhrLike } from "../src/lib/listing-photos.ts";
import type { Message } from "../src/lib/trade-types.ts";
import type { MediaItem } from "../src/lib/media-api.ts";

const rules = await import("../src/lib/media-rules.ts");
const { uploadMedia, mediaSrc, MEDIA_MESSAGES } = await import("../src/lib/media-api.ts");
const { ApiError } = await import("../src/lib/api.ts");
const { translate } = await import("../src/lib/language.ts");
const { TRACKING_TITLE } = await import("../src/lib/tracking-format.ts");
const { normaliseAgentPhone, validateAgentForm } = await import("../src/lib/admin-api.ts");
const { LanguageProvider } = await import("../src/components/language-context.tsx");
const { MessageItem } = await import("../src/components/trade/ChatPanel.tsx");
const { MediaGallery, VoicePlayer } = await import("../src/components/media/MediaViewer.tsx");
const { MediaPicker } = await import("../src/components/media/MediaPicker.tsx");

const render = (element: ReactElement) =>
  renderToStaticMarkup(h(MemoryRouter, null, h(LanguageProvider, null, element)));

// ---------------------------------------------------------------------------------------------
// choosing files
// ---------------------------------------------------------------------------------------------
test("classifyFile: by type, then by extension; anything else is refused", () => {
  assert.equal(rules.classifyFile({ type: "image/jpeg" }), "image");
  assert.equal(rules.classifyFile({ type: "image/heic" }), "image");
  assert.equal(rules.classifyFile({ type: "video/quicktime" }), "video");
  assert.equal(rules.classifyFile({ type: "", name: "clip.MP4" }), "video");
  assert.equal(rules.classifyFile({ type: "", name: "photo.jpeg" }), "image");
  assert.equal(rules.classifyFile({ type: "application/x-msdownload", name: "setup.exe" }), null);
  assert.equal(rules.classifyFile({ type: "text/html", name: "page.html" }), null);
  assert.equal(rules.classifyFile({ type: "image/svg+xml", name: "logo.svg" }), "image"); // converted on the device; the server re-checks the bytes
});

test("checkPick: size and count limits, and photos refused where a post takes videos only", () => {
  const base = { ...rules.DEFAULT_RULES, photos_left: 2, videos_left: 1 };
  const none = { photos: 0, videos: 0 };
  assert.deepEqual(rules.checkPick({ type: "image/png", size: 1000 }, base, none), { kind: "image", error: null });
  assert.equal(rules.checkPick({ type: "image/png", size: 1000 }, base, { photos: 2, videos: 0 }).error, "You can add at most 2 photos.");
  assert.equal(rules.checkPick({ type: "image/png", size: 26 * 1024 * 1024 }, base, none).error, rules.MEDIA_TEXT.photoTooBig);
  assert.equal(rules.checkPick({ type: "video/mp4", size: 51 * 1024 * 1024 }, base, none).error, "Each video can be at most 50 MB.");
  assert.equal(rules.checkPick({ type: "video/mp4", size: 1000 }, base, { photos: 0, videos: 1 }).error, "You can add at most 1 videos.");
  assert.equal(rules.checkPick({ type: "image/png", size: 1000 }, { ...base, accepts_images: false }, none).error, rules.MEDIA_TEXT.noPhotos);
  assert.equal(rules.checkPick({ type: "application/pdf", size: 10, name: "a.pdf" }, base, none).error, rules.MEDIA_TEXT.notMedia);
});

test("durations, sizes and limits read naturally", () => {
  assert.equal(rules.formatDuration(0), "0:00");
  assert.equal(rules.formatDuration(65.9), "1:05");
  assert.equal(rules.formatDuration(null), "0:00");
  assert.equal(rules.formatDuration(Number.NaN), "0:00");
  assert.equal(rules.formatDuration(-3), "0:00");
  assert.equal(rules.limitText(180), "3 minutes");
  assert.equal(rules.limitText(60), "1 minute");
  assert.equal(rules.limitText(45), "45 seconds");
  assert.match(rules.formatSize(1_200_000), /MB/);
});

// ---------------------------------------------------------------------------------------------
// voice recording
// ---------------------------------------------------------------------------------------------
test("voice: refused permission, missing microphone and unsupported browsers get clear messages", () => {
  assert.equal(rules.microphoneError({ name: "NotAllowedError" }), rules.VOICE_TEXT.denied);
  assert.equal(rules.microphoneError({ name: "PermissionDeniedError" }), rules.VOICE_TEXT.denied);
  assert.equal(rules.microphoneError({ name: "NotFoundError" }), rules.VOICE_TEXT.noMic);
  assert.equal(rules.microphoneError({ name: "NotReadableError" }), rules.VOICE_TEXT.busy);
  assert.equal(rules.microphoneError(new Error("boom")), rules.VOICE_TEXT.failed);
  assert.equal(rules.microphoneError("nonsense"), rules.VOICE_TEXT.failed);
  assert.equal(rules.recordingSupport({ isSecureContext: false, hasGetUserMedia: true, hasMediaRecorder: true }), rules.VOICE_TEXT.insecure);
  assert.equal(rules.recordingSupport({ isSecureContext: true, hasGetUserMedia: true, hasMediaRecorder: false }), rules.VOICE_TEXT.unsupported);
  assert.equal(rules.recordingSupport({ isSecureContext: true, hasGetUserMedia: false, hasMediaRecorder: true }), rules.VOICE_TEXT.unsupported);
  assert.equal(rules.recordingSupport({ isSecureContext: true, hasGetUserMedia: true, hasMediaRecorder: true }), null);
});

test("voice: the best format the browser records is chosen, and named for the server", () => {
  assert.equal(rules.pickRecorderType(undefined), null);
  assert.equal(rules.pickRecorderType(() => false), null);
  assert.equal(rules.pickRecorderType((t) => t === "audio/mp4"), "audio/mp4"); // Safari
  assert.equal(rules.pickRecorderType(() => true), "audio/webm;codecs=opus");
  assert.equal(rules.pickRecorderType(() => { throw new Error("old browser"); }), null);
  assert.equal(rules.audioFileName("audio/webm;codecs=opus"), "voice.webm");
  assert.equal(rules.audioFileName("audio/ogg;codecs=opus"), "voice.ogg");
  assert.equal(rules.audioFileName("audio/mp4"), "voice.m4a");
});

test("client message ids are UUIDs and never repeat", () => {
  const ids = new Set(Array.from({ length: 50 }, () => rules.newClientId()));
  assert.equal(ids.size, 50);
  for (const id of ids) assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});

// ---------------------------------------------------------------------------------------------
// uploads (fake XMLHttpRequest)
// ---------------------------------------------------------------------------------------------
class FakeXhr implements XhrLike {
  status = 0;
  responseText = "";
  upload: XhrLike["upload"] = { onprogress: null };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  url = "";
  headers: Record<string, string> = {};
  body: FormData | null = null;
  aborted = false;
  open(_method: string, url: string) {
    this.url = url;
  }
  setRequestHeader(name: string, value: string) {
    this.headers[name] = value;
  }
  send(body: FormData) {
    this.body = body;
  }
  abort() {
    this.aborted = true;
    this.onabort?.();
  }
  respond(status: number, payload: unknown) {
    this.status = status;
    this.responseText = JSON.stringify(payload);
    this.onload?.();
  }
}

function startUpload(options: Parameters<typeof uploadMedia>[2] = {}) {
  const xhr = new FakeXhr();
  const promise = uploadMedia<{ ok: boolean }>(
    "/api/negotiations/t1/messages/media?kind=audio",
    { file: new Blob(["x"], { type: "audio/webm" }), fileName: "voice.webm", duration: 4.256, fields: { caption: "hi" } },
    options,
    { origin: "https://api.example", token: async () => "token-1", makeXhr: () => xhr },
  );
  return { xhr, promise };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

test("upload: one multipart POST with the token, progress and the form fields", async () => {
  const progress: number[] = [];
  const { xhr, promise } = startUpload({ onProgress: (p) => progress.push(p) });
  await tick();
  assert.equal(xhr.url, "https://api.example/api/negotiations/t1/messages/media?kind=audio");
  assert.equal(xhr.headers.Authorization, "Bearer token-1");
  assert.equal(xhr.body?.get("duration"), "4.26");
  assert.equal(xhr.body?.get("caption"), "hi");
  assert.ok(xhr.body?.get("file") instanceof Blob);
  xhr.upload.onprogress?.({ loaded: 50, total: 100, lengthComputable: true });
  xhr.respond(201, { ok: true });
  assert.deepEqual(await promise, { ok: true });
  assert.deepEqual(progress, [0.5, 1]);
});

test("upload: a server refusal becomes an ApiError with the server's message", async () => {
  const { xhr, promise } = startUpload();
  await tick();
  xhr.respond(413, { detail: "This file is larger than allowed." });
  await assert.rejects(promise, (error: unknown) => error instanceof ApiError && error.status === 413
    && error.message === "This file is larger than allowed.");
});

test("upload: cancelling aborts the request; a lost connection says so", async () => {
  const controller = new AbortController();
  const { xhr, promise } = startUpload({ signal: controller.signal });
  await tick();
  controller.abort();
  assert.equal(xhr.aborted, true);
  await assert.rejects(promise, (error: unknown) => error instanceof DOMException && error.name === "AbortError");

  const second = startUpload();
  await tick();
  second.xhr.onerror?.();
  await assert.rejects(second.promise, (error: unknown) => error instanceof ApiError && error.message === MEDIA_MESSAGES.network);

  const already = new AbortController();
  already.abort();
  await assert.rejects(startUpload({ signal: already.signal }).promise, (e: unknown) => e instanceof DOMException);
});

test("mediaSrc: signed API paths become full URLs; nothing else is invented", () => {
  assert.equal(mediaSrc(null), undefined);
  assert.equal(mediaSrc("https://cdn.example/a.jpg"), "https://cdn.example/a.jpg");
});

// ---------------------------------------------------------------------------------------------
// chat bubbles
// ---------------------------------------------------------------------------------------------
const asset = (kind: MediaItem["kind"], extra: Partial<MediaItem> = {}): MediaItem => ({
  asset_id: `a-${kind}`,
  kind,
  mime_type: kind === "image" ? "image/jpeg" : kind === "video" ? "video/mp4" : "audio/webm",
  size_bytes: 1234,
  duration_seconds: kind === "image" ? null : 75,
  url: `https://cdn.example/${kind}`,
  poster_url: kind === "video" ? "https://cdn.example/poster" : null,
  download_url: `https://cdn.example/${kind}?download=1`,
  position: null,
  created_at: "2026-12-17T10:00:00+06:00",
  can_delete: false,
  ...extra,
});

const message = (over: Partial<Message>): Message => ({
  message_id: "m-1",
  sender: "me",
  message_type: "text",
  body: null,
  event: null,
  offer_id: null,
  sent_at: "2026-12-17T10:00:00+06:00",
  read_at: null,
  ...over,
});

test("chat: photo, video and voice bubbles show the right player and a caption", () => {
  const photo = render(h(MessageItem, { message: message({ message_type: "image", media: asset("image"), body: "Fresh today" }), myRole: "buyer" }));
  assert.match(photo, /<img[^>]+src="https:\/\/cdn.example\/image"/);
  assert.match(photo, /Fresh today/);
  assert.match(photo, /aria-label="Open photo"/);

  const video = render(h(MessageItem, { message: message({ message_type: "video", media: asset("video"), sender: "counterparty" }), myRole: "buyer" }));
  assert.match(video, /src="https:\/\/cdn.example\/poster"/);
  assert.match(video, /1:15/);
  assert.match(video, /aria-label="Play video"/);

  const voice = render(h(MessageItem, { message: message({ message_type: "voice", media: asset("audio") }), myRole: "farmer" }));
  assert.match(voice, /aria-label="Play voice message"/);
  assert.match(voice, /1:15/);
  assert.match(voice, /Voice message/);
});

test("chat: deleted messages show a placeholder, never the file; delete only on my own", () => {
  const gone = render(h(MessageItem, { message: message({ message_type: "image", media: null, deleted: true, body: null }), myRole: "buyer" }));
  assert.match(gone, /This message was deleted/);
  assert.doesNotMatch(gone, /<img/);

  const mine = render(h(MessageItem, {
    message: message({ message_type: "voice", media: asset("audio"), can_delete: true }), myRole: "buyer", onDelete: () => {},
  }));
  assert.match(mine, /aria-label="Delete message"/);
  const theirs = render(h(MessageItem, {
    message: message({ sender: "counterparty", message_type: "voice", media: asset("audio"), can_delete: false }), myRole: "buyer", onDelete: () => {},
  }));
  assert.doesNotMatch(theirs, /Delete message/);
  const old = render(h(MessageItem, { message: message({ body: "plain old text" }), myRole: "buyer" }));
  assert.match(old, /plain old text/); // messages from before migration 013 still render
});

test("gallery, voice player and picker render; the picker never requires a file", () => {
  const gallery = render(h(MediaGallery, { items: [asset("image"), asset("video")] }));
  assert.equal((gallery.match(/<img/g) ?? []).length, 2);
  const player = render(h(VoicePlayer, { src: "https://cdn.example/audio", duration: 9 }));
  // The audio element is made in code (preload "none"): rendering never downloads the recording.
  assert.doesNotMatch(player, /<audio/);
  assert.match(player, /0:00 \/ 0:09/);
  const picker = render(h(MediaPicker, { rules: rules.DEFAULT_RULES, value: [], onChange: () => {} }));
  assert.match(picker, /Optional\./);
  assert.match(picker, /accept="[^"]*image\/jpeg[^"]*video\/mp4/);
  assert.doesNotMatch(picker, /required/);
});

// ---------------------------------------------------------------------------------------------
// translations, tracking title, agent form
// ---------------------------------------------------------------------------------------------
test("the tracking map is called 'Apnar ponno kothay' in Bangla", () => {
  assert.equal(TRACKING_TITLE, "Where is your produce?");
  assert.equal(translate(TRACKING_TITLE, "bn"), "আপনার পণ্য কোথায়");
});

test("every media, voice and fee message has a Bangla translation", () => {
  const texts = [
    ...Object.values(rules.MEDIA_TEXT),
    ...Object.values(rules.VOICE_TEXT),
    ...Object.values(MEDIA_MESSAGES),
    "Biponi confirmation fee",
    "Crop subtotal",
    "Driver delivery fee",
    "Pay confirmation fee",
    "Only the buyer arranges transport for this order.",
    "Transport is arranged and paid for by the buyer. You can follow the delivery here.",
    "Pay the Biponi confirmation fee for this order before requesting transport.",
    "This message was deleted.",
    "Create agent",
  ];
  for (const text of texts) assert.notEqual(translate(text, "bn"), text, `missing Bangla for: ${text}`);
});

test("agent form: Bangladesh mobile numbers are normalised; bad input is refused before sending", () => {
  assert.equal(normaliseAgentPhone("01712345678"), "+8801712345678");
  assert.equal(normaliseAgentPhone("+880 1712-345678"), "+8801712345678");
  assert.equal(normaliseAgentPhone("8801912345678"), "+8801912345678");
  assert.equal(normaliseAgentPhone("01212345678"), null);
  assert.equal(normaliseAgentPhone("0171234567"), null);
  assert.equal(validateAgentForm({ name: "A", phone: "01712345678", district: "1" }), "Enter the agent's full name.");
  assert.match(validateAgentForm({ name: "Rahim", phone: "123", district: "1" }) ?? "", /mobile number/);
  assert.equal(validateAgentForm({ name: "Rahim", phone: "01712345678", district: "" }), "Choose the district this agent will cover.");
  assert.equal(validateAgentForm({ name: "Rahim", phone: "01712345678", district: "4" }), null);
});
