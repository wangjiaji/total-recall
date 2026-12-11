// Temml replaces `render` at module load when `document.compatMode` is not
// `CSS1Compat`. happy-dom reports `compatMode` as `undefined`, so every
// expression would throw and the Library tests would only see source
// fallbacks. The Library page has `<!doctype html>`, so production is already
// standards mode. Set the flag before any test imports Temml.
//
// happy-dom MathML elements also have no `.style`. Temml assigns
// `element.style.display` for display math (`"block math"`), which throws
// `TypeError` and would hide the `<math display="block">` tree. A plain
// object lets that assignment succeed. It is not a layout engine; the Chrome
// smoke check still covers styled output such as `align`.

const patchedCreateElementNS = new WeakSet<object>();

if (typeof document !== 'undefined') {
  if (document.compatMode !== 'CSS1Compat') {
    Object.defineProperty(document, 'compatMode', {
      configurable: true,
      get() {
        return 'CSS1Compat';
      },
    });
  }
  patchMathmlStyle(document);
}

function patchMathmlStyle(documentRef: Document): void {
  let proto: object | null = Reflect.getPrototypeOf(documentRef);
  while (proto !== null && !Object.prototype.hasOwnProperty.call(proto, 'createElementNS')) {
    proto = Reflect.getPrototypeOf(proto);
  }
  if (proto === null || !('createElementNS' in proto)) return;
  // The prototype stores createElementNS as a host function. This names that
  // call signature so the wrapper can be written back onto the same property.
  const host = proto as {
    createElementNS: (
      namespace: string | null,
      qualifiedName: string,
      options?: ElementCreationOptions,
    ) => Element;
  };
  const current = host.createElementNS;
  if (patchedCreateElementNS.has(current)) return;
  const next = function (
    this: Document,
    namespace: string | null,
    qualifiedName: string,
    options?: ElementCreationOptions,
  ): Element {
    const element =
      options === undefined
        ? current.call(this, namespace, qualifiedName)
        : current.call(this, namespace, qualifiedName, options);
    if (Reflect.get(element, 'style') == null) {
      Object.defineProperty(element, 'style', {
        configurable: true,
        value: {},
      });
    }
    return element;
  };
  patchedCreateElementNS.add(next);
  host.createElementNS = next;
}
