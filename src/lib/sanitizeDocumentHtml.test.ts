import { describe, expect, it, vi } from 'vitest';
import { sanitizeDocumentHtml } from './sanitizeDocumentHtml';
import {
  SMART_GRAPHIC_LAYOUTS,
  createStarterGraphic,
  parseSmartGraphicJson,
  serializeSmartGraphic,
  updateItemLabel,
} from './smartGraphic';

describe('sanitizeDocumentHtml', () => {
  it('rejects control-obfuscated executable URLs while preserving image data and Unicode links', () => {
    for (const code of [1, 9, 10, 13, 31, 32, 127]) {
      const html = sanitizeDocumentHtml(
        `<a href="java${String.fromCharCode(code)}script:alert(1)">Link</a>`,
      );
      expect(html).toBe('<a>Link</a>');
    }
    const safe =
      '<a href="https://example.org/\u00e9/\ud83c\udf0d">Unicode</a><img src="data:image/png;base64,YWJj" alt="Image">';
    expect(sanitizeDocumentHtml(safe)).toBe(safe);
  });

  it('accepts only the link protocols the editor can follow', () => {
    const sanitized = sanitizeDocumentHtml(
      '<a href="mailto:a@example.com">Mail</a><a href="/privacy">Path</a><a href="#top">Top</a>' +
        '<a href="tel:+123">Tel</a><a href="ftp://example.com/file">FTP</a>' +
        '<img src="file:///tmp/dot.png" alt="Dot"><img src="https://example.com/dot.png" alt="Web">',
    );

    expect(sanitized).toContain('<a href="mailto:a@example.com">Mail</a>');
    expect(sanitized).toContain('<a href="/privacy">Path</a>');
    expect(sanitized).toContain('<a href="#top">Top</a>');
    expect(sanitized).toContain('<a>Tel</a>');
    expect(sanitized).toContain('<a>FTP</a>');
    expect(sanitized).toContain('<img alt="Dot">');
    expect(sanitized).toContain('<img src="https://example.com/dot.png" alt="Web">');
  });

  it('removes executable content and unsafe URLs', () => {
    const sanitized = sanitizeDocumentHtml(`
      <p onclick="alert(1)">Hello</p>
      <script>alert(1)</script>
      <a href="java\nscript:alert(1)" target="_blank">bad link</a>
      <img src="data:text/html;base64,PHNjcmlwdD4=" onerror="alert(1)">
    `);

    expect(sanitized).toContain('<p>Hello</p>');
    expect(sanitized).not.toContain('<script>');
    expect(sanitized).not.toContain('onclick');
    expect(sanitized).not.toContain('javascript:');
    expect(sanitized).not.toContain('data:text/html');
  });

  it('keeps document formatting and converts leftover smart diagrams to readable text', () => {
    const sanitized = sanitizeDocumentHtml(`
      <div data-smart-diagram="true" data-template="process" data-title="Plan" data-items="A|B">
        <span class="smart-diagram__node">A</span>
      </div>
      <ol start="4"><li>Fourth</li></ol>
      <p><strong>Bold</strong> <mark style="background-color: #fef08a">mark</mark></p>
    `);

    const parsed = new DOMParser().parseFromString(sanitized, 'text/html');
    expect(parsed.body.textContent).toContain('Plan: A -> B');
    expect(sanitized).not.toContain('data-smart-diagram');
    expect(sanitized).toContain('<ol start="4">');
    expect(sanitized).toContain('<strong>Bold</strong>');
    expect(sanitized).toContain('background-color');
  });

  it('keeps only safe editor style and class values', () => {
    const sanitized = sanitizeDocumentHtml(`
      <p class="text-primary hacked" style="color: rgb(10, 20, 30); position: fixed; width: 50%; background-image: url(javascript:alert(1))">Text</p>
      <span style="font-size: 18px; line-height: 1.5; behavior: url(#bad)">Size</span>
      <div class="unknown" contenteditable="true">Diagram</div>
    `);

    expect(sanitized).toContain('class="text-primary"');
    expect(sanitized).toContain('style="color: rgb(10, 20, 30); width: 50%;"');
    expect(sanitized).toContain('style="font-size: 18px; line-height: 1.5;"');
    expect(sanitized).toContain('<div>Diagram</div>');
    expect(sanitized).not.toContain('position');
    expect(sanitized).not.toContain('background-image');
    expect(sanitized).not.toContain('behavior');
    expect(sanitized).not.toContain('contenteditable');
  });

  it('keeps only image layout values the editor can render safely', () => {
    const sanitized = sanitizeDocumentHtml(`
      <img src="data:image/png;base64,YWJj" alt="Safe" data-align="left" data-width="50">
      <img src="data:image/png;base64,YWJj" alt="Injected" data-align="left; position: fixed" data-width="100; position: fixed; inset: 0; background: red; opacity: 1">
      <img src="data:image/png;base64,YWJj" alt="Out of range" data-width="1000">
    `);

    expect(sanitized).toContain('data-align="left"');
    expect(sanitized).toContain('data-width="50"');
    expect(sanitized).not.toContain('position');
    expect(sanitized).not.toContain('background');
    expect(sanitized).not.toContain('1000');
    expect(sanitized.match(/data-align=/g)).toHaveLength(1);
    expect(sanitized.match(/data-width=/g)).toHaveLength(1);
  });

  it('keeps table structure, column widths and cell fills', () => {
    const sanitized = sanitizeDocumentHtml(`
      <table style="min-width: 240px" data-borders="visible">
        <colgroup><col style="width: 120px"></colgroup>
        <tr>
          <th colwidth="120" data-background-color="#FEF08A">Head</th>
          <td style="background-color: rgb(10, 20, 30)">Cell<script>alert(1)</script></td>
        </tr>
      </table>
    `);

    expect(sanitized).toContain('<table');
    expect(sanitized).toContain('<colgroup>');
    expect(sanitized).toContain('width: 120px');
    expect(sanitized).toContain('min-width: 240px');
    expect(sanitized).toContain('colwidth="120"');
    expect(sanitized).toContain('background-color: rgb(10, 20, 30)');
    expect(sanitized).toContain('data-background-color="#FEF08A"');
    expect(sanitized).not.toContain('<script>');
  });

  it('keeps sanitized smart graphics and converts malformed or oversized payloads to text', () => {
    const graphic = {
      version: 1,
      layoutId: 'process-chevron',
      colorSet: 'blue',
      style: 'filled',
      title: 'Launch',
      items: [
        { id: 'a1', label: 'Alpha', children: [] },
        { id: 'b2', label: 'Beta', children: [] },
      ],
    };
    const sanitized = sanitizeDocumentHtml(`
      <div data-lwrite-graphic='${JSON.stringify(graphic)}' contenteditable="true">
        <script>alert(1)</script>
        <p>Ignore me</p>
      </div>
    `);

    expect(sanitized).toContain('data-lwrite-graphic');
    expect(sanitized).toContain('contenteditable="false"');
    expect(sanitized).toContain('class="lwrite-graphic"');
    expect(sanitized).toContain('<ul>');
    expect(sanitized).toContain('Alpha');
    expect(sanitized).toContain('Beta');
    expect(sanitized).toContain('Launch');
    expect(sanitized).not.toContain('<script>');
    expect(sanitized).not.toContain('Ignore me');

    const malformed = sanitizeDocumentHtml(
      '<div data-lwrite-graphic="{not json}"><script>alert(1)</script><ul><li>Visible copy</li></ul></div>',
    );
    expect(malformed).toContain('Visible copy');
    expect(malformed).not.toContain('alert(1)');
    expect(malformed).toContain('data-lwrite-graphic');

    const emptyMalformed = sanitizeDocumentHtml('<div data-lwrite-graphic="{not json}"></div>');
    expect(emptyMalformed).not.toContain('data-lwrite-graphic');

    const oversized = sanitizeDocumentHtml(
      `<div data-lwrite-graphic="${'x'.repeat(20_001)}">Huge</div>`,
    );
    expect(oversized).toContain('Huge');
    expect(oversized).not.toContain('x'.repeat(50));
  });

  it('keeps every layout id through sanitization, including nested hierarchy text', () => {
    for (const layout of SMART_GRAPHIC_LAYOUTS) {
      const starter = createStarterGraphic(layout.id);
      const sanitized = sanitizeDocumentHtml(
        `<div data-lwrite-graphic='${serializeSmartGraphic(starter)}'><ul><li>stale copy</li></ul></div>`,
      );
      const element = new DOMParser().parseFromString(sanitized, 'text/html').querySelector('[data-lwrite-graphic]');
      const parsed = parseSmartGraphicJson(element?.getAttribute('data-lwrite-graphic'));
      expect(parsed?.layoutId).toBe(layout.id);
      expect(parsed?.items).toEqual(starter.items);
      // The readable fallback is rebuilt from the model, not kept from the input.
      expect(sanitized).not.toContain('stale copy');
      expect(element?.querySelectorAll('li')).toHaveLength(layout.starterCount);
    }
  });

  it('escapes markup typed into new layouts', () => {
    const swot = createStarterGraphic('matrix-swot');
    const unsafe = updateItemLabel(swot, swot.items[0].children[0].id, '<img src=x onerror=alert(1)>');
    const sanitized = sanitizeDocumentHtml(`<div data-lwrite-graphic='${serializeSmartGraphic(unsafe).replace(/'/g, '&#39;')}'></div>`);
    const doc = new DOMParser().parseFromString(sanitized, 'text/html');
    // The label stays text: in the JSON attribute and in the escaped outline.
    expect(doc.querySelector('img')).toBeNull();
    expect(sanitized).toContain('<li>&lt;img src=x onerror=alert(1)&gt;</li>');
  });
});

