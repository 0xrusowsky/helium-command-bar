/**
 * Returns the first element in `document` matching `selector`, for markup the page is known to contain.
 * @template {Element} T
 * @param {string} selector
 * @param {{ new (): T, prototype: T }} type Expected element class, e.g. `HTMLInputElement`.
 * @returns {T}
 * @throws {Error} If no element matches or the match is not a `type`.
 */
export function requireElement(selector, type) {
  const element = document.querySelector(selector);
  if (!(element instanceof type)) throw new Error(`Expected ${selector} to be a ${type.name}`);
  return element;
}

/**
 * Returns every element in `document` matching `selector`, for markup the page is known to contain.
 * @template {Element} T
 * @param {string} selector
 * @param {{ new (): T, prototype: T }} type Expected element class, e.g. `HTMLInputElement`.
 * @returns {T[]}
 * @throws {Error} If a match is not a `type`.
 */
export function requireElements(selector, type) {
  return [...document.querySelectorAll(selector)].map((element) => {
    if (!(element instanceof type)) throw new Error(`Expected ${selector} to be a ${type.name}`);
    return element;
  });
}
