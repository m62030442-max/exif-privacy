// Page logic: read a photo, show what it gives away, wipe it, hand back a clean copy.
// Everything happens in memory in this tab. The page's CSP forbids network requests.
import { I18N } from "./i18n.js";
import { read, clean, kind } from "./exif.js";
import { createScene } from "./scene.js";

const COLORS = { idle: "#45c4ff", gps: "#ff4d6a", some: "#ffb547", clean: "#3ee6b0" };
const $ = (id) => document.getElementById(id);

let lang = "ar";
try { lang = localStorage.getItem("lang") || (navigator.language?.startsWith("ar") ? "ar" : "en"); } catch { /* storage blocked */ }
if (!I18N[lang]) lang = "ar";

const t = (key, vars = {}) => (I18N[lang][key] ?? key).replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? "");
const num = (n) => new Intl.NumberFormat("en-US").format(n);
const size = (b) => (b < 1024 * 1024 ? `${(b / 1024).toFixed(1)} KB` : `${(b / 1024 / 1024).toFixed(2)} MB`);

let current = null;   // { file, u8, info, url, thumbUrl, cleanUrl, state }

gsap.defaults({ overwrite: "auto" });

// ---------- scene ----------
const pinLabel = $("pinLabel");
const scene = createScene($("scene"), {
  onPin({ x, y, visible }) {
    pinLabel.style.opacity = visible ? 1 : 0;
    if (visible) pinLabel.style.transform = `translate(${x}px, ${y - 18}px) translate(-50%, -100%)`;
  },
});
scene?.init();

function setGlow(state) {
  const c = COLORS[state];
  document.documentElement.style.setProperty("--glow", c);
  scene?.setGlow(c);
}

// ---------- language ----------
function applyLang() {
  const html = document.documentElement;
  html.lang = lang;
  html.dir = lang === "ar" ? "rtl" : "ltr";
  document.title = t("pageTitle");
  $("title").innerHTML = t("title").split("|").map((l) => `<span class="ln"><span>${l}</span></span>`).join("");
  document.querySelectorAll("[data-i18n]").forEach((el) => { el.textContent = t(el.dataset.i18n); });
  $("langBtn").textContent = t("langBtn");
  $("pinTitle").textContent = t("globeHere");
  if (current) render();
  scene?.relayout();
}
$("langBtn").addEventListener("click", () => {
  lang = lang === "ar" ? "en" : "ar";
  try { localStorage.setItem("lang", lang); } catch { /* fine */ }
  applyLang();
});

// ---------- input ----------
const drop = $("drop");
$("file").addEventListener("change", (e) => { const f = e.target.files[0]; if (f) handle(f); e.target.value = ""; });
["dragenter", "dragover"].forEach((ev) => addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add("over"); }));
["dragleave", "drop"].forEach((ev) => addEventListener(ev, (e) => { e.preventDefault(); if (ev === "drop" || !e.relatedTarget) drop.classList.remove("over"); }));
addEventListener("drop", (e) => { const f = e.dataTransfer?.files?.[0]; if (f) handle(f); });

$("sampleBtn").addEventListener("click", async () => {
  const { SAMPLE } = await import("./sample.js");
  const bin = atob(SAMPLE);
  const u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  handle(new File([u8], "desert-trip.jpg", { type: "image/jpeg" }));
});

$("againBtn").addEventListener("click", () => {
  reset();
  $("file").click();
});

function error(key) {
  $("error").textContent = key ? t(key) : "";
  if (key) gsap.fromTo(drop, { x: -8 }, { x: 0, duration: 0.5, ease: "elastic.out(1, 0.3)" });
}

function reset() {
  if (current) [current.url, current.thumbUrl, current.cleanUrl].forEach((u) => u && URL.revokeObjectURL(u));
  current = null;
  $("results").hidden = true;
  $("downloadBtn").hidden = true;
  drop.hidden = false;
  $("sampleBtn").hidden = false;
  error(null);
  setGlow("idle");
  scene?.wipe();
  scene?.reset();
}

async function handle(file) {
  error(null);
  let u8;
  try { u8 = new Uint8Array(await file.arrayBuffer()); } catch { return error("errRead"); }
  const k = kind(u8);
  if (k === "heic") return error("errHeic");
  if (k === "other" && !file.type.startsWith("image/")) return error("errType");

  if (current) reset();
  drop.classList.add("busy");
  scene?.scan();

  const info = read(u8);
  const url = URL.createObjectURL(file);
  const thumbUrl = info.raw.thumb ? URL.createObjectURL(new Blob([info.raw.thumb], { type: "image/jpeg" })) : null;
  const f = info.facts;
  const personal = f.device || f.date || f.owner || f.serial || f.software || thumbUrl || f.description;
  current = { file, u8, info, url, thumbUrl, state: f.gps ? "gps" : personal || info.raw.count ? "some" : "clean" };

  drop.classList.remove("busy");
  drop.hidden = true;
  $("sampleBtn").hidden = true;
  render();
  $("results").hidden = false;

  setGlow(current.state);
  if (f.gps) {
    $("pinCoords").textContent = `${f.gps.lat.toFixed(4)}, ${f.gps.lon.toFixed(4)}`;
    scene?.locate(f.gps.lat, f.gps.lon);
  }
  gsap.from("#results .head, #results .fact, #results .actions, #results .proof", {
    opacity: 0, y: 14, duration: 0.5, stagger: 0.05, ease: "power2.out",
  });
}

