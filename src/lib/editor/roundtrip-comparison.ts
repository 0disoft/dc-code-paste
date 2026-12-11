export type RoundtripRange = { path: number[]; start: number; end: number };
export type RoundtripBlock = {
  index: number;
  text: string;
  code: boolean;
  range?: RoundtripRange;
  details?: {
    links: RoundtripLink[];
    list?: { ordered: boolean; marker: string };
    formatting: string;
  };
};
export type RoundtripLink = { label: string; href: string };
export type RoundtripList = { ordered: boolean; markers: string[]; items: string[] };
export type RoundtripSnapshot = {
  mode: "html" | "plain";
  blocks: RoundtripBlock[];
  links: RoundtripLink[];
  lists: RoundtripList[];
  styles: string;
};
export type RoundtripChange = {
  kind: "changed" | "missing" | "added" | "structure" | "format";
  before: RoundtripBlock[];
  after: RoundtripBlock[];
  details?: RoundtripDetail[];
};
export type RoundtripDetail = "links" | "list" | "formatting" | "code-whitespace";
export type RoundtripComparison = {
  before: RoundtripSnapshot;
  after: RoundtripSnapshot;
  changes: RoundtripChange[];
  linksChanged: boolean | null;
  listsChanged: boolean | null;
  stylesChanged: boolean | null;
  coarse: boolean;
};

function key(block: RoundtripBlock) {
  return `${block.code ? "code" : "text"}:${block.text}`;
}

function sameWords(blocks: RoundtripBlock[]) {
  return blocks
    .map((block) => block.text)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

function compareBlockDetails(before: RoundtripBlock, after: RoundtripBlock): RoundtripDetail[] {
  const details: RoundtripDetail[] = [];
  if (before.details && after.details) {
    if (JSON.stringify(before.details.links) !== JSON.stringify(after.details.links))
      details.push("links");
    if (JSON.stringify(before.details.list) !== JSON.stringify(after.details.list))
      details.push("list");
    if (before.text === after.text && before.details.formatting !== after.details.formatting)
      details.push("formatting");
  }
  if (
    before.code &&
    after.code &&
    before.text !== after.text &&
    before.text.replace(/\s/g, "") === after.text.replace(/\s/g, "")
  )
    details.push("code-whitespace");
  return details;
}

type Anchor = { left: number; right: number };
const maxAlignmentCells = 1_000_000;

function uniquePositions(keys: readonly string[]) {
  const positions = new Map<string, number>();
  keys.forEach((value, index) => positions.set(value, positions.has(value) ? -1 : index));
  return positions;
}

/** Keep unique pairs in reading order, even when some of them were moved. */
function uniqueAnchors(first: readonly string[], second: readonly string[]): Anchor[] {
  const leftPositions = uniquePositions(first);
  const rightPositions = uniquePositions(second);
  const candidates: Anchor[] = [];
  for (const [value, left] of leftPositions) {
    const right = rightPositions.get(value) ?? -1;
    if (left >= 0 && right >= 0) candidates.push({ left, right });
  }

  // Find the longest increasing sequence of right-side indices.
  const tails: number[] = [];
  const previous = new Int32Array(candidates.length).fill(-1);
  for (let index = 0; index < candidates.length; index++) {
    let low = 0;
    let high = tails.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (candidates[tails[middle]].right < candidates[index].right) low = middle + 1;
      else high = middle;
    }
    previous[index] = tails[low - 1] ?? -1;
    tails[low] = index;
  }

  const anchors: Anchor[] = [];
  for (let index = tails.at(-1) ?? -1; index >= 0; index = previous[index]) {
    anchors.push(candidates[index]);
  }
  return anchors.reverse();
}

