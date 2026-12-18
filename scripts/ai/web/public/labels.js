export function labelWith(translate, prefix, name) {
  const key = `${prefix}.${name}`;
  const text = translate(key);
  return text === key ? name : text;
}
