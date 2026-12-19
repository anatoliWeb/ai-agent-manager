const ELEMENT = 1;
const CONTROLS = new Set(["BUTTON", "SELECT", "INPUT", "TEXTAREA"]);
const FIELDS = new Set(["SELECT", "INPUT", "TEXTAREA"]);
const baselines = new WeakMap();

export function fieldValue(node) {
  if (node.nodeName === "INPUT" && (node.type === "checkbox" || node.type === "radio")) {
    return String(Boolean(node.checked));
  }
  return String(node.value ?? "");
}

function walk(node, visit) {
  visit(node);
  for (const child of node.childNodes ?? []) walk(child, visit);
}

export function remember(node) {
  walk(node, (item) => {
    if (item.nodeType === ELEMENT && FIELDS.has(item.nodeName)) {
      baselines.set(item, fieldValue(item));
    }
  });
}

export function rebase(node) {
  if (node.nodeType === ELEMENT && FIELDS.has(node.nodeName)) baselines.set(node, fieldValue(node));
}

export function baselineOf(node) {
  return baselines.get(node);
}

export function isDirty(node) {
  if (!baselines.has(node)) return false;
  return fieldValue(node) !== baselines.get(node);
}

function anyDirty(node) {
  let dirty = false;
  walk(node, (item) => {
    if (item.nodeType === ELEMENT && FIELDS.has(item.nodeName) && isDirty(item)) dirty = true;
  });
  return dirty;
}

function activeElement(node) {
  return node.ownerDocument?.activeElement ?? globalThis.document?.activeElement ?? null;
}

export function holdsFocus(node) {
  const active = activeElement(node);
  return Boolean(active) && (active === node || node.contains?.(active) === true);
}

function attributesOf(node) {
  return node.getAttributeNames ? node.getAttributeNames() : [];
}

function syncAttributes(old, next) {
  const wanted = new Set(attributesOf(next));
  for (const name of attributesOf(old)) if (!wanted.has(name)) old.removeAttribute(name);
  for (const name of wanted) {
    const value = next.getAttribute(name);
    if (old.getAttribute(name) !== value) old.setAttribute(name, value);
  }
}

function replace(parent, old, next) {
  remember(next);
  parent.replaceChild(next, old);
}

function keepControl(old) {
  return holdsFocus(old) || anyDirty(old);
}

function syncNode(parent, old, next) {
  if (old === next) return;
  if (old.nodeType !== next.nodeType) return replace(parent, old, next);
  if (old.nodeType !== ELEMENT) {
    if (old.nodeValue !== next.nodeValue) old.nodeValue = next.nodeValue;
    return undefined;
  }
  if (old.nodeName !== next.nodeName) return replace(parent, old, next);
  if (old.hasAttribute?.("data-live-keep")) return undefined;
  const group = next.getAttribute?.("data-live-group");
  if (group !== null && group !== undefined) {
    const same = old.getAttribute("data-live-group") === group;
    if (same && keepControl(old)) return undefined;
    return replace(parent, old, next);
  }
  if (CONTROLS.has(old.nodeName)) {
    if (keepControl(old)) return undefined;
    return replace(parent, old, next);
  }
  syncAttributes(old, next);
  morphChildren(old, [...next.childNodes]);
  return undefined;
}

function normalize(items, doc) {
  return items.flat(Infinity).flatMap((item) => {
    if (item === undefined || item === null || item === false) return [];
    return item.nodeType ? [item] : [doc.createTextNode(String(item))];
  });
}

export function morphChildren(target, nodes) {
  const next = normalize([nodes], target.ownerDocument ?? globalThis.document);
  const old = [...target.childNodes];
  const shared = Math.min(old.length, next.length);
  for (let index = 0; index < shared; index += 1) syncNode(target, old[index], next[index]);
  for (let index = shared; index < old.length; index += 1) target.removeChild(old[index]);
  for (let index = shared; index < next.length; index += 1) {
    remember(next[index]);
    target.appendChild(next[index]);
  }
}
