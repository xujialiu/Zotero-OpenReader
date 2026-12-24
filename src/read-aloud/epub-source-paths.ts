/** The SDT element steps exclude the stylesheet and title elements removed by the EPUB renderer. */
function omittedFromCFI(el: Element): boolean {
  return el.localName === 'style' || el.localName === 'title'
    || (el.localName === 'link' && /\bstylesheet\b/i.test(el.getAttribute('rel') ?? ''));
}

/** Resolve only requested elements and their ancestors in the original spine documents. */
export function createEpubSourcePaths() {
  const elementPaths = new WeakMap<Element, string>();
  function pathOf(el: Element): string | undefined {
    const cached = elementPaths.get(el);
    if (cached !== undefined) return cached;
    const parent = el.parentElement;
    const parentPath = parent && pathOf(parent);
    if (!parentPath) return undefined;
    let step = 0;
    for (let node = parent.firstChild; node; node = node.nextSibling) {
      if (node.nodeType !== 1) continue;
      const child = node as Element;
      if (omittedFromCFI(child)) continue;
      step += 2;
      elementPaths.set(child, parentPath + '/' + step);
    }
    return elementPaths.get(el);
  }

  return {
    register(root: Element, cfiBase: string) {
      elementPaths.set(root, cfiBase.replace(/\[[^\]]*\]/g, '') + '!');
    },
    pathOf,
  };
}
