import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { readJson } from "./fsutil.mjs";
import { readText } from "./context.mjs";

export function loadRegistry(ctx) {
  const models = readJson(join(ctx.paths.config, "models.json"));
  const providers = readJson(join(ctx.paths.config, "providers.json"));
  const agents = readJson(join(ctx.paths.config, "agents.json"));
  const profiles = {};
  const profileErrors = [];
  if (existsSync(ctx.paths.profiles)) {
    for (const file of readdirSync(ctx.paths.profiles).filter((name) => name.endsWith(".json"))) {
      try {
        const profile = readJson(join(ctx.paths.profiles, file));
        profile.__file = file;
        profiles[file.replace(/\.json$/, "")] = profile;
      } catch (error) {
        profileErrors.push(`${file}: ${error.message}`);
      }
    }
  }
  return { models, providers, agents, profiles, profileErrors };
}

export function activeRoles(registry) {
  return Object.entries(registry.agents.agents)
    .filter(([, agent]) => agent.active)
    .map(([id]) => id);
}

const MODEL_KEY = /^\s*(model|variant|small_model)\s*:/m;
function modelLiteral(providers) {
  const ids = new Set([
    ...Object.values(providers.providers ?? {}).map((entry) => entry.opencode),
    ...(providers.blocked ?? []),
  ]);
  const escaped = [...ids].filter(Boolean).map((id) => id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return escaped.length === 0 ? null : new RegExp(`\\b(${escaped.join("|")})/[A-Za-z0-9._-]+`);
}

export function frontmatter(text) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  return match ? match[1] : "";
}

export function validateRegistry(ctx, registry, { knownModels = null } = {}) {
  const errors = [];
  const warnings = [];
  const { models, providers, agents, profiles } = registry;

  for (const message of registry.profileErrors) errors.push(`profile unreadable: ${message}`);

  const providerIds = Object.keys(providers.providers ?? {});
  const tiers = models.tierOrder ?? [];
  for (const [alias, entry] of Object.entries(models.aliases ?? {})) {
    if (!providerIds.includes(entry.provider))
      errors.push(`alias ${alias}: unknown provider "${entry.provider}"`);
    if (!tiers.includes(entry.tier)) errors.push(`alias ${alias}: unknown tier "${entry.tier}"`);
    if (!entry.model || typeof entry.model !== "string")
      errors.push(`alias ${alias}: model id is missing`);
    if (entry.defaultVariant && !(entry.variants ?? []).includes(entry.defaultVariant)) {
      errors.push(`alias ${alias}: defaultVariant "${entry.defaultVariant}" is not in variants`);
    }
    if (providers.providers[entry.provider] && knownModels) {
      const full = `${providers.providers[entry.provider].opencode}/${entry.model}`;
      if (!knownModels.has(full))
        warnings.push(`alias ${alias}: ${full} is not listed by this OpenCode`);
    }
  }
  for (const key of providerIds) {
    const name = providers.providers[key].enabledEnv;
    if (name !== undefined && !/^AI_[A-Z0-9]+_ENABLED$/.test(name)) {
      errors.push(`provider ${key}: enabledEnv must look like AI_<NAME>_ENABLED`);
    }
  }
  for (const id of providers.blocked ?? []) {
    if (providerIds.some((p) => providers.providers[p].opencode === id)) {
      errors.push(`provider "${id}" is both allowed and blocked`);
    }
  }

  const active = activeRoles(registry);
  const literal = modelLiteral(providers);
  for (const [id, agent] of Object.entries(agents.agents ?? {})) {
    if (!agent.active) {
      if (agent.coveredBy && !agents.agents[agent.coveredBy]?.active) {
        errors.push(`role ${id}: coveredBy "${agent.coveredBy}" is not an active role`);
      }
      continue;
    }
    const file = join(ctx.paths.agents, `${id}.md`);
    if (!existsSync(file)) {
      errors.push(`role ${id}: role file .opencode/agents/${id}.md is missing`);
      continue;
    }
    const front = frontmatter(readText(file));
    if (MODEL_KEY.test(front))
      errors.push(`role ${id}: role file must not contain model, variant or small_model`);
    if (literal?.test(readText(file)))
      errors.push(`role ${id}: role file names a provider/model literal`);
    if (!/^\s*description\s*:/m.test(front))
      errors.push(`role ${id}: description is missing in the role file`);
  }
  if (existsSync(ctx.paths.agents)) {
    for (const file of readdirSync(ctx.paths.agents).filter((n) => n.endsWith(".md"))) {
      const id = file.replace(/\.md$/, "");
      if (!agents.agents[id]) warnings.push(`role file ${file} has no registry entry`);
    }
  }

  const aliasIds = Object.keys(models.aliases ?? {});
  for (const [name, profile] of Object.entries(profiles)) {
    const where = `profile ${name}`;
    if (profile.id !== name) errors.push(`${where}: id "${profile.id}" differs from the file name`);
    if (!["switch", "pause"].includes(profile.failover))
      errors.push(`${where}: failover must be switch or pause`);
    if (!Array.isArray(profile.allowedProviders) || profile.allowedProviders.length === 0) {
      errors.push(`${where}: allowedProviders is empty`);
      continue;
    }
    for (const p of profile.allowedProviders) {
      if (!providerIds.includes(p)) errors.push(`${where}: unknown provider "${p}"`);
    }
    if (profile.failover === "pause" && profile.allowedProviders.length > 1) {
      errors.push(`${where}: failover pause with several providers is not supported`);
    }
    if (profile.failover === "pause" && profile.fallback?.crossProvider) {
      errors.push(`${where}: crossProvider must be false when failover is pause`);
    }
    const roles = profile.roles ?? {};
    for (const role of Object.keys(roles)) {
      if (!active.includes(role)) errors.push(`${where}: role "${role}" is not an active role`);
    }
    for (const role of active) {
      if (!roles[role]) errors.push(`${where}: role "${role}" has no alias`);
    }
    const checkAlias = (role, alias, subject) => {
      if (!aliasIds.includes(alias)) {
        errors.push(`${where}: ${subject} uses unknown alias "${alias}"`);
      } else if (!profile.allowedProviders.includes(models.aliases[alias].provider)) {
        errors.push(
          `${where}: ${subject} uses ${alias}, provider "${models.aliases[alias].provider}" is not allowed by the profile`,
        );
      }
    };
    for (const [role, alias] of Object.entries(roles)) checkAlias(role, alias, `role ${role}`);
    for (const [role, alias] of Object.entries(profile.escalation ?? {})) {
      if (!active.includes(role)) {
        errors.push(`${where}: escalation role "${role}" is not an active role`);
      }
      checkAlias(role, alias, `role ${role} escalation`);
    }
  }
  if (Object.keys(profiles).length === 0) errors.push("no profile files found");
  return { errors, warnings };
}
