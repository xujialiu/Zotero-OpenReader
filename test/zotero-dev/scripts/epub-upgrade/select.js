(async () => {
  let stage = 0;
  try {
    const { state: s, params: p } = Zotero.ZoteroTTSRun,
      b = s.items[p.book],
      { v } = b;
    for (const undo of b.remove.splice(0)) undo();
    const win = v._iframeWindow,
      sel = win.getSelection(),
      section = v._sectionRenderers[1];
    let range;
    stage = 1;
    if (p.action.includes(",")) {
      const [index, offset] = p.action.split(",").map(Number),
        chapter = v._sectionRenderers[index];
      if (!chapter.mounted) chapter.mount();
      const list = chapter.container.querySelector("dl"),
        node = list.previousElementSibling.lastChild;
      range = win.document.createRange();
      range.setStart(node, offset);
      range.setEnd(node, node.length);
      b.terms = Array.from(list.querySelectorAll("dt"), (x) =>
        x.textContent.trim(),
      );
      b.definition = list.querySelector("dd p").textContent;
    } else {
      if (!section.mounted) section.mount();
      stage = 2;
      const node = section.container.querySelector(
        p.action === "jump"
          ? '[id$="return"]'
          : p.action === "tide"
            ? '[id$="tide"] dt:nth-of-type(2)'
            : '[id$="approach"]',
      );
      s.check(node, "Missing target");
      range = win.document.createRange();
      range.selectNodeContents(node);
      if (p.action === "intro")
        range.setStart(node.firstChild, node.textContent.indexOf("She marked"));
    }
    stage = 3;
    const options = Components.utils.cloneInto(
      { behavior: "instant", block: "center" },
      b.r._iframeWindow,
    );
    v.flow.scrollIntoView(range, options);
    await s.wait(450);
    stage = 4;
    sel.removeAllRanges();
    sel.addRange(range);
    await s.wait(200);
    stage = 5;
    b.target = v.getSelectionPosition()?.value;
    const rect = range.getBoundingClientRect();
    return JSON.stringify({
      selection: !!b.target,
      length: sel.toString().length,
      visible:
        rect.right > 0 &&
        rect.left < win.innerWidth &&
        rect.bottom > 0 &&
        rect.top < win.innerHeight,
    });
  } catch (e) {
    return JSON.stringify({ stage, error: String(e), stack: e.stack });
  }
})();
