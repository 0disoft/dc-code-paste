export type DcRenderedBlock = { readonly html: string; readonly bytes: number };

export type DcArticleFrame = { readonly open: string; readonly close: string };

export type DcRenderedArticle = DcArticleFrame & {
  readonly blocks: readonly DcRenderedBlock[];
  readonly bytes: number;
  toHtml(): string;
};

const encoder = new TextEncoder();

export function renderedDcBlock(html: string): DcRenderedBlock {
  return { html, bytes: encoder.encode(html).byteLength };
}

export function renderedDcArticle(
  blocks: readonly DcRenderedBlock[],
  { open, close }: DcArticleFrame = { open: "", close: "" },
): DcRenderedArticle {
  let html: string | undefined;
  return {
    open,
    close,
    blocks,
    bytes: blocks.reduce(
      (bytes, block) => bytes + block.bytes,
      encoder.encode(open + close).length,
    ),
    toHtml() {
      return (html ??= open + blocks.map((block) => block.html).join("") + close);
    },
  };
}
