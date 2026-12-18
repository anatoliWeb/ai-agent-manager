import { t } from "./i18n.js";

const token = document.querySelector('meta[name="aam-token"]')?.content ?? "";

async function request(path, options) {
  let response;
  try {
    response = await fetch(`/api${path}`, options);
  } catch {
    throw new Error(t("error.unreachable"));
  }
  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }
  if (!response.ok || data?.ok === false) {
    const error = new Error(data?.error ?? `HTTP ${response.status}`);
    error.data = data;
    throw error;
  }
  return data;
}

export function get(path, params = {}) {
  const query = new URLSearchParams(
    Object.entries(params).filter(([, value]) => value !== undefined && value !== ""),
  ).toString();
  return request(query ? `${path}?${query}` : path);
}

export function post(path, body = {}) {
  return request(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-AAM-Token": token },
    body: JSON.stringify(body),
  });
}

export function exportUrl(params) {
  const query = new URLSearchParams(
    Object.entries(params).filter(([, value]) => value !== undefined && value !== ""),
  );
  return `/api/stats/export?${query}`;
}