describe('sanitizeDocumentHtml LRU cache', () => {
  // Each cache test gets a fresh module instance so the module-level cache
  // starts empty and tests stay independent of each other.
  async function importFresh() {
    vi.resetModules();
    return import('./sanitizeDocumentHtml');
  }

  it('returns the cached result on a hit without re-parsing', async () => {
    const { sanitizeDocumentHtml } = await importFresh();
    const parseSpy = vi.spyOn(DOMParser.prototype, 'parseFromString');
    const input = '<p>Cache me</p>';

    const first = sanitizeDocumentHtml(input);
    const second = sanitizeDocumentHtml(input);

    expect(second).toBe(first);
    expect(parseSpy).toHaveBeenCalledTimes(1);
    parseSpy.mockRestore();
  });

  it('evicts the least-recently-used entry when the cache is full', async () => {
    const { sanitizeDocumentHtml } = await importFresh();
    const parseSpy = vi.spyOn(DOMParser.prototype, 'parseFromString');

    // Fill the cache to capacity (100 entries).
    for (let i = 0; i < 100; i++) {
      sanitizeDocumentHtml(`<p>doc-${i}</p>`);
    }
    expect(parseSpy).toHaveBeenCalledTimes(100);

    // Insert one more; the oldest entry (doc-0) is evicted.
    sanitizeDocumentHtml('<p>doc-100</p>');
    expect(parseSpy).toHaveBeenCalledTimes(101);

    // doc-100 is cached: no re-parse.
    sanitizeDocumentHtml('<p>doc-100</p>');
    expect(parseSpy).toHaveBeenCalledTimes(101);

    // doc-0 was evicted: it re-parses.
    sanitizeDocumentHtml('<p>doc-0</p>');
    expect(parseSpy).toHaveBeenCalledTimes(102);

    // Accessing doc-1 refreshes its recency; doc-2 is now the oldest.
    sanitizeDocumentHtml('<p>doc-1</p>');
    expect(parseSpy).toHaveBeenCalledTimes(103);
    sanitizeDocumentHtml('<p>doc-101</p>');
    expect(parseSpy).toHaveBeenCalledTimes(104);
    // doc-1 was refreshed, so doc-2 was evicted instead.
    sanitizeDocumentHtml('<p>doc-2</p>');
    expect(parseSpy).toHaveBeenCalledTimes(105);
    // doc-1 is still cached.
    sanitizeDocumentHtml('<p>doc-1</p>');
    expect(parseSpy).toHaveBeenCalledTimes(105);

    parseSpy.mockRestore();
  });

  it('produces correct respective outputs for different inputs', async () => {
    const { sanitizeDocumentHtml } = await importFresh();

    const a = sanitizeDocumentHtml('<p onclick="alert(1)">Alpha</p>');
    const b = sanitizeDocumentHtml('<p>Beta</p><script>alert(1)</script>');
    const aAgain = sanitizeDocumentHtml('<p onclick="alert(1)">Alpha</p>');

    expect(a).toBe('<p>Alpha</p>');
    expect(b).toBe('<p>Beta</p>');
    expect(aAgain).toBe(a);
    expect(a).not.toBe(b);
  });

  it('caches the error fallback result', async () => {
    const { sanitizeDocumentHtml } = await importFresh();
    const parseSpy = vi
      .spyOn(DOMParser.prototype, 'parseFromString')
      .mockImplementation(() => {
        throw new Error('parse boom');
      });
    const input = '<p>will fail</p>';

    const first = sanitizeDocumentHtml(input);
    const second = sanitizeDocumentHtml(input);

    expect(first).toBe('<p></p>');
    expect(second).toBe('<p></p>');
    // The error path ran only once; the second call hit the cache.
    expect(parseSpy).toHaveBeenCalledTimes(1);
    parseSpy.mockRestore();
  });
});
