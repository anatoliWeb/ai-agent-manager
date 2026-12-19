import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const PUBLIC = join(
  resolve(dirname(fileURLToPath(import.meta.url)), "..", ".."),
  "scripts",
  "ai",
  "web",
  "public",
);
export const loadPublic = (...parts) => import(pathToFileURL(join(PUBLIC, ...parts)).href);

const BOOLEAN_ATTRIBUTES = { hidden: "hidden", disabled: "disabled", readOnly: "readonly" };
const TEXT_ATTRIBUTES = ["id", "href", "title", "type", "min", "max", "step"];

export function installDom() {
  class Node {
    constructor() {
      this.parentNode = null;
      this.childNodes = [];
    }

    get ownerDocument() {
      return document;
    }

    get firstChild() {
      return this.childNodes[0] ?? null;
    }

    appendChild(node) {
      node.parentNode?.removeChild(node);
      node.parentNode = this;
      this.childNodes.push(node);
      return node;
    }

    append(...items) {
      for (const item of items) {
        this.appendChild(item instanceof Node ? item : new Text(String(item)));
      }
    }

    removeChild(node) {
      const index = this.childNodes.indexOf(node);
      if (index === -1) throw new Error("not a child");
      this.childNodes.splice(index, 1);
      node.parentNode = null;
      return node;
    }

    replaceChild(next, old) {
      if (next === old) return old;
      next.parentNode?.removeChild(next);
      const index = this.childNodes.indexOf(old);
      if (index === -1) throw new Error("not a child");
      this.childNodes.splice(index, 1, next);
      old.parentNode = null;
      next.parentNode = this;
      return old;
    }

    replaceChildren(...items) {
      for (const child of this.childNodes) child.parentNode = null;
      this.childNodes = [];
      this.append(...items);
    }

    replaceWith(next) {
      this.parentNode.replaceChild(next, this);
    }

    contains(node) {
      for (let current = node; current; current = current.parentNode)
        if (current === this) return true;
      return false;
    }

    get textContent() {
      return this.childNodes.map((child) => child.textContent).join("");
    }

    set textContent(value) {
      this.replaceChildren(String(value));
    }
  }

  class Text extends Node {
    constructor(value) {
      super();
      this.nodeType = 3;
      this.nodeName = "#text";
      this.nodeValue = value;
    }

    get textContent() {
      return this.nodeValue;
    }

    set textContent(value) {
      this.nodeValue = String(value);
    }
  }

  class Element extends Node {
    constructor(tag) {
      super();
      this.nodeType = 1;
      this.nodeName = tag.toUpperCase();
      this.attributes = new Map();
      this.listeners = new Map();
      this.value = "";
      this.checked = false;
      this.selected = false;
      this.scrollTop = 0;
      this.scrollLeft = 0;
    }

    get className() {
      return this.attributes.get("class") ?? "";
    }

    set className(value) {
      this.attributes.set("class", String(value));
    }

    get defaultValue() {
      return this.attributes.get("value") ?? "";
    }

    getAttributeNames() {
      return [...this.attributes.keys()];
    }

    getAttribute(name) {
      return this.attributes.has(name) ? this.attributes.get(name) : null;
    }

    setAttribute(name, value) {
      this.attributes.set(name, String(value));
    }

    removeAttribute(name) {
      this.attributes.delete(name);
    }

    hasAttribute(name) {
      return this.attributes.has(name);
    }

    addEventListener(type, handler) {
      this.listeners.set(type, [...(this.listeners.get(type) ?? []), handler]);
    }

    removeEventListener(type, handler) {
      this.listeners.set(
        type,
        (this.listeners.get(type) ?? []).filter((item) => item !== handler),
      );
    }

    async dispatch(type, event = {}) {
      for (const handler of this.listeners.get(type) ?? []) {
        await handler({ target: this, ...event });
      }
    }

    click() {
      return this.dispatch("click");
    }

    focus() {
      document.activeElement = this;
    }

    closest(selector) {
      const name = selector.replace(/^\./, "");
      for (let current = this; current; current = current.parentNode) {
        if (current.nodeType === 1 && current.className.split(/\s+/).includes(name)) return current;
      }
      return null;
    }
  }

  for (const [property, attribute] of Object.entries(BOOLEAN_ATTRIBUTES)) {
    Object.defineProperty(Element.prototype, property, {
      get() {
        return this.attributes.has(attribute);
      },
      set(value) {
        if (value) this.attributes.set(attribute, "");
        else this.attributes.delete(attribute);
      },
    });
  }
  for (const name of TEXT_ATTRIBUTES) {
    Object.defineProperty(Element.prototype, name, {
      get() {
        return this.attributes.get(name) ?? "";
      },
      set(value) {
        this.attributes.set(name, String(value));
      },
    });
  }

  class Select extends Element {
    get options() {
      return this.childNodes.filter((child) => child.nodeName === "OPTION");
    }

    get value() {
      const chosen = this.options.find((option) => option.selected) ?? this.options[0];
      return chosen ? chosen.value || chosen.textContent : "";
    }

    set value(next) {
      for (const option of this.options)
        option.selected = (option.value || option.textContent) === next;
    }
  }

  const doc = {
    nodeType: 9,
    activeElement: null,
    visibilityState: "visible",
    documentElement: { lang: "en" },
    listeners: new Map(),
    createElement: (tag) => (tag === "select" ? new Select(tag) : new Element(tag)),
    createElementNS: (_namespace, tag) => new Element(tag),
    createTextNode: (text) => new Text(String(text)),
    querySelector: () => null,
    addEventListener(type, handler) {
      this.listeners.set(type, [...(this.listeners.get(type) ?? []), handler]);
    },
    removeEventListener(type, handler) {
      this.listeners.set(
        type,
        (this.listeners.get(type) ?? []).filter((item) => item !== handler),
      );
    },
    fire(type) {
      for (const handler of this.listeners.get(type) ?? []) handler();
    },
    find(root, predicate) {
      const stack = [root];
      while (stack.length) {
        const node = stack.shift();
        if (node.nodeType === 1 && predicate(node)) return node;
        stack.unshift(...node.childNodes);
      }
      return null;
    },
    findAll(root, predicate, found = []) {
      if (root.nodeType === 1 && predicate(root)) found.push(root);
      for (const child of root.childNodes) this.findAll(child, predicate, found);
      return found;
    },
  };
  const document = doc;
  doc.getElementById = (id) => doc.find(doc.body, (node) => node.id === id);
  doc.body = new Element("body");

  const storage = new Map();
  Object.assign(globalThis, {
    Node,
    document,
    localStorage: {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, String(value)),
    },
    confirm: () => true,
    getComputedStyle: () => ({ getPropertyValue: () => "#123456" }),
  });
  return { document, Element, Text };
}

export function installFetch(routes, log = []) {
  const catalog = (lang) => JSON.parse(readFileSync(join(PUBLIC, "i18n", `${lang}.json`), "utf8"));
  globalThis.fetch = async (url, options = {}) => {
    const text = String(url);
    const match = text.match(/(\w+)\.json$/);
    if (text.startsWith("i18n/") && match) {
      return { ok: true, status: 200, json: async () => catalog(match[1]) };
    }
    const path = text.replace(/^\/api/, "");
    const [pathname, query = ""] = path.split("?");
    log.push({ method: options.method ?? "GET", path: pathname, query, body: options.body });
    const key = `${options.method ?? "GET"} ${pathname}`;
    const route = routes[key];
    if (route === undefined) {
      return {
        ok: false,
        status: 404,
        json: async () => ({ ok: false, error: `no route ${key}` }),
      };
    }
    const data = typeof route === "function" ? await route(options, query) : route;
    return { ok: true, status: 200, json: async () => structuredClone(data) };
  };
  return log;
}

export const texts = (root) => root.textContent.replace(/\s+/g, " ").trim();
