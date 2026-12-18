import { currentLanguage, t } from "./i18n.js";
import { labelWith } from "./labels.js";

export function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key === "class") node.className = value;
    else if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
    else if (key in node) node[key] = value;
    else node.setAttribute(key, value === true ? "" : value);
  }
  append(node, children);
  return node;
}

export function fill(node, ...children) {
  node.replaceChildren();
  append(node, children);
}

export function add(node, ...children) {
  append(node, children);
}

function append(node, children) {
  for (const child of children.flat(Infinity)) {
    if (child === undefined || child === null || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
}

export function notAvailable(reason) {
  return h(
    "span",
    { class: "na", title: reason ?? t("na") },
    "—",
    h("span", { class: "sr" }, t("na")),
  );
}

export function unavailableBlock(value) {
  return h("p", { class: "muted" }, t("na"), value?.reason ? `: ${value.reason}` : "");
}

export function num(value) {
  if (value === null || value === undefined) return notAvailable();
  return Number(value).toLocaleString(currentLanguage());
}

export function duration(ms) {
  if (ms === null || ms === undefined) return notAvailable();
  const total = Math.max(0, Math.round(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  if (hours > 0) return `${hours}h ${String(minutes).padStart(2, "0")}m`;
  if (minutes > 0) return `${minutes}m ${String(seconds).padStart(2, "0")}s`;
  return `${seconds}s`;
}

export function yesNo(value) {
  if (value === null || value === undefined) return notAvailable();
  return value ? t("yes") : t("no");
}

export function shortId(id) {
  const text = String(id ?? "");
  return text.length > 16 ? `${text.slice(0, 16)}…` : text;
}

export function mono(text) {
  return h("code", {}, text);
}

export function dataTable({ caption, head, rows, empty }) {
  if (rows.length === 0) return h("p", { class: "muted" }, empty ?? t("none"));
  return h(
    "div",
    { class: "scroll", role: "region", "aria-label": caption, tabindex: "0" },
    h(
      "table",
      {},
      h("caption", { class: "sr" }, caption),
      h(
        "thead",
        {},
        h(
          "tr",
          {},
          head.map((label) => h("th", { scope: "col" }, label)),
        ),
      ),
      h(
        "tbody",
        {},
        rows.map((cells) =>
          h(
            "tr",
            {},
            cells.map((cell, index) =>
              index === 0 ? h("th", { scope: "row" }, cell) : h("td", {}, cell),
            ),
          ),
        ),
      ),
    ),
  );
}

export function section(title, ...content) {
  return h("section", {}, h("h2", {}, title), ...content);
}

export function facts(entries) {
  return h(
    "dl",
    { class: "facts" },
    entries.flatMap(([label, value]) => [h("dt", {}, label), h("dd", {}, value)]),
  );
}

export function errorMessage(error) {
  return h("p", { class: "error", role: "alert" }, error.message);
}

export function label(prefix, name) {
  return labelWith(t, prefix, name);
}
