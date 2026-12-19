import { get, panelToken, renewToken } from "./api.js";
import { errorMessage, h } from "./dom.js";
import { loadLanguage, setLanguage, currentLanguage, t } from "./i18n.js";
import { createLive, indicatorText } from "./live.js";
import * as advisor from "./pages/advisor.js";
import * as agents from "./pages/agents.js";
import * as analytics from "./pages/analytics.js";
import * as dashboard from "./pages/dashboard.js";
import * as profiles from "./pages/profiles.js";
import * as sessions from "./pages/sessions.js";
import * as settings from "./pages/settings.js";
import * as stats from "./pages/stats.js";

const PAGES = [
  ["dashboard", dashboard],
  ["agents", agents],
  ["profiles", profiles],
  ["stats", stats],
  ["analytics", analytics, "analytics"],
  ["advisor", advisor, "advisor"],
  ["sessions", sessions],
  ["settings", settings],
];

const nav = document.getElementById("nav");
const main = document.getElementById("main");
const notice = document.getElementById("notice");
let cleanup = null;
let renderToken = 0;
let features = { analytics: { enabled: false }, advisor: { enabled: false } };
const live = createLive({
  fetchImpl: (url, options) => fetch(url, options),
  token: panelToken,
  refreshToken: renewToken,
  document,
});
const liveState = document.getElementById("live-state");
const liveUpdated = document.getElementById("live-updated");

function renderLive() {
  const text = indicatorText(live.mode, live.updatedAt, { t, language: currentLanguage() });
  liveState.textContent = text.state;
  liveState.parentElement.dataset.state = live.mode;
  liveState.parentElement.title = text.help;
  liveUpdated.textContent = text.updated;
}
live.onChange(renderLive);

function notify(message, isError = false) {
  notice.textContent = message;
  notice.className = isError ? "error" : "";
}

function pageId() {
  const id = location.hash.replace(/^#\//, "");
  return PAGES.some(([name]) => name === id) ? id : "dashboard";
}

async function loadFeatures() {
  try {
    const data = await get("/features");
    features = { analytics: data.analytics, advisor: data.advisor };
  } catch {
    features = { analytics: { enabled: false }, advisor: { enabled: false } };
  }
}

function translateShell() {
  document.getElementById("skip").textContent = t("skip");
  document.getElementById("lang").setAttribute("aria-label", t("language"));
  nav.setAttribute("aria-label", t("nav.label"));
  document.getElementById("live").setAttribute("aria-label", t("live.label"));
  renderLive();
  for (const button of document.querySelectorAll("[data-lang]")) {
    button.setAttribute("aria-pressed", String(button.dataset.lang === currentLanguage()));
  }
  const id = pageId();
  nav.replaceChildren(
    h(
      "ul",
      {},
      PAGES.filter(([, , feature]) => !feature || features[feature].enabled).map(([name]) =>
        h(
          "li",
          {},
          h(
            "a",
            { href: `#/${name}`, "aria-current": name === id ? "page" : false },
            t(`nav.${name}`),
          ),
        ),
      ),
    ),
  );
  document.title = `${t(`nav.${id}`)} · AI Agent Manager`;
}

async function show({ focus }) {
  const ticket = (renderToken += 1);
  if (cleanup) cleanup();
  cleanup = null;
  await loadFeatures();
  if (ticket !== renderToken) return;
  translateShell();
  const id = pageId();
  const body = h("div", { class: "page" }, h("p", { class: "muted" }, t("loading")));
  main.replaceChildren(h("h1", {}, t(`nav.${id}`)), body);
  if (focus) main.focus({ preventScroll: true });
  const page = PAGES.find(([name]) => name === id)[1];
  const rerender = () => show({ focus: false });
  try {
    const fresh = h("div", { class: "page" });
    const stop = await page.render(fresh, { notify, rerender, features, live });
    if (ticket !== renderToken) {
      stop?.();
      return;
    }
    cleanup = stop ?? null;
    body.replaceWith(fresh);
    live.touch();
  } catch (error) {
    if (ticket === renderToken) body.replaceChildren(errorMessage(error));
  }
}

document.getElementById("lang").addEventListener("click", (event) => {
  const lang = event.target.closest("[data-lang]")?.dataset.lang;
  if (!lang) return;
  setLanguage(lang);
  notify("");
  show({ focus: false });
});

window.addEventListener("hashchange", () => {
  notify("");
  show({ focus: true });
});

live.bus.subscribe(["settings"], async () => {
  const before = JSON.stringify(features);
  await loadFeatures();
  if (JSON.stringify(features) === before) return;
  translateShell();
  const entry = PAGES.find(([name]) => name === pageId());
  if (entry?.[2] && !features[entry[2]].enabled) show({ focus: false });
});

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") live.client.hidden();
  else live.client.visible();
});
window.addEventListener("online", () => live.client.setOnline(true));
window.addEventListener("offline", () => live.client.setOnline(false));
window.addEventListener("pagehide", () => live.stop());

await loadLanguage();
await show({ focus: false });
if (navigator.onLine === false) live.client.setOnline(false);
live.start();
