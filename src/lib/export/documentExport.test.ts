import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream, PDFString, PDFHexString, decodePDFRawStream } from 'pdf-lib';
import { createStarterGraphic, demoteGraphicItem, serializeSmartGraphic, updateGraphicTitle } from '@/lib/smartGraphic';
import { serveExportAssets } from '@/test/exportAssets';
import { DEFAULT_DOCUMENT_FAMILY } from './fonts/catalog';
import { exportDocument } from './documentExport';
import { loadFontkit } from './fonts/fontkit';
import { obfuscateFont } from './fonts/embedding';
import { extractExportDocumentFromHtml } from './model';
import type { ExportFormat } from './types';

const TINY_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=';

let assets: ReturnType<typeof serveExportAssets>;
beforeEach(() => {
  assets = serveExportAssets();
});
afterEach(() => assets.restore());

function exportAs(format: ExportFormat, html: string, name = 'Doc', locale: 'en' | 'de' = 'en') {
  return exportDocument({ html, name, locale, format });
}

async function unzip(blob: Blob) {
  return JSZip.loadAsync(await blob.arrayBuffer());
}

/** The print block of an exported stylesheet (the last `@media print` section). */
function insidePrintBlock(html: string): string {
  return html.slice(html.indexOf('@media print{') + '@media print{'.length).replace(/\n\}\n[\s\S]*$/, '');
}

/** The document's default family, as the exported CSS names it. */
const documentFamily = () => DEFAULT_DOCUMENT_FAMILY;

function expectWellFormedXml(xml: string | undefined) {
  expect(xml).toBeTruthy();
  const parsed = new DOMParser().parseFromString(xml as string, 'application/xml');
  expect(parsed.getElementsByTagName('parsererror')).toHaveLength(0);
}

describe('extractExportDocumentFromHtml', () => {
  it('resolves document direction from the first strong character', () => {
    const direction = (html: string) =>
      extractExportDocumentFromHtml({ html, name: 'Doc', locale: 'en' }).direction;
    expect(direction('<p>English text</p>')).toBe('ltr');
    expect(direction('<p>123 مرحبا</p>')).toBe('rtl');
    expect(direction('<p>١٢٣ مرحبا</p>')).toBe('rtl');
    expect(direction('<p>123 456</p>')).toBe('ltr');
  });

  it('extracts structured blocks, links, marks, nested lists, tables and images', () => {
    const model = extractExportDocumentFromHtml({
      html: `
        <h1>Title</h1>
        <p><strong>Bold</strong> <a href="https://example.com" title="Example">Link</a> <mark>Marked</mark></p>
        <blockquote><p>Quote</p><ul><li>Inside</li></ul></blockquote>
        <pre><code>const x = 1;
next()</code></pre>
        <ol start="4"><li>First<ul><li>Nested</li></ul></li></ol>
        <table><colgroup><col style="width: 120px"><col></colgroup><tr><th colspan="2">Head</th></tr><tr><td rowspan="2" data-background-color="#1e40af" style="background-color: #1e40af; color: #f8fafc">A</td><td>B</td></tr></table>
        <img src="${TINY_PNG}" alt="Dot" data-width="50" data-align="right">
        <div data-lwrite-graphic='${serializeSmartGraphic(updateGraphicTitle(createStarterGraphic('process-chevron'), 'Plan'))}'></div>
      `,
      name: 'Fixture',
      locale: 'en',
    });
    const [heading, paragraph, quote, code, list, table, image, graphic] = model.blocks;

    expect(heading).toMatchObject({ type: 'heading', level: 1 });
    expect(paragraph).toMatchObject({
      type: 'paragraph',
      runs: expect.arrayContaining([
        expect.objectContaining({ text: 'Bold', marks: expect.objectContaining({ bold: true }) }),
        expect.objectContaining({ text: 'Link', link: expect.objectContaining({ href: 'https://example.com' }) }),
        // A plain <mark> renders with the browser's default yellow.
        expect.objectContaining({ text: 'Marked', marks: expect.objectContaining({ highlight: '#FFFF00' }) }),
      ]),
    });
    expect(quote).toMatchObject({
      type: 'blockquote',
      blocks: [expect.objectContaining({ type: 'paragraph' }), expect.objectContaining({ type: 'list' })],
    });
    expect(code).toEqual({ type: 'code-block', text: 'const x = 1;\nnext()' });
    expect(list).toMatchObject({
      type: 'list',
      ordered: true,
      start: 4,
      items: [{ blocks: [expect.objectContaining({ type: 'paragraph' }), expect.objectContaining({ type: 'list', ordered: false })] }],
    });
    expect(table).toMatchObject({
      type: 'table',
      columnWidths: [120, null],
      rows: [
        { cells: [expect.objectContaining({ header: true, colSpan: 2 })] },
        { cells: [expect.objectContaining({ rowSpan: 2, backgroundColor: '#1e40af', color: 'rgb(248, 250, 252)' }), expect.anything()] },
      ],
    });
    expect(image).toMatchObject({ type: 'image', alt: 'Dot', widthPercent: 50, align: 'right', float: 'right' });
    expect(graphic).toMatchObject({ type: 'graphic', layoutId: 'process-chevron', title: 'Plan', model: expect.objectContaining({ title: 'Plan' }) });
  });

  const runsOf = (html: string) => {
    const [block] = extractExportDocumentFromHtml({ html, name: 'Doc', locale: 'en' }).blocks;
    return block.type === 'paragraph' ? block.runs : [];
  };

  it('keeps every link the editor accepts, including fragments and relative paths', () => {
    const hrefs = ['#section', '/privacy', './notes.txt', '../shared/plan.odt', 'https://example.com/', 'mailto:a@example.com'];
    const runs = runsOf(`<p>${hrefs.map((href) => `<a href="${href}">${href}</a> `).join('')}<a href="javascript:alert(1)">x</a></p>`);
    expect(runs.filter((run) => run.link).map((run) => run.link?.href)).toEqual(hrefs);
  });

  it('passes styles of table cells and other containers on to their text', () => {
    const [table] = extractExportDocumentFromHtml({
      html: '<table><tr><td style="color: red; font-family: Inter; font-size: 20px"><p>Styled</p></td><td data-background-color="#1e40af" style="background-color: #1e40af; color: #f8fafc"><p>Filled</p></td></tr></table><ul style="font-style: italic"><li><p>Item</p></li></ul>',
      name: 'Doc',
      locale: 'en',
    }).blocks;
    if (table.type !== 'table') throw new Error('expected a table');
    const [styled, filled] = table.rows[0].cells;
    const cellRun = (cell: typeof styled) => (cell.blocks[0].type === 'paragraph' ? cell.blocks[0].runs[0] : undefined);
    expect(cellRun(styled)?.marks).toEqual({ color: 'red', fontFamily: 'Inter', fontSize: '20px' });
    // A filled cell's contrast ink stays the cell color, and its fill is no text highlight.
    expect(cellRun(filled)?.marks).toEqual({});
    expect(filled.color).toBe('rgb(248, 250, 252)');
  });

  it('keeps line breaks of code blocks and private-use characters in text', () => {
    const blocks = extractExportDocumentFromHtml({ html: '<pre><code>one<br>two</code></pre><p>Icon \uE000 here</p>', name: 'Doc', locale: 'en' }).blocks;
    expect(blocks[0]).toEqual({ type: 'code-block', text: 'one\ntwo' });
    expect(blocks[1]).toMatchObject({ runs: [{ text: 'Icon \uE000 here' }] });
  });

  it('reads every <col> width when cells carry no colwidth', () => {
    const [table] = extractExportDocumentFromHtml({
      html: '<table><colgroup><col style="width: 120px"><col style="width: 200px"></colgroup><tr><td>A</td><td>B</td></tr></table>',
      name: 'Doc',
      locale: 'en',
    }).blocks;
    if (table.type !== 'table') throw new Error('expected a table');
    expect(table.columnWidths).toEqual([120, 200]);
  });

  it('reads <col> widths beyond the first row when later rows are wider', () => {
    const [table] = extractExportDocumentFromHtml({
      html: '<table><colgroup><col style="width: 120px"><col style="width: 200px"><col style="width: 80px"></colgroup><tr><td colspan="1">A</td></tr><tr><td>B</td><td>C</td><td>D</td></tr></table>',
      name: 'Doc',
      locale: 'en',
    }).blocks;
    if (table.type !== 'table') throw new Error('expected a table');
    expect(table.columnWidths).toEqual([120, 200, 80]);
  });

  it('drops tables without cells, which render as nothing', () => {
    const blocks = extractExportDocumentFromHtml({
      html: '<p>Before</p><table></table><table><tbody><tr></tr></tbody></table><p>After</p>',
      name: 'Doc',
      locale: 'en',
    }).blocks;
    expect(blocks.map((block) => block.type)).toEqual(['paragraph', 'paragraph']);
  });
});

