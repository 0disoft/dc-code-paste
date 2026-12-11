<script lang="ts">
    import type { DcRenderedArticle } from "#lib/dc/export/rendered-article.ts";
    import {
        inspectPublicationPreview,
        publicationPreviewDocument,
        publicationProfiles,
        type PublicationDevice,
        type PublicationTone,
    } from "#lib/dc/publication-preview.ts";

    let { article, device, tone, ondevice, ontone }: {
        article: DcRenderedArticle;
        device: PublicationDevice;
        tone: PublicationTone;
        ondevice: (device: PublicationDevice) => void;
        ontone: (tone: PublicationTone) => void;
    } = $props();

    let frame = $state<HTMLIFrameElement>();
    let measured = $state.raw<{ html: string; result: ReturnType<typeof inspectPublicationPreview> }>();
    const width = $derived(publicationProfiles[device].width);
    const html = $derived(publicationPreviewDocument(article.toHtml(), device, tone));
    const result = $derived(measured?.html === html ? measured.result : undefined);
    const checkNames = { table: "첫 표", code: "첫 코드 블록" };

    function inspect(event: Event) {
        if (!frame || event.currentTarget !== frame) return;
        const doc = frame.contentDocument;
        if (!doc?.querySelector("article.post")) return;
        // The frame is a preview. Links should not navigate away from the article.
        doc.addEventListener("click", (event) => event.preventDefault());
        measured = { html, result: inspectPublicationPreview(doc, device, tone) };
    }
</script>

<section class="publication" aria-label="DC 게시 화면 점검">
    <div class="publication-tools">
        <div class="ui-segmented" role="group" aria-label="게시 화면 기기">
            <button type="button" class:is-active={device === "desktop"} aria-pressed={device === "desktop"} onclick={() => ondevice("desktop")}>PC 900px</button>
            <button type="button" class:is-active={device === "mobile"} aria-pressed={device === "mobile"} onclick={() => ondevice("mobile")}>모바일 웹 390px</button>
        </div>
        <div class="ui-segmented" role="group" aria-label="게시 화면 밝기">
            <button type="button" class:is-active={tone === "day"} aria-pressed={tone === "day"} onclick={() => ontone("day")}>주간</button>
            <button type="button" class:is-active={tone === "night"} aria-pressed={tone === "night"} onclick={() => ontone("night")}>야간</button>
        </div>
    </div>
    <p class="ui-hint">프로그램 코드 갤러리 공개 게시물의 PC·모바일 웹 본문 규칙을 적용했어요 (2026.12.11). 붙여넣기 결과는 편집기에서 가져와 비교할 수 있어요.</p>
    {#if result}
        <ul class="publication-checks" aria-label="게시 화면 점검 결과" aria-live="polite">
            <li class:is-warning={result.overflow}>
                {#if result.overflow}
                    {device === "desktop" ? "본문이 넘쳐 오른쪽이 잘릴 수 있어요." : "모바일 본문 폭을 넘는 부분이 있어요."}
                {:else}
                    본문 폭 안에 들어옵니다.
                {/if}
            </li>
            {#each result.checks as check (check.kind)}
                <li>
                    <button type="button" class="jump" onclick={() => check.element.scrollIntoView({ block: "center", inline: "nearest" })}>{checkNames[check.kind]}</button>
                    <span class:is-warning={check.contrast !== undefined && check.contrast < 4.5}>
                        {check.contrast === undefined ? "대비 측정 불가" : `글자 대비 최소 ${(Math.floor(check.contrast * 10) / 10).toFixed(1)}:1${check.contrast < 4.5 ? " · 낮은 대비" : ""}`}
                    </span>
                    {#if check.overflow}<span class="is-warning">· 가로 넘침</span>{/if}
                </li>
                {#if check.hasHeaders}
                    <li class="is-warning">PC 일반 붙여넣기 표본에서 표 머리글 서식이 달라졌어요. 머리글이 중요하면 HTML 원문 경로로 붙여넣고 비교해 보세요.</li>
                {/if}
            {/each}
        </ul>
    {/if}
    <div class="publication-scroll">
        {#key html}
        <iframe
            bind:this={frame}
            title="DC 게시 본문 미리보기"
            sandbox="allow-same-origin"
            srcdoc={html}
            onload={inspect}
            width={width}
        ></iframe>
        {/key}
    </div>
</section>

<style>
    .publication { display: grid; gap: 12px; min-width: 0; padding: 16px; }
    .publication-tools { display: flex; flex-wrap: wrap; gap: 8px; }
    .publication-checks { display: grid; gap: 4px; margin: 0; padding-inline-start: 20px; font-size: .85rem; }
    .publication-checks li { overflow-wrap: anywhere; }
    .is-warning { color: var(--danger); }
    .jump { margin-inline-end: 4px; padding: 0; border: 0; background: transparent; color: var(--accent); text-decoration: underline; cursor: pointer; }
    .publication-scroll { min-width: 0; overflow: auto; border: 1px solid var(--line); border-radius: 8px; background: var(--panel-2); }
    iframe { display: block; border: 0; height: clamp(340px, 60vh, 720px); margin-inline: auto; background: #fff; }
</style>