/** Align unchanged passages first, with a bounded matrix for long pasted articles. */
export function compareRoundtrip(
  before: RoundtripSnapshot,
  after: RoundtripSnapshot,
): RoundtripComparison {
  let start = 0;
  while (
    start < before.blocks.length &&
    start < after.blocks.length &&
    key(before.blocks[start]) === key(after.blocks[start])
  )
    start++;
  let beforeEnd = before.blocks.length;
  let afterEnd = after.blocks.length;
  while (
    beforeEnd > start &&
    afterEnd > start &&
    key(before.blocks[beforeEnd - 1]) === key(after.blocks[afterEnd - 1])
  ) {
    beforeEnd--;
    afterEnd--;
  }
  const first = before.blocks.slice(start, beforeEnd);
  const second = after.blocks.slice(start, afterEnd);
  const firstKeys = first.map(key);
  const secondKeys = second.map(key);
  let remainingCells = maxAlignmentCells;
  let coarse = false;
  const changes: RoundtripChange[] = [];
  function compareAligned(beforeBlock: RoundtripBlock, afterBlock: RoundtripBlock) {
    const details = compareBlockDetails(beforeBlock, afterBlock);
    if (details.length)
      changes.push({ kind: "format", before: [beforeBlock], after: [afterBlock], details });
  }

  for (let index = 0; index < start; index++)
    compareAligned(before.blocks[index], after.blocks[index]);

  let removed: RoundtripBlock[] = [];
  let added: RoundtripBlock[] = [];
  function flush() {
    if (!removed.length && !added.length) return;
    const sameCode =
      JSON.stringify(removed.filter((block) => block.code).map((block) => block.text)) ===
      JSON.stringify(added.filter((block) => block.code).map((block) => block.text));
    const details =
      removed.length === 1 && added.length === 1 ? compareBlockDetails(removed[0], added[0]) : [];
    changes.push({
      kind: !removed.length
        ? "added"
        : !added.length
          ? "missing"
          : sameCode && sameWords(removed) === sameWords(added)
            ? "structure"
            : "changed",
      before: removed,
      after: added,
      ...(details.length ? { details } : {}),
    });
    removed = [];
    added = [];
  }
  function alignGap(leftStart: number, rightStart: number, leftEnd: number, rightEnd: number) {
    // Anchors can also expose runs of equal, repeated blocks on either edge.
    while (
      leftStart < leftEnd &&
      rightStart < rightEnd &&
      firstKeys[leftStart] === secondKeys[rightStart]
    )
      compareAligned(first[leftStart++], second[rightStart++]);
    let suffix = 0;
    while (
      leftStart < leftEnd &&
      rightStart < rightEnd &&
      firstKeys[leftEnd - 1] === secondKeys[rightEnd - 1]
    ) {
      leftEnd--;
      rightEnd--;
      suffix++;
    }

    const height = leftEnd - leftStart + 1;
    const width = rightEnd - rightStart + 1;
    const cells = height * width;
    if (height === 1 || width === 1 || cells > remainingCells) {
      coarse ||= height > 1 && width > 1;
      removed = first.slice(leftStart, leftEnd);
      added = second.slice(rightStart, rightEnd);
    } else {
      remainingCells -= cells;
      const matrix = new Uint16Array(cells);
      for (let left = height - 2; left >= 0; left--) {
        for (let right = width - 2; right >= 0; right--) {
          matrix[left * width + right] =
            firstKeys[leftStart + left] === secondKeys[rightStart + right]
              ? matrix[(left + 1) * width + right + 1] + 1
              : Math.max(matrix[(left + 1) * width + right], matrix[left * width + right + 1]);
        }
      }
      let left = 0;
      let right = 0;
      while (left < height - 1 || right < width - 1) {
        if (
          left < height - 1 &&
          right < width - 1 &&
          firstKeys[leftStart + left] === secondKeys[rightStart + right]
        ) {
          flush();
          compareAligned(first[leftStart + left++], second[rightStart + right++]);
        } else if (
          left < height - 1 &&
          (right === width - 1 ||
            matrix[(left + 1) * width + right] >= matrix[left * width + right + 1])
        ) {
          removed.push(first[leftStart + left++]);
        } else {
          added.push(second[rightStart + right++]);
        }
      }
    }
    flush();
    for (let index = 0; index < suffix; index++)
      compareAligned(first[leftEnd + index], second[rightEnd + index]);
  }

  const anchors =
    (first.length + 1) * (second.length + 1) > maxAlignmentCells
      ? uniqueAnchors(firstKeys, secondKeys)
      : [];
  let left = 0;
  let right = 0;
  for (const anchor of anchors) {
    alignGap(left, right, anchor.left, anchor.right);
    compareAligned(first[anchor.left], second[anchor.right]);
    left = anchor.left + 1;
    right = anchor.right + 1;
  }
  alignGap(left, right, first.length, second.length);
  for (let index = 0; index < before.blocks.length - beforeEnd; index++)
    compareAligned(before.blocks[beforeEnd + index], after.blocks[afterEnd + index]);
  const rich = after.mode === "html";
  return {
    before,
    after,
    changes,
    coarse,
    linksChanged: rich ? JSON.stringify(before.links) !== JSON.stringify(after.links) : null,
    listsChanged: rich ? JSON.stringify(before.lists) !== JSON.stringify(after.lists) : null,
    stylesChanged: rich ? before.styles !== after.styles : null,
  };
}

export function roundtripPlainSnapshot(text: string): RoundtripSnapshot {
  if (text.length > 200_000)
    throw new Error("비교할 본문이 너무 깁니다. 20만 자 이하로 가져와 주세요.");
  const lines = text
    .replace(/\r\n?/g, "\n")
    .split(/\n+/)
    .filter((line) => line.trim());
  if (lines.length > 4000)
    throw new Error("비교할 구간이 너무 많습니다. 더 작은 구간으로 가져와 주세요.");
  return {
    mode: "plain",
    blocks: lines.map((text, index) => ({ index, text, code: false })),
    links: [],
    lists: [],
    styles: "",
  };
}
