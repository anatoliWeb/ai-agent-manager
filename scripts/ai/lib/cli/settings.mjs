import { OVERRIDE_KEYS } from "../overrides.mjs";
import { resetOverrides, setOverride, settingRows } from "../config-store.mjs";
import { translator } from "../i18n/index.mjs";
import { table } from "./format.mjs";

const fail = (message, data = {}) => ({
  code: 2,
  data: { ok: false, error: message, ...data },
  lines: [`error: ${message}`],
});

function show(value) {
  return typeof value === "string" ? value : JSON.stringify(value);
}

export function configCommand(ctx, parsed) {
  const t = translator(ctx);
  const [action, key, value] = parsed.positionals;
  const rows = settingRows(ctx);

  if (action === "list") {
    const lines = table(
      [
        [t("config.key"), t("config.value"), t("config.source")],
        ...rows.map((row) => [
          row.key,
          show(row.value),
          row.lock ? `${row.source} (${t("config.locked")})` : row.source,
        ]),
      ],
      "",
    );
    return { code: 0, data: { ok: true, settings: rows }, lines };
  }

  if (action === "get") {
    const row = rows.find((item) => item.key === key);
    if (!row) return fail(t("config.unknownKey", { key, keys: [...OVERRIDE_KEYS].join(", ") }));
    return {
      code: 0,
      data: { ok: true, ...row },
      lines: [`${row.key} = ${show(row.value)} (${row.source})`],
    };
  }

  if (action === "set") {
    if (!key || value === undefined || parsed.positionals.length !== 3) {
      return fail(t("config.setUsage"));
    }
    const result = setOverride(ctx, key, value);
    if (!result.ok) return fail(result.error, { locked: result.locked ?? null });
    return {
      code: 0,
      data: result,
      lines: [t("config.saved", { key, value: show(result.value) })],
    };
  }

  if (action === "reset") {
    const targets = key ? [key] : [];
    if (key && !OVERRIDE_KEYS.includes(key)) {
      return fail(t("config.unknownKey", { key, keys: OVERRIDE_KEYS.join(", ") }));
    }
    if (!key && !parsed.flags.all) return fail(t("config.resetNeedsTarget"));
    if (!parsed.flags.yes) {
      return {
        code: 2,
        data: { ok: false, confirmed: false },
        lines: [t("config.resetConfirm", { target: key ?? t("config.allOverrides") })],
      };
    }
    const result = resetOverrides(ctx, targets);
    return {
      code: 0,
      data: result,
      lines: [t("config.resetDone", { count: result.removed.length })],
    };
  }

  return fail(t("config.unknownAction", { action }));
}