// ---------- results ----------
function factRow(label, value, { hot = false, mono = false, extra = "" } = {}) {
  const dt = document.createElement("dt");
  dt.textContent = label;
  const dd = document.createElement("dd");
  const v = document.createElement("span");
  v.textContent = value;
  v.dir = mono ? "ltr" : "auto";
  if (mono) v.className = "mono";
  dd.append(v);
  if (extra) dd.insertAdjacentHTML("beforeend", extra);
  const row = document.createElement("div");
  row.className = "fact" + (hot ? " hot" : "");
  row.append(dt, dd);
  return row;
}

function render() {
  const { info, url, thumbUrl, state, cleaned } = current;
  const f = info.facts;
  $("preview").src = url;

  $("verdict").textContent = t(cleaned ? "verdictClean" : state === "gps" ? "verdictGps" : state === "some" ? "verdictSome" : "verdictNone");
  $("count").textContent = info.raw.count ? t("fields", { n: num(info.raw.count) }) : t("noFields");

  const dl = $("facts");
  dl.replaceChildren();
  if (f.gps) {
    const { lat, lon } = f.gps;
    const map = `https://www.openstreetmap.org/?mlat=${lat.toFixed(5)}&mlon=${lon.toFixed(5)}#map=16/${lat.toFixed(5)}/${lon.toFixed(5)}`;
    dl.append(factRow(t("lLocation"), `${lat.toFixed(5)}, ${lon.toFixed(5)}`, {
      hot: true, mono: true,
      extra: `<br><a href="${map}" target="_blank" rel="noopener noreferrer" title="${t("openMapHint")}">${t("openMap")}</a>`,
    }));
    if (f.gps.alt !== null) dl.append(factRow(t("lAltitude"), t("meters", { n: num(Math.round(f.gps.alt)) }), { hot: true }));
  }
  if (f.date) dl.append(factRow(t("lDate"), f.date, { hot: true, mono: true }));
  if (f.device) dl.append(factRow(t("lDevice"), f.device, { hot: true }));
  if (f.owner) dl.append(factRow(t("lOwner"), f.owner, { hot: true }));
  if (f.serial) dl.append(factRow(t("lSerial"), f.serial, { hot: true, mono: true }));
  if (f.lens && f.lens !== f.device) dl.append(factRow(t("lLens"), f.lens));
  if (f.settings) dl.append(factRow(t("lSettings"), f.settings, { mono: true }));
  if (f.software) dl.append(factRow(t("lSoftware"), f.software, { mono: true }));
  if (f.description) dl.append(factRow(t("lDescription"), f.description));
  if (f.copyright) dl.append(factRow(t("lCopyright"), f.copyright));
  if (thumbUrl) dl.append(factRow(t("lThumb"), "", { hot: true, extra: `<span class="hint">${t("lThumbVal")}</span><img class="thumb" src="${thumbUrl}" alt="">` }));
  if (info.blocks.length) dl.append(factRow(t("lBlocks"), info.blocks.join(" · "), { mono: true }));
  dl.hidden = !dl.children.length;
  dl.classList.toggle("wiped", !!cleaned);

  const nothing = !info.raw.count && !info.blocks.length;
  $("cleanBtn").hidden = nothing || !!cleaned;
  $("cleanBtn").textContent = t("clean");

  if (cleaned) {
    $("cBefore").textContent = t("fields", { n: num(info.raw.count) });
    $("cBeforeSize").textContent = size(current.u8.length);
    $("cAfter").textContent = cleaned.count ? t("fields", { n: num(cleaned.count) }) : t("noFields");
    $("cAfterSize").textContent = size(cleaned.size);
    $("method").textContent = t(cleaned.method === "lossless" ? "methodLossless" : "methodRedraw");
  }
  $("compare").hidden = !cleaned;
}

// ---------- wipe ----------
$("cleanBtn").addEventListener("click", async () => {
  const btn = $("cleanBtn");
  btn.disabled = true;
  btn.textContent = t("cleaning");
  let out;
  try { out = await clean(current.u8, current.file); } catch { btn.disabled = false; btn.textContent = t("clean"); return error("errClean"); }

  // prove it: read the cleaned file back with the same parser
  const after = read(new Uint8Array(await out.blob.arrayBuffer()));
  current.cleaned = { count: after.raw.count + after.blocks.length, size: out.blob.size, method: out.method };
  current.cleanUrl = URL.createObjectURL(out.blob);

  const a = $("downloadBtn");
  const base = current.file.name.replace(/\.[^.]+$/, "") || "photo";
  const ext = { "image/png": "png", "image/webp": "webp" }[out.blob.type] || "jpg";
  a.href = current.cleanUrl;
  a.download = `${base}-clean.${ext}`;
  a.hidden = false;

  btn.disabled = false;
  // never wait on the animation for longer than it should take
  await Promise.race([scene?.wipe(), new Promise((r) => setTimeout(r, 900))]);
  setGlow("clean");
  render();
  gsap.from("#compare, #downloadBtn", { opacity: 0, y: 12, duration: 0.5, stagger: 0.08, ease: "power2.out" });
});

// ---------- start ----------
applyLang();
setGlow("idle");
gsap.from(".title .ln > span", { yPercent: 110, duration: 1, stagger: 0.1, ease: "power4.out", onComplete: () => $("title").classList.add("done") });
gsap.from(".sub, .drop, #sampleBtn", { opacity: 0, y: 16, duration: 0.8, stagger: 0.08, delay: 0.3, ease: "power2.out" });
