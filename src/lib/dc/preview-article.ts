import type { DcRenderedArticle, DcRenderedBlock } from "./export/rendered-article";

type MountedBlock = { block: DcRenderedBlock; nodes: ChildNode[] };

function captureScroll(container: HTMLElement, scroller: HTMLElement) {
  if (!scroller.getClientRects().length) return;
  const top = scroller.getBoundingClientRect().top;
  const children = container.children;
  // Exported blocks form one vertical column. Find the first visible block without
  // measuring every row in a long article.
  let low = 0;
  let high = children.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (children[middle]!.getBoundingClientRect().bottom <= top) low = middle + 1;
    else high = middle;
  }
  const candidates = [children.item(low), children.item(low + 1)].flatMap((element) =>
    element ? [{ element, top: element.getBoundingClientRect().top }] : [],
  );
  const scrollTop = scroller.scrollTop;
  return () => {
    const anchor = candidates.find(
      ({ element }) => element.isConnected && element.parentElement === container,
    );
    if (anchor) scroller.scrollTop += anchor.element.getBoundingClientRect().top - anchor.top;
    else scroller.scrollTop = scrollTop;
  };
}

export function mountPreviewArticle(host: HTMLElement, initial: DcRenderedArticle | undefined) {
  const doc = host.ownerDocument;
  const scroller = host.closest<HTMLElement>(".canvas-scroll");
  let container = host;
  let frame = "";
  let mounted: MountedBlock[] = [];
  let previous: DcRenderedArticle | undefined;
  let scrolled = false;
  const rememberScroll = () => {
    scrolled = (scroller?.scrollTop ?? 0) > 0;
  };
  scroller?.addEventListener("scroll", rememberScroll, { passive: true });

  function update(article: DcRenderedArticle | undefined) {
    if (article === previous) return;
    previous = article;
    const nextFrame = article ? article.open + article.close : "";
    const frameChanged = frame !== nextFrame;
    const blocks = article?.blocks ?? [];
    // Leave the equal prefix and suffix out of the DOM reconciliation entirely.
    let start = 0;
    let oldEnd = mounted.length;
    let newEnd = blocks.length;
    if (!frameChanged) {
      while (start < oldEnd && start < newEnd && mounted[start]!.block === blocks[start]) start++;
      while (
        oldEnd > start &&
        newEnd > start &&
        mounted[oldEnd - 1]!.block === blocks[newEnd - 1]
      ) {
        oldEnd--;
        newEnd--;
      }
      if (start === oldEnd && start === newEnd) return;
    }

    // Reading scrollTop while reopening the pane can force layout of the whole article.
    const restoreScroll = scrolled && scroller ? captureScroll(container, scroller) : undefined;
    if (frameChanged) {
      frame = nextFrame;
      // Only locally generated exporter markup reaches this surface.
      host.innerHTML = frame;
      container = frame ? host.querySelector<HTMLElement>("table > tbody > tr > td")! : host;
      mounted = [];
      oldEnd = 0;
    }

    const prior = new Map<DcRenderedBlock, MountedBlock[]>();
    // Keep repeated occurrences distinct even when they share one rendered block.
    for (let i = oldEnd - 1; i >= start; i--) {
      const piece = mounted[i]!;
      const sameBlock = prior.get(piece.block);
      if (sameBlock) sameBlock.push(piece);
      else prior.set(piece.block, [piece]);
    }
    const range = doc.createRange();
    range.selectNodeContents(container);
    const updated = blocks.slice(start, newEnd).map((block) => {
      const retained = prior.get(block)?.pop();
      return (
        retained ?? {
          block,
          nodes: Array.from(range.createContextualFragment(block.html).childNodes),
        }
      );
    });
    if (!mounted.length) {
      const content = doc.createDocumentFragment();
      for (const { nodes } of updated) content.append(...nodes);
      container.append(content);
      mounted = updated;
      restoreScroll?.();
      return;
    }
    for (const pieces of prior.values()) {
      for (const piece of pieces) for (const node of piece.nodes) node.remove();
    }
    const suffix = mounted.slice(oldEnd);
    let before = suffix.find(({ nodes }) => nodes.length)?.nodes[0] ?? null;
    for (let i = updated.length - 1; i >= 0; i--) {
      const { nodes } = updated[i]!;
      const end = nodes.at(-1);
      if (!end) continue;
      if (end.parentNode !== container || end.nextSibling !== before) {
        const fragment = doc.createDocumentFragment();
        fragment.append(...nodes);
        container.insertBefore(fragment, before);
      }
      before = nodes[0]!;
    }
    mounted = mounted.slice(0, start).concat(updated, suffix);
    restoreScroll?.();
  }

  update(initial);
  return {
    update,
    destroy() {
      scroller?.removeEventListener("scroll", rememberScroll);
    },
  };
}