describe('links in editable formats', () => {
  const LINKS = '<p><a href="https://example.com/">Web</a> <a href="./notes.txt">Sibling</a> <a href="../up/plan.odt">Parent</a> <a href="/root">Root</a> <a href="#details">Fragment</a> <a href="#top">Top</a></p>';
  // LWrite documents carry no element ids, so `#details` has no target in any format.
  const deadFragment = [expect.objectContaining({ code: 'link-not-supported-by-format', detail: '#details' })];

  it('DOCX: relative paths as relationships, #top to a bookmark at the start', async () => {
    const result = await exportAs('docx', LINKS);
    const zip = await unzip(result.blob);
    const rels = (await zip.file('word/_rels/document.xml.rels')?.async('string')) ?? '';
    ['https://example.com/', './notes.txt', '../up/plan.odt', '/root'].forEach((target) =>
      expect(rels).toContain(`Target="${target}" TargetMode="External"`),
    );
    const document = (await zip.file('word/document.xml')?.async('string')) ?? '';
    expect(document).toContain('<w:hyperlink w:anchor="top"');
    expect(document).toMatch(/<w:body><w:p><w:pPr>.*?<\/w:pPr><w:bookmarkStart w:id="0" w:name="top"\/><w:bookmarkEnd w:id="0"\/>/);
    // The dead fragment keeps the link's look as plain text.
    expect(document.match(/<w:hyperlink /g)).toHaveLength(5);
    expect(document).toMatch(/<w:r><w:rPr>[^]*?<w:u w:val="single"\/>[^]*?<\/w:rPr><w:t xml:space="preserve">Fragment<\/w:t><\/w:r>/);
    expect(result.warnings).toEqual(deadFragment);
  });

  it('ODT: paths relative to the file climb out of the package; #top has a bookmark', async () => {
    const result = await exportAs('odt', LINKS);
    const content = (await (await unzip(result.blob)).file('content.xml')?.async('string')) ?? '';
    const hrefs = Array.from(content.matchAll(/<text:a [^>]*xlink:href="([^"]+)"/g), (match) => match[1]);
    expect(hrefs).toEqual(['https://example.com/', '../notes.txt', '../../up/plan.odt', '/root', '#top']);
    expect(content).toContain('<text:bookmark text:name="top"/>');
    expect(result.warnings).toEqual(deadFragment);
  });

  it('RTF: hyperlink fields for paths, #top to a bookmark at the start', async () => {
    const result = await exportAs('rtf', LINKS);
    const rtf = await result.blob.text();
    ['https://example.com/', './notes.txt', '../up/plan.odt', '/root'].forEach((target) => expect(rtf).toContain(`HYPERLINK "${target}"`));
    expect(rtf).toContain('HYPERLINK \\\\l "top"');
    // Inside the first paragraph, after its properties, as Word writes bookmarks.
    expect(rtf).toMatch(/\\pard\\plain[^ {]* \{\\\*\\bkmkstart top\}\{\\\*\\bkmkend top\}\{\\field/);
    expect(rtf.match(/bkmkstart/g)).toHaveLength(1);
    // Graphic outlines further down render in document order, after the first paragraph.
    const graphic = `<div data-lwrite-graphic='${serializeSmartGraphic(createStarterGraphic('process-chevron'))}'></div>`;
    const later = await (await exportAs('rtf', `<p>First</p>${graphic}<p><a href="#top">Top</a></p>`)).blob.text();
    expect(later).toMatch(/ \{\\\*\\bkmkstart top\}\{\\\*\\bkmkend top\}\{[^}]*First\}/);
    expect(rtf).not.toContain('details');
    expect(result.warnings).toEqual([...deadFragment, expect.objectContaining({ code: 'font-not-embedded' })]);
  });

  it('PDF: URI actions for paths, the start for #top, and a warning for other fragments', async () => {
    const result = await exportAs('pdf', LINKS);
    const pdf = await PDFDocument.load(await result.blob.arrayBuffer(), { updateMetadata: false });
    const actions = (pdf.getPage(0).node.Annots()?.asArray() ?? []).map((ref) => pdf.context.lookup(ref, PDFDict).lookup(PDFName.of('A'), PDFDict));
    const uris = actions.map((action) => {
      const uri = action.get(PDFName.of('URI'));
      return uri instanceof PDFString || uri instanceof PDFHexString ? uri.decodeText() : action.get(PDFName.of('S'))?.toString();
    });
    expect(uris).toEqual(['https://example.com/', './notes.txt', '../up/plan.odt', '/root', '/GoTo']);
    expect(result.warnings).toEqual(deadFragment);
  });
});


describe('TXT export', () => {
  it('keeps structure readable: headings, blank lines and link addresses', async () => {
    const result = await exportAs(
      'txt',
      '<h1>Title</h1><p onclick="alert(1)">See <a href="https://example.com">example</a></p><script>alert(1)</script>',
      'My Report',
    );
    await expect(result.blob.text()).resolves.toBe('Title\n=====\n\nSee example (https://example.com)');
    expect(result.fileName).toBe('My Report.txt');
    expect(result.blob.type).toBe('text/plain');
    expect(result.warnings).toEqual([]);
  });

  it('aligns table columns, separates header rows and spans merged cells', async () => {
    const plain = await exportAs('txt', '<table><tr><th>Name</th><th>Qty</th></tr><tr><td>Apples</td><td>3</td></tr></table>', 'Inventory');
    await expect(plain.blob.text()).resolves.toBe('Name   | Qty\n-------+----\nApples | 3');

    const merged = await exportAs('txt', '<table><tr><td colspan="2">Wide heading text</td></tr><tr><td>A</td><td>B</td></tr></table>');
    await expect(merged.blob.text()).resolves.toBe('Wide heading text\nA | B');
  });

  it('indents lists, quotes and code', async () => {
    const result = await exportAs(
      'txt',
      '<ol start="3"><li><p>Three</p><ul><li>Inner</li></ul></li></ol><blockquote><p>Quoted</p><p>Again</p></blockquote><pre><code>if (a) {\n\treturn;\n}</code></pre><hr>',
    );
    await expect(result.blob.text()).resolves.toBe(
      ['3. Three', '   - Inner', '', '> Quoted', '>', '> Again', '', '    if (a) {', '        return;', '    }', '', '-'.repeat(40)].join('\n'),
    );
    const nested = await exportAs('txt', '<ul><li><p>A</p><ul><li><p>B</p><ol><li><p>C</p><p>C2</p></li></ol></li></ul></li><li><p>D</p></li></ul>');
    await expect(nested.blob.text()).resolves.toBe(['- A', '  - B', '    1. C', '', '       C2', '- D'].join('\n'));
  });

  it('exports leftover smart diagrams as readable text', async () => {
    const result = await exportAs('txt', '<div data-smart-diagram="true" data-template="process" data-title="Plan" data-items="A|B"></div>', 'Plan');
    await expect(result.blob.text()).resolves.toBe('Plan: A -> B');
    expect(result.warnings).toEqual([]);
  });
});

describe('HTML export', () => {
  it('writes a complete, sanitized, self-contained document', async () => {
    const result = await exportAs('html', '<p>Safe <strong>bold</strong></p><script>alert(1)</script>', 'Page', 'de');
    const html = await result.blob.text();
    expect(html).toContain('<html lang="de">');
    expect(html).toContain('<p>Safe <strong>bold</strong></p>');
    expect(html).not.toContain('<script>');
    expect(html).toContain('Content-Security-Policy');
    expect(result.fileName).toBe('Page.html');
    expect(result.blob.type).toBe('text/html');
    expect(result.warnings).toEqual([]);
  });

  it('wraps code blocks like the editor instead of clipping long lines', async () => {
    const result = await exportAs('html', '<pre><code>const longLine = "a".repeat(200)</code></pre>');
    const html = await result.blob.text();
    expect(html).toContain('white-space:pre-wrap');
    expect(html).not.toContain('white-space:pre}');
  });

  it('embeds only the font files the text needs, as data URLs', async () => {
    const result = await exportAs('html', '<p>Plain <strong>latin</strong> text</p><p><span style="font-family: Inter">Zażółć</span></p>');
    const html = await result.blob.text();
    // DM Sans (body) latin subset, Inter latin and latin-ext (for ż, ł, ć).
    const rules = html.match(/@font-face\{[^}]*\}/g) ?? [];
    const families = rules.map((rule) => rule.match(/font-family:'([^']+)'/)?.[1]);
    expect(families.filter((family) => family === 'DM Sans')).toHaveLength(1);
    expect(families.filter((family) => family === 'Inter')).toHaveLength(2);
    rules.forEach((rule) => expect(rule).toContain('src:url(data:font/woff2;base64,'));
    // Weights that share one variable font file are one rule with a range.
    expect(rules.find((rule) => rule.includes("'DM Sans'"))).toMatch(/font-weight:\d+ \d+/);
    // Nothing is loaded from elsewhere when the file is opened.
    expect(html).not.toMatch(/url\((?!data:)/);
    expect(html).not.toContain('/fonts/');
    expect(assets.requests.filter((url) => url.includes('cyrillic'))).toEqual([]);
    // Each embedded family carries its license with the copyright notice.
    expect(html).toMatch(/\/\*! DM Sans\n\nCopyright 2014 The DM Sans Project Authors[^]*SIL Open Font License[^]*\*\/\n@font-face\{font-family:'DM Sans'/);
    expect(html).toMatch(/\/\*! Inter\n\nCopyright 2020 The Inter Project Authors/);
  });

  it('mirrors the editor document styles', async () => {
    const html = await (await exportAs('html', '<h2>Section</h2><p>Text</p>')).blob.text();
    expect(html).toContain('white-space:break-spaces');
    expect(html).toContain('font-variant-ligatures:none');
    expect(html).toMatch(/h2\{font-size:28px;font-weight:600;line-height:1\.3/);
    expect(html).toContain('.lwrite-document li>p{margin:0}');
    expect(html).toContain('.lwrite-document :is(th,td)>:first-child{margin-top:0}');
  });

  it('follows the content direction like the editor (dir="auto", start-side quotes and lists)', async () => {
    const html = await (await exportAs('html', '<p>مرحبا</p><blockquote><p>اقتباس</p></blockquote>')).blob.text();
    expect(html).toContain('<main class="lwrite-document" dir="auto">');
    expect(html).toMatch(/blockquote\{[^}]*border-inline-start:/);
    expect(html).toMatch(/ul,ol\{[^}]*padding-inline-start:/);
    expect(html).not.toMatch(/(?:padding|border)-left:/);
    // Graphic scenes are captured in the document's direction, so their
    // start/end text anchors must resolve the same way in the exported SVG.
    expect(html).toMatch(/svg\.lwrite-graphic-drawing\{[^}]*direction:rtl/);
    const ltr = await (await exportAs('html', '<p>English</p>')).blob.text();
    expect(ltr).toMatch(/svg\.lwrite-graphic-drawing\{[^}]*direction:ltr/);
  });

  it('writes right-to-left paragraphs, runs and tables into office formats', async () => {
    const source =
      '<h1>مرحبا</h1><p>نص <strong>عريض</strong> 123</p><ul><li>عنصر</li></ul><table><tr><th>عنوان</th><td>خلية</td></tr></table>';

    const docx = await unzip((await exportAs('docx', source)).blob);
    const documentXml = (await docx.file('word/document.xml')?.async('string')) ?? '';
    expect(documentXml).toContain('<w:bidi/>');
    expect(documentXml).toContain('<w:rtl/>');
    expect(documentXml).toContain('<w:bidiVisual/>');
    const numbering = (await docx.file('word/numbering.xml')?.async('string')) ?? '';
    expect(numbering).toContain('<w:lvlJc w:val="right"/>');
    expect(numbering).toContain('w:right=');

    const odt = await unzip((await exportAs('odt', source)).blob);
    const styles = (await odt.file('styles.xml')?.async('string')) ?? '';
    const content = (await odt.file('content.xml')?.async('string')) ?? '';
    expect(styles).toContain('style:writing-mode="rl-tb"');
    expect(content).toContain('style:writing-mode="rl-tb"');

    const rtf = await (await exportAs('rtf', source)).blob.text();
    expect(rtf).toContain('\\rtlpar');
    expect(rtf).toContain('\\rtlch');
    expect(rtf).toContain('\\qr');
    expect(rtf).toContain('\\leveljc2');
    expect(rtf).toContain('\\rtlrow');
  });

  it('embeds data images and links remote images it cannot download instead of loading them', async () => {    const result = await exportAs('html', `<img src="${TINY_PNG}" alt="Dot"><img src="https://images.example/remote.png" alt="Remote">`);
    const html = await result.blob.text();
    expect(html).toContain(`src="${TINY_PNG}"`);
    expect(html).not.toContain('src="https://images.example');
    expect(html).toContain('<p><a href="https://images.example/remote.png" rel="noopener noreferrer">[Image: Remote]</a></p>');
    expect(html).toContain("img-src data:;");
    expect(result.warnings.map((warning) => warning.code)).toEqual(['image-not-embedded']);
  });

  it('keeps Smart Graphics editable after re-import', async () => {
    const graphic = updateGraphicTitle(createStarterGraphic('process-chevron'), 'Launch');
    const source = `<div data-lwrite-graphic='${serializeSmartGraphic(graphic)}'></div>`;
    const result = await exportAs('html', source, 'Graphic');
    const html = await result.blob.text();
    expect(html).toContain('data-lwrite-graphic');
    // Without a browser renderer (jsdom) the stored outline is the fallback.
    expect(html).toContain('<ul>');
    expect(result.warnings.map((warning) => warning.code)).toEqual(['graphic-layout-simplified']);

    const body = new DOMParser().parseFromString(html, 'text/html').querySelector('main')?.innerHTML ?? '';
    const reimported = extractExportDocumentFromHtml({ html: body, name: 'Graphic', locale: 'en' });
    expect(reimported.blocks[0]).toMatchObject({ type: 'graphic', title: 'Launch', model: graphic });
  });

  it('escapes document-level HTML attributes as well as document content', async () => {
    const result = await exportDocument({
      html: '<p>Safe</p>',
      name: '<script>bad</script>',
      locale: 'en" onclick="bad()' as 'en',
      format: 'html',
    });
    const doc = new DOMParser().parseFromString(await result.blob.text(), 'text/html');
    expect(doc.documentElement.hasAttribute('onclick')).toBe(false);
    expect(doc.querySelector('script')).toBeNull();
    expect(doc.title).toBe('<script>bad</script>');
  });

  it('promotes leading header rows into a thead so every printed page repeats them', async () => {
    const source =
      '<table><tr><th><p>Head A</p></th><th><p>Head B</p></th></tr><tr><td><p>Body A</p></td><td><p>Body B</p></td></tr></table>';
    const doc = new DOMParser().parseFromString(await (await exportAs('html', source)).blob.text(), 'text/html');
    const table = doc.querySelector('table') as HTMLTableElement;
    expect(table.querySelector('thead tr th p')?.textContent).toBe('Head A');
    expect(table.tHead?.rows).toHaveLength(1);
    expect(table.tBodies[0]?.rows).toHaveLength(1);

    // A row that mixes header and body cells opens the body, not a header group.
    const mixed = await (
      await exportAs('html', '<table><tr><th><p>Head</p></th><td><p>Body</p></td></tr><tr><td><p>Body</p></td><td><p>Body</p></td></tr></table>')
    ).blob.text();
    expect(new DOMParser().parseFromString(mixed, 'text/html').querySelector('table thead')).toBeNull();

    // A rowspan across two header rows stays a header: the span ends inside
    // the two-row group, so both rows repeat.
    const span = await (
      await exportAs(
        'html',
        '<table><tr><th rowspan="2"><p>Head</p></th><th><p>Head 2</p></th></tr><tr><th><p>Head 3</p></th><th><p>Head 4</p></th></tr><tr><td><p>Body</p></td><td><p>Body</p></td></tr></table>',
      )
    ).blob.text();
    const spanTable = new DOMParser().parseFromString(span, 'text/html').querySelector('table') as HTMLTableElement;
    expect(spanTable.tHead?.rows).toHaveLength(2);
    expect(spanTable.tBodies[0]?.rows).toHaveLength(1);

    // A rowspan reaching past the header group stays in the body (a thead row
    // must not own cells of the body).
    const spanPast = await (
      await exportAs(
        'html',
        '<table><tr><th rowspan="2"><p>Head</p></th><th><p>Head</p></th></tr><tr><td><p>Body</p></td><td><p>Body</p></td></tr><tr><td><p>Body</p></td><td><p>Body</p></td></tr></table>',
      )
    ).blob.text();
    expect(new DOMParser().parseFromString(spanPast, 'text/html').querySelector('table thead')).toBeNull();

    // A table of only header rows has no body to repeat them for (the galley's rule).
    const headersOnly = await (
      await exportAs('html', '<table><tr><th><p>Head</p></th></tr></table>')
    ).blob.text();
    expect(new DOMParser().parseFromString(headersOnly, 'text/html').querySelector('table thead')).toBeNull();
  });

  it('prints the pagination and paper rules the PDF export lives by', async () => {
    const en = await (await exportAs('html', '<p>Text</p>')).blob.text();
    // Responsive overrides are screen-only: the print layout always uses the
    // paper's own geometry, never a viewport's.
    expect(en).toContain('@media screen and (max-width:639px)');
    expect(en).toContain('@media screen and (max-width:479px)');
    expect(en).not.toMatch(/@media \(max-width/);
    // Paragraphs and code blocks keep at least two lines on either side of a
    // page break: code flows between them like the PDF's line atoms.
    expect(en).toContain('p,li,pre{orphans:2;widows:2}');
    // Rows taller than a page fragment like the PDF's split rows.
    expect(en).toContain('tr[data-lwrite-breakable]{break-inside:auto}');
    // Backgrounds print without the browser's background-graphics switch.
    expect(en).toContain('-webkit-print-color-adjust:exact;print-color-adjust:exact');
    // Letter content: 624px wide, 864px tall; oversized content scales like the PDF.
    expect(insidePrintBlock(en)).toContain('img{max-height:832px;object-fit:contain}');
    expect(insidePrintBlock(en)).toContain('svg.lwrite-graphic-drawing{max-height:774px}');
    // Links underline like the editor (and the PDF's constant offset).
    expect(en).toMatch(/a\{color:#2E3D52;text-decoration:underline;text-underline-offset:3px;font-weight:500\}/);

    const de = await (await exportAs('html', '<p>Text</p>', 'Doc', 'de')).blob.text();
    const dePrint = insidePrintBlock(de);
    // A4 content: 604.72px wide, 933.53px tall.
    expect(dePrint).toContain('img{max-height:901.53px;object-fit:contain}');
    expect(dePrint).toContain('svg.lwrite-graphic-drawing{max-height:843.53px}');
    expect(de).toContain('@page{size:595.28pt 841.89pt;margin:70.87pt}');
  });

  it('scales resized tables to the paper like the PDF export, without touching the file', async () => {    const source =
      '<table style="width:657px"><colgroup><col style="width:219px"><col style="width:438px"></colgroup><tr><th><p>Head A</p></th><th><p>Head B</p></th></tr><tr><td><p>Body</p></td><td><p>Body</p></td></tr></table>';
    const printDocument = await exportDocument({ html: source, name: 'Doc', locale: 'en', format: 'html', paper: true });
    const printed = new DOMParser().parseFromString(await printDocument.blob.text(), 'text/html');
    const printedTable = printed.querySelector('table') as HTMLTableElement;
    expect(printedTable.style.width).toBe('100%');
    const printedCols = Array.from(printedTable.querySelectorAll(':scope > colgroup > col')).map(
      (column) => (column as HTMLElement).style.width,
    );
    // Proportional columns of the declared 219+438px across the 624px page.
    expect(printedCols).toEqual(['33.3333%', '66.6667%']);
    expect(printDocument.warnings).toEqual([]);

    const fileExport = await exportAs('html', source);
    const file = new DOMParser().parseFromString(await fileExport.blob.text(), 'text/html');
    const table = file.querySelector('table') as HTMLTableElement;
    // A file opened on a screen keeps the editor's table metrics.
    expect(table.style.width).toBe('657px');
    expect(Array.from(table.querySelectorAll(':scope > colgroup > col')).map((column) => (column as HTMLElement).style.width)).toEqual([
      '219px',
      '438px',
    ]);
  });

  it('embeds the PDF fallback font for characters the selected fonts lack', async () => {
    const greek = await (await exportAs('html', '<p>Ελληνικά κείμενο</p>')).blob.text();
    // The bundled Noto Sans covers what the latin subsets cannot, like the
    // PDF export does; nothing is embedded for plain latin text.
    expect(greek).toMatch(/@font-face\{font-family:'Noto Sans';font-style:normal;font-weight:400;src:url\(data:font\/woff2;base64,/);
    // The fallback rule carries no unicode-range, so it is the one rule whose
    // format hint ends the rule.
    expect(greek).toMatch(/format\('woff2'\)\}/);
    expect(greek).toContain(`font-family:'${documentFamily()}', 'Noto Sans', ui-sans-serif`);
    const latin = await (await exportAs('html', '<p>Plain latin words</p>')).blob.text();
    expect(latin).not.toMatch(/font-family:'Noto Sans'/);
    expect(latin).not.toMatch(/NotoSans-Regular/);
    // A document with italic text needs both fallback faces: upright text
    // must not borrow the italic one.
    const mixed = await (await exportAs('html', '<p>Ελληνικά <em>κείμενο</em></p>')).blob.text();
    expect(mixed).toMatch(/@font-face\{font-family:'Noto Sans';font-style:normal;font-weight:400;src:url\(data:font\/woff2;base64,/);
    expect(mixed).toMatch(/@font-face\{font-family:'Noto Sans';font-style:italic;font-weight:400;src:url\(data:font\/woff2;base64,/);
    // The bundled Noto Sans is latin/greek/cyrillic only: no dead weight
    // embedded for scripts it cannot draw (the browser keeps falling back).
    const arabic = await (await exportAs('html', '<p>نص عربي</p>')).blob.text();
    expect(arabic).toContain(`font-family:'${documentFamily()}', 'Noto Sans', ui-sans-serif`);
    expect(arabic).not.toMatch(/@font-face\{font-family:'Noto Sans'/);
  });

});

describe('RTF export', () => {
  it('writes fonts, colors, Unicode, headings, links and page size', async () => {
    const result = await exportAs(
      'rtf',
      '<h1>Grüße</h1><p>Ω <span style="color: #b91c1c">red</span> <mark data-color="#bbf7d0" style="background-color: #bbf7d0">mark</mark> <a href="https://example.com/?q=1">link</a> 🚀</p>',
      'Unicode',
    );
    const rtf = await result.blob.text();
    expect(rtf.startsWith('{\\rtf1\\ansi')).toBe(true);
    expect(rtf).toContain('{\\f0\\fswiss\\fcharset0\\fprq2 DM Sans;}');
    expect(rtf).toContain('\\red185\\green28\\blue28;');
    expect(rtf).toContain('Gr\\u252?\\u223?e');
    expect(rtf).toContain('\\u937?');
    // Characters outside the BMP are written as UTF-16 surrogate pairs.
    expect(rtf).toContain('\\u-10179?\\u-8576?');
    expect(rtf).toMatch(/\\s1\\outlinelevel0\\keepn/);
    expect(rtf).toMatch(/\\chshdng0\\chcbpat\d+ mark/);
    expect(rtf).toContain('{\\field{\\*\\fldinst{HYPERLINK "https://example.com/?q=1"}}');
    expect(rtf).toContain('\\paperw12240\\paperh15840');
    expect(result.blob.type).toBe('application/rtf');
    expect(result.warnings.map((warning) => warning.code)).toEqual(['font-not-embedded']);

    const a4 = await (await exportAs('rtf', '<p>A4</p>', 'A4', 'de')).blob.text();
    expect(a4).toContain('\\paperw11906\\paperh16838');
    expect(a4).toContain('\\deflang1031');
  });

  it('writes native tables with merged cells, fills and header rows', async () => {
    const result = await exportAs(
      'rtf',
      '<table><tr><th colspan="2">Head</th></tr><tr><td rowspan="2" data-background-color="#fef08a" style="background-color: #fef08a">A</td><td>B</td></tr><tr><td>C</td></tr></table>',
    );
    const rtf = await result.blob.text();
    expect(rtf.match(/\\trowd/g)).toHaveLength(3);
    expect(rtf.match(/\\row\b/g)).toHaveLength(3);
    expect(rtf).toContain('\\trhdr');
    expect(rtf).toContain('\\clvmgf');
    expect(rtf).toContain('\\clvmrg');
    expect(rtf).toContain('\\red254\\green240\\blue138;');
    expect(rtf).toMatch(/\\intbl[^]*?A\}\\cell/);
    expect(result.warnings.map((warning) => warning.code)).not.toContain('table-layout-simplified');
  });

  it('writes list numbering and embedded pictures', async () => {
    const result = await exportAs(
      'rtf',
      `<ol start="4"><li>Fourth<ul><li>Bullet</li></ul></li></ol><img src="${TINY_PNG}" alt="Dot" data-width="25"><img src="${TINY_PNG}" alt="Side" data-align="left"><p>Wraps</p>`,
    );
    const rtf = await result.blob.text();
    expect(rtf).toContain('{\\*\\listtable');
    expect(rtf).toContain('\\levelstartat4');
    expect(rtf).toMatch(/\\ls1\\ilvl0/);
    expect(rtf).toMatch(/\\ls2\\ilvl1/);
    expect(rtf).toContain('\\pngblip\\picw1\\pich1');
    expect(rtf).toContain('{\\sp{\\sn wzDescription}{\\sv Dot}}');
    // Floating images are positioned frames that the next paragraph wraps around.
    expect(rtf).toMatch(/\\phmrg\\posx\d+\\pvpara\\posy\d+\\absw\d+/);
  });
});

describe('DOCX export', () => {
  it('builds package relationships, media, links, numbering and well-formed parts', async () => {
    const result = await exportAs(
      'docx',
      `<h1>Title</h1><p><a href="https://example.com">Example</a></p><ol start="4"><li>Fourth</li></ol><img src="${TINY_PNG}" alt="Dot" data-width="25">`,
      'Docx',
    );
    const zip = await unzip(result.blob);
    const documentXml = await zip.file('word/document.xml')?.async('string');
    const relsXml = await zip.file('word/_rels/document.xml.rels')?.async('string');
    const numberingXml = await zip.file('word/numbering.xml')?.async('string');
    const contentTypes = await zip.file('[Content_Types].xml')?.async('string');

    expect(documentXml).toContain('<w:hyperlink r:id=');
    expect(documentXml).toContain('<w:drawing>');
    expect(documentXml).toContain('descr="Dot"');
    expect(documentXml).toContain('<w:pStyle w:val="Heading1"/>');
    expect(relsXml).toContain('relationships/hyperlink');
    expect(relsXml).toContain('relationships/image');
    expect(numberingXml).toContain('<w:startOverride w:val="4"/>');
    expect(contentTypes).toContain('ContentType="image/png"');
    expect(zip.file('word/media/image1.png')).toBeTruthy();
    for (const path of Object.keys(zip.files).filter((name) => name.endsWith('.xml') || name.endsWith('.rels'))) {
      expectWellFormedXml(await zip.file(path)?.async('string'));
    }
    expect(result.warnings).toEqual([]);
  });

  it('embeds the document fonts as obfuscated static instances', async () => {
    const result = await exportAs('docx', '<p>Regular <strong>bold</strong> <span style="font-family: Lora">serif</span></p>');
    const zip = await unzip(result.blob);
    const fontTable = (await zip.file('word/fontTable.xml')?.async('string')) ?? '';
    const fontRels = (await zip.file('word/_rels/fontTable.xml.rels')?.async('string')) ?? '';
    const settings = await zip.file('word/settings.xml')?.async('string');
    expect(settings).toContain('<w:embedTrueTypeFonts/>');
    expect(fontTable).toMatch(/<w:font w:name="DM Sans">.*<w:embedRegular r:id="rId\d+" w:fontKey="\{[0-9A-F-]+\}"\/><w:embedBold/);
    expect(fontTable).toContain('<w:font w:name="Lora">');

    // De-obfuscating with the key yields a TrueType font with the used characters.
    const [, relationshipId, key] = fontTable.match(/<w:font w:name="DM Sans">.*?<w:embedRegular r:id="(rId\d+)" w:fontKey="(\{[^"]+\})"/) ?? [];
    const target = fontRels.match(new RegExp(`Id="${relationshipId}"[^>]*Target="([^"]+)"`))?.[1];
    const obfuscated = await zip.file(`word/${target}`)?.async('uint8array');
    expect(obfuscated).toBeTruthy();
    const bytes = obfuscateFont(obfuscated as Uint8Array, key);
    const fontkit = await loadFontkit();
    const font = fontkit.create(bytes);
    expect(font.familyName).toBe('DM Sans');
    expect(font.hasGlyphForCodePoint('R'.codePointAt(0) as number)).toBe(true);
  });

  it('writes merged cells, cell colors, alignment and hidden borders', async () => {
    const result = await exportAs(
      'docx',
      `<table data-borders="hidden"><tr><td rowspan="2" style="text-align: center">A</td><td data-background-color="#1e40af" style="background-color: #1e40af; color: #f8fafc">B</td></tr><tr><td>C</td></tr></table>`,
    );
    const documentXml = (await (await unzip(result.blob)).file('word/document.xml')?.async('string')) ?? '';
    expect(documentXml).toContain('w:val="restart"');
    expect(documentXml).toContain('<w:vMerge/>');
    expect(documentXml).toContain('<w:jc w:val="center"/>');
    expect(documentXml).toContain('w:val="nil"');
    expect(documentXml).toContain('w:fill="1E40AF"');
    // Text on a filled cell keeps the contrasting color the editor shows.
    expect(documentXml).toMatch(/<w:color w:val="F8FAFC"\/>.*B<\/w:t>/);
  });

  it('keeps the quote bar and italics of a quote inside a table cell', async () => {
    const html = '<table><tr><td><p>Intro</p><blockquote><p>Quoted words</p></blockquote></td></tr></table>';
    const docx = await exportAs('docx', html);
    const documentXml = (await (await unzip(docx.blob)).file('word/document.xml')?.async('string')) ?? '';
    expectWellFormedXml(documentXml);
    const quoted = /<w:p>(?:(?!<w:p>).)*?Quoted words<\/w:t>/.exec(documentXml)?.[0] ?? '';
    expect(quoted).toContain('<w:pStyle w:val="TableText"/>');
    expect(quoted).toMatch(/<w:pBdr><w:left w:val="single"/);
    expect(quoted).toContain('<w:i/>');

    const odt = await exportAs('odt', html);
    const content = (await (await unzip(odt.blob)).file('content.xml')?.async('string')) ?? '';
    const styleName = /<text:p text:style-name="([^"]+)">(?:(?!<\/text:p>).)*Quoted words/.exec(content)?.[1];
    expect(styleName).toBeDefined();
    const style = new RegExp(`<style:style style:name="${styleName}"[^]*?</style:style>`).exec(content)?.[0] ?? '';
    expect(style).toContain('fo:border-left=');
    expect(style).toContain('fo:padding-left=');
  });

  it('keeps the body schema-valid around floats and orders run properties', async () => {
    const result = await exportAs(
      'docx',
      `<img src="${TINY_PNG}" alt="Dot" data-align="left" data-width="10"><table><tr><td><p>Cell</p></td></tr></table><img src="${TINY_PNG}" alt="Dot" data-align="right" data-width="10"><div data-lwrite-graphic='${serializeSmartGraphic(createStarterGraphic('process-chevron'))}'></div><p><u><mark style="background-color: #fef08a">Marked</mark></u></p>`,
    );
    const documentXml = (await (await unzip(result.blob)).file('word/document.xml')?.async('string')) ?? '';
    expectWellFormedXml(documentXml);
    const body = new DOMParser().parseFromString(documentXml, 'application/xml').getElementsByTagName('w:body')[0];
    // CT_Body holds paragraphs and tables; floated pictures sit in runs inside paragraphs.
    expect(Array.from(body.children, (child) => child.tagName).filter((tag) => !['w:p', 'w:tbl', 'w:sectPr'].includes(tag))).toEqual([]);
    expect(documentXml).toMatch(/<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"\/><\/w:pPr><w:r><w:drawing><wp:anchor[^]*?<\/w:p><w:tbl>/);
    expect(documentXml).toContain('<w:rPr><w:u w:val="single"/><w:shd w:val="clear" w:color="auto" w:fill="FEF08A"/></w:rPr>');
  });

  it('uses the editor line boxes as at-least line spacing', async () => {
    const zip = await unzip((await exportAs('docx', '<p>Body <span style="font-size: 24px">large</span></p>')).blob);
    const styles = await zip.file('word/styles.xml')?.async('string');
    const documentXml = await zip.file('word/document.xml')?.async('string');
    // 16px × 1.75 = 28px = 420 twips.
    expect(styles).toContain('w:line="420" w:lineRule="atLeast"');
    // A 24px span makes a 42px line box.
    expect(documentXml).toContain('w:line="630" w:lineRule="atLeast"');
  });

  it('falls back to outlines for Smart Graphics it cannot draw', async () => {
    const timeline = updateGraphicTitle(createStarterGraphic('timeline-vertical'), 'Roadmap');
    const result = await exportAs('docx', `<div data-lwrite-graphic='${serializeSmartGraphic(timeline)}'></div>`);
    expect(result.warnings.map((warning) => warning.code)).toContain('graphic-layout-simplified');
    const documentXml = await (await unzip(result.blob)).file('word/document.xml')?.async('string');
    expect(documentXml).toContain('Roadmap');
    expect(documentXml).toContain('Milestone 1');
  });

  it('spaces a Smart Graphic fallback like the graphic, trimmed at a cell edge', async () => {
    const timeline = updateGraphicTitle(createStarterGraphic('timeline-vertical'), 'Roadmap');
    const graphic = `<div data-lwrite-graphic='${serializeSmartGraphic(timeline)}'></div>`;
    // First in one cell, after a paragraph in the next: no space, then the graphic's 24px.
    const html = `<table><tr><td>${graphic}</td><td><p>Before</p>${graphic}</td></tr></table>`;

    const docx = (await (await unzip((await exportAs('docx', html)).blob)).file('word/document.xml')?.async('string')) ?? '';
    const docxTitles = docx.match(/<w:p>(?:(?!<w:p>).)*?Roadmap<\/w:t>/g) ?? [];
    expect(docxTitles.map((title) => /w:before="(\d+)"/.exec(title)?.[1])).toEqual(['0', '360']);

    const rtf = await (await exportAs('rtf', html)).blob.text();
    const rtfTitles = rtf.match(/\\pard[^\n]*?Roadmap/g) ?? [];
    expect(rtfTitles.map((title) => /\\sb(\d+)/.exec(title)?.[1])).toEqual(['0', '360']);

    const odt = (await (await unzip((await exportAs('odt', html)).blob)).file('content.xml')?.async('string')) ?? '';
    const odtTitles = [...odt.matchAll(/<text:h text:style-name="(P\d+)"[^>]*><text:span[^>]*>Roadmap/g)];
    const marginTop = (style: string) =>
      new RegExp(`style:name="${style}"[^>]*><style:paragraph-properties fo:margin-top="([\\d.]+pt)"`).exec(odt)?.[1];
    expect(odtTitles.map((title) => marginTop(title[1]))).toEqual(['0pt', '18pt']);
  });
});

describe('ODT export', () => {
  it('builds content, styles, manifest, media and links', async () => {
    const result = await exportAs(
      'odt',
      `<h2>Heading</h2><p><a href="https://example.com">Example</a></p><ol start="4"><li>Fourth</li></ol><img src="${TINY_PNG}" alt="Dot">`,
      'Odt',
    );
    const zip = await unzip(result.blob);
    expect(Object.keys(zip.files)[0]).toBe('mimetype');
    const contentXml = (await zip.file('content.xml')?.async('string')) ?? '';
    const manifestXml = await zip.file('META-INF/manifest.xml')?.async('string');
    const stylesXml = (await zip.file('styles.xml')?.async('string')) ?? '';

    expect(contentXml).toContain('<text:h text:style-name="P1" text:outline-level="2">');
    expect(contentXml).toContain('<text:a xlink:type="simple" xlink:href="https://example.com"');
    expect(contentXml).toContain('<text:list-item text:start-value="4">');
    expect(contentXml).toContain('<draw:image xlink:href="Pictures/image1.png"');
    expect(contentXml).toContain('<svg:title>Dot</svg:title>');
    expect(stylesXml).toContain('style:name="Heading_20_2"');
    expect(stylesXml).toContain('fo:page-width="612pt"');
    expect(manifestXml).toContain('manifest:full-path="Pictures/image1.png"');
    for (const path of ['content.xml', 'styles.xml', 'meta.xml', 'settings.xml', 'META-INF/manifest.xml']) {
      expectWellFormedXml(await zip.file(path)?.async('string'));
    }
    expect(result.warnings).toEqual([]);
  });

  it('embeds every font weight the text uses', async () => {
    const zip = await unzip((await exportAs('odt', '<p>Regular <strong>semi</strong></p><h1>Bold heading</h1>')).blob);
    const manifest = (await zip.file('META-INF/manifest.xml')?.async('string')) ?? '';
    const stylesXml = (await zip.file('styles.xml')?.async('string')) ?? '';
    const fonts = Object.keys(zip.files).filter((name) => name.startsWith('Fonts/') && !zip.files[name].dir);
    // DM Sans 400 (text), 600 (strong) and 700 (h1).
    expect(fonts).toHaveLength(3);
    expect(fonts.some((name) => name.includes('SemiBold'))).toBe(true);
    fonts.forEach((name) => expect(manifest).toContain(`manifest:full-path="${name}" manifest:media-type="application/x-font-ttf"`));
    expect(stylesXml).toContain('<svg:font-face-uri xlink:href="Fonts/');
    const contentXml = (await zip.file('content.xml')?.async('string')) ?? '';
    expect(contentXml).toContain('fo:font-weight="600"');
  });

  it('declares the monospace face used by the Preformatted Text style', async () => {
    const zip = await unzip((await exportAs('odt', '<p>Plain text</p>')).blob);
    const contentXml = (await zip.file('content.xml')?.async('string')) ?? '';
    expect(contentXml).toContain('<style:font-face style:name="Courier New"');
  });

  it('names the medium face, which LibreOffice cannot select by weight', async () => {
    const zip = await unzip((await exportAs('odt', '<p>Text with a <a href="https://example.com/">link</a></p>')).blob);
    const contentXml = (await zip.file('content.xml')?.async('string')) ?? '';
    expect(contentXml).toMatch(/<style:font-face style:name="DM Sans Medium" svg:font-family="'DM Sans Medium'"[^>]*><svg:font-face-src><svg:font-face-uri xlink:href="Fonts\/DMSansMedium-Regular-\d\.ttf"/);
    // Link text (weight 500) uses that face at normal weight.
    expect(contentXml).toMatch(/style:font-name="DM Sans Medium"[^>]*fo:font-weight="normal"/);
    expect(contentXml).not.toContain('fo:font-weight="500"');
  });

  it('writes alignment of nested paragraphs, merged and filled cells', async () => {
    const result = await exportAs(
      'odt',
      `<ul><li><p style="text-align: right">Nested right</p></li></ul>
       <table><tr><td colspan="2" data-background-color="#FEF08A">Filled</td></tr><tr><td><h2 style="text-align: center">Nested center</h2></td><td>B</td></tr></table>`,
    );
    const contentXml = (await (await unzip(result.blob)).file('content.xml')?.async('string')) ?? '';
    expect(contentXml).toContain('fo:text-align="end"');
    expect(contentXml).toContain('fo:text-align="center"');
    expect(contentXml).toContain('table:number-columns-spanned="2"');
    expect(contentXml).toContain('<table:covered-table-cell/>');
    expect(contentXml).toContain('fo:background-color="#FEF08A"');
  });
});

describe('PDF export', () => {
  async function loadPdf(html: string, locale: 'en' | 'de' = 'en') {
    const result = await exportAs('pdf', html, 'Pdf', locale);
    const pdf = await PDFDocument.load(await result.blob.arrayBuffer(), { updateMetadata: false });
    return { result, pdf };
  }

  function fontNames(pdf: PDFDocument): string[] {
    return pdf.context
      .enumerateIndirectObjects()
      .map(([, object]) => object)
      .filter((object): object is PDFDict => object instanceof PDFDict && object.get(PDFName.of('Type')) === PDFName.of('Font'))
      .map((dict) => dict.get(PDFName.of('BaseFont'))?.toString() ?? '');
  }

  it('embeds the document fonts as subsets and sizes pages by locale', async () => {
    const { result, pdf } = await loadPdf('<h1>Title</h1><p>Body <strong>bold</strong> <span style="font-family: Arial">Arial</span></p>');
    expect(pdf.getPageCount()).toBe(1);
    expect(pdf.getPage(0).getSize()).toEqual({ width: 612, height: 792 });
    const names = fontNames(pdf);
    expect(names.some((name) => /^\/[A-Z]{6}\+DMSans-700$/.test(name))).toBe(true);
    expect(names.some((name) => /^\/[A-Z]{6}\+DMSans-600$/.test(name))).toBe(true);
    expect(names).toContain('/Helvetica');
    expect(result.fileName).toBe('Pdf.pdf');
    // Arial is drawn with its metric-compatible standard font, so nothing to report.
    expect(result.warnings).toEqual([]);

    const a4 = await loadPdf('<p>A4</p>', 'de');
    expect(a4.pdf.getPage(0).getSize()).toEqual({ width: 595.28, height: 841.89 });
  });

  it('adds clickable links, an outline and metadata', async () => {
    const { pdf } = await loadPdf('<h1>Intro</h1><p>Read <a href="https://example.com/docs">the docs</a>.</p><h2>Details</h2><p>More</p>');
    const annotations = pdf.getPage(0).node.Annots();
    expect(annotations?.size()).toBe(1);
    const link = annotations?.lookup(0, PDFDict);
    const action = link?.lookup(PDFName.of('A'), PDFDict);
    const uri = action?.get(PDFName.of('URI'));
    expect(uri instanceof PDFString || uri instanceof PDFHexString ? uri.decodeText() : '').toBe('https://example.com/docs');
    const outlines = pdf.catalog.lookup(PDFName.of('Outlines'), PDFDict);
    expect(outlines.get(PDFName.of('Count'))?.toString()).toBe('2');
    expect(pdf.getTitle()).toBe('Pdf');
    expect(pdf.getProducer()).toContain('LWrite');
  });

  it('truncates outline titles without splitting a character', async () => {
    const { pdf } = await loadPdf(`<h1>${'a'.repeat(199)}🚀</h1>`);
    const outlines = pdf.catalog.lookup(PDFName.of('Outlines'), PDFDict);
    const first = outlines.lookup(PDFName.of('First'), PDFDict);
    const title = first.get(PDFName.of('Title'));
    expect(title instanceof PDFString || title instanceof PDFHexString ? title.decodeText() : '').toBe(`${'a'.repeat(199)}🚀`);
  });

  it('maps glyphs back to text for search and copy', async () => {
    // H and U appear only in runs that follow the sentence's first one, where
    // a cluster-offset bug once registered their glyphs without any text.
    const { pdf } = await loadPdf(
      '<p>Von Macht und <mark>Umgebungen</mark>, geprägt durch <a href="https://example.com">Hintergründe</a>.</p>',
    );
    const maps = pdf.context
      .enumerateIndirectObjects()
      .map(([, object]) => object)
      .filter((object) => object instanceof PDFDict && object.get(PDFName.of('Subtype')) === PDFName.of('Type0'))
      .map((object) => (object as PDFDict).lookup(PDFName.of('ToUnicode')))
      .filter((stream): stream is PDFRawStream => stream instanceof PDFRawStream)
      .map((stream) => new TextDecoder().decode(decodePDFRawStream(stream).decode()))
      .join('\n');
    expect(maps).toContain('<0055>'); // U
    expect(maps).toContain('<0048>'); // H
  });

  it('draws the text of every run with standard fonts', async () => {
    // Arial paragraphs encode their runs as text, not glyphs: a later run's
    // text was dropped from the page entirely.
    const { pdf } = await loadPdf('<p style="font-family: Arial">Alpha <b>Hidden</b> Charlie</p>');
    const pages = pdf.getPages();
    const drawn = pages
      .flatMap((page) => {
        const contents = page.node.Contents();
        const streams = contents instanceof PDFArray ? contents.asArray().map((ref) => pdf.context.lookup(ref)) : [contents];
        return streams
          .filter((stream): stream is PDFRawStream => stream instanceof PDFRawStream)
          .map((stream) => new TextDecoder('latin1').decode(decodePDFRawStream(stream).decode()));
      })
      .join('\n');
    const strings = Array.from(drawn.matchAll(/<([0-9A-Fa-f]+)>/g)).map((match) =>
      Array.from((match[1] as string).match(/../g) ?? []).map((byte) => String.fromCharCode(Number.parseInt(byte, 16))).join(''),
    );
    expect(strings.join(' ')).toContain('Hidden');
    expect(strings.join(' ')).toContain('Charlie');
  });

  it('keeps merged tables and images without simplifying them', async () => {
    const { result, pdf } = await loadPdf(
      `<table><tr><th colspan="2">Head</th></tr><tr><td rowspan="2">A</td><td>B</td></tr><tr><td>C</td></tr></table><img src="${TINY_PNG}" alt="Dot">`,
    );
    expect(result.warnings.map((warning) => warning.code)).not.toContain('table-layout-simplified');
    const resources = pdf.getPage(0).node.Resources();
    const xObjects = resources?.lookup(PDFName.of('XObject'), PDFDict);
    expect(xObjects?.keys().length).toBe(1);
  });

  it('reports substituted system fonts', async () => {
    const { result } = await loadPdf('<p><span style="font-family: Georgia">Serif</span></p>');
    expect(result.warnings).toEqual([expect.objectContaining({ code: 'font-substituted', detail: 'Georgia' })]);
  });

  it('paginates long documents', async () => {
    const paragraphs = Array.from({ length: 80 }, (_, index) => `<p>Paragraph ${index + 1} with enough words to take a line.</p>`).join('');
    const { pdf } = await loadPdf(paragraphs);
    expect(pdf.getPageCount()).toBeGreaterThan(2);
    const outlines = pdf.catalog.lookupMaybe(PDFName.of('Outlines'), PDFDict);
    expect(outlines).toBeUndefined();
    expect(pdf.getPage(1).node.Contents()).toBeTruthy();
  });
});

describe('Smart Graphic outlines', () => {
  it('exports timelines as numbered outlines and card grids with nested bullets', async () => {
    const timeline = updateGraphicTitle(createStarterGraphic('timeline-vertical'), 'Roadmap');
    const timelineText = await (await exportAs('txt', `<div data-lwrite-graphic='${serializeSmartGraphic(timeline)}'></div>`)).blob.text();
    expect(timelineText).toMatch(/1\.\s+Milestone 1/);
    expect(timelineText).toMatch(/4\.\s+Milestone 4/);

    // Details under a milestone stay bullets, as the diagram draws them.
    const detailed = demoteGraphicItem(timeline, timeline.items[1].id);
    const detailedText = await (await exportAs('txt', `<div data-lwrite-graphic='${serializeSmartGraphic(detailed)}'></div>`)).blob.text();
    expect(detailedText).toMatch(/1\.\s+Milestone 1/);
    expect(detailedText).toContain('Milestone 2');
    expect(detailedText).not.toMatch(/\d\.\s+Milestone 2/);
    expect(detailedText).toMatch(/2\.\s+Milestone 3/);

    const cards = createStarterGraphic('list-cards');
    const cardText = await (await exportAs('txt', `<div data-lwrite-graphic='${serializeSmartGraphic(cards)}'></div>`)).blob.text();
    expect(cardText).not.toMatch(/1\.\s+Topic 1/);
    expect(cardText.indexOf('Text 1')).toBeGreaterThan(cardText.indexOf('Topic 1'));
    expect(cardText.indexOf('Text 1')).toBeLessThan(cardText.indexOf('Topic 2'));
  });
});

describe('exportDocument', () => {
  it('rejects unsupported export formats', async () => {
    await expect(
      exportDocument({
        html: '<p>Hi</p>',
        name: 'Doc',
        locale: 'en',
        // @ts-expect-error deliberately invalid format
        format: 'exe',
      }),
    ).rejects.toThrow('Unsupported export format.');
  });

  it('rejects documents that exceed the export size limit', async () => {
    await expect(exportAs('txt', `<p>${'a'.repeat(5_000_001)}</p>`)).rejects.toThrow('too large');
  });

  it('reports fonts it cannot load and still exports', async () => {
    assets.restore();
    const result = await exportAs('pdf', '<p>Offline</p>');
    expect(result.warnings.map((warning) => warning.code)).toContain('font-unavailable');
    const pdf = await PDFDocument.load(await result.blob.arrayBuffer());
    expect(pdf.getPageCount()).toBe(1);
  });
});
