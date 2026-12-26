import { test, expect, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';

const MiB = 1024 * 1024;
const editor = (page: Page) => page.locator('.ProseMirror[contenteditable=true]');
async function ready(page: Page, timeout = 15_000) {
  await expect(page.getByRole('main')).toHaveAttribute('aria-busy', 'false', { timeout });
  await expect(editor(page)).toBeVisible();
}
async function save(page: Page) {
  await editor(page).press('Control+s');
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
}
async function openFile(page: Page, name: string, buffer: Buffer) {
  await expect(page.getByRole('menu')).toHaveCount(0);
  await page.getByRole('button', { name: 'File', exact: true }).click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('menuitem', { name: 'Open file…', exact: true }).click();
  await (await chooser).setFiles({ name, mimeType: 'text/html', buffer });
  // Parsing the 20 MB boundary document can outlast the default assertion timeout.
  await expect(page.getByRole('textbox', { name: 'Document name', exact: true })).toHaveValue(
    name.replace(/\.[^.]+$/, ''),
    { timeout: 60_000 },
  );
  await ready(page);
}

// A valid ancillary PNG chunk pads a tiny decodable image to the accepted limit.
function imageAtLimit() {
  const image = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=',
    'base64',
  );
  const chunk = Buffer.alloc(10 * MiB - image.length);
  chunk.writeUInt32BE(chunk.length - 12);
  chunk.write('npAD', 4, 'ascii');
  let crc = 0xffffffff;
  const table = Array.from({ length: 256 }, (_, value) => {
    for (let i = 0; i < 8; i++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    return value >>> 0;
  });
  for (const byte of chunk.subarray(4, -4)) crc = table[(crc ^ byte) & 255] ^ (crc >>> 8);
  chunk.writeUInt32BE((crc ^ 0xffffffff) >>> 0, chunk.length - 4);
  return Buffer.concat([image.subarray(0, -12), chunk, image.subarray(-12)]);
}

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await ready(page);
});

test('an accepted 10 MB image survives saving and a fresh page load', async ({ page }) => {
  await page.getByRole('button', { name: 'Insert image', exact: true }).click();
  const dialog = page.getByRole('dialog', {
    name: 'Insert image',
    exact: true,
  });
  await dialog.getByLabel('Alt text (optional)').fill('Full size image');
  const chooser = page.waitForEvent('filechooser');
  await dialog.getByRole('button', { name: /^Choose an image or drop it here/ }).click();
  const bytes = imageAtLimit();
  expect(bytes.length).toBe(10 * MiB);
  await (await chooser).setFiles({ name: 'at-limit.png', mimeType: 'image/png', buffer: bytes });
  // The chosen file is previewed first and inserted on confirmation.
  await expect(dialog.getByText('at-limit.png')).toBeVisible();
  await dialog.getByRole('button', { name: 'Insert image', exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await save(page);
  await page.reload();
  await ready(page);
  await expect(editor(page).getByRole('img', { name: 'Full size image' })).toBeVisible();
  expect(
    await editor(page)
      .locator('img')
      .evaluate(async (image: HTMLImageElement) => {
        await image.decode();
        return { width: image.naturalWidth, length: image.src.length };
      }),
  ).toEqual({
    width: 1,
    length: 'data:image/png;base64,'.length + Math.ceil(bytes.length / 3) * 4,
  });
  expect(await page.evaluate(() => localStorage.getItem('lwrite-current-doc'))).toBeNull();
});

test('explains the import limit and preserves the draft after an oversized file', async ({ page }) => {
  await editor(page).fill('Keep this draft.');
  const chooser = page.waitForEvent('filechooser');
  await fileAction(page, 'Open file…');
  await (await chooser).setFiles({
    name: 'oversized.txt',
    mimeType: 'text/plain',
    buffer: Buffer.alloc(20 * MiB + 1),
  });
  await expect(page.getByText('Choose a file no larger than 20 MB.')).toBeVisible();
  await expect(editor(page)).toHaveText('Keep this draft.');
});

test('an accepted 20 MB HTML document survives saving and reloading', async ({ page }) => {
  test.setTimeout(180_000);
  // Exercise the exact persistence boundary with paragraphs, rather than the
  // browser's pathological line layout for a single 20-million-character word.
  const paragraph = `<p>${'Sample text. '.repeat(320).slice(0, 4088)}x</p>`;
  const bytes = Buffer.from(paragraph.repeat(5120));
  const textLength = 20 * MiB - '<p></p>'.length * 5120;
  expect(bytes.length).toBe(20 * MiB);
  await openFile(page, 'at-limit.html', bytes);
  await save(page);
  await page.reload();
  // Restoring the boundary document from IndexedDB is slower than a normal load.
  await ready(page, 90_000);
  expect(await editor(page).evaluate((element) => element.textContent?.length)).toBe(textLength);
  await expect(page.getByRole('textbox', { name: 'Document name', exact: true })).toHaveValue(
    'at-limit',
  );
});

test('navigation to a legal page flushes edits before the editor is destroyed', async ({
  page,
}) => {
  await editor(page).fill('Last edit before route navigation.');
  await page.getByRole('link', { name: 'Privacy', exact: true }).click();
  await expect(page).toHaveURL(/\/privacy$/);
  await page.goBack();
  await ready(page);
  await expect(editor(page)).toHaveText('Last edit before route navigation.');
});

test('keeps the live draft on a failed write and retries from the notice', async ({ page }) => {
  await editor(page).fill('Field notes to keep');
  await page.evaluate(() => {
    const original = IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction = function (...args) {
      if (args[1] === 'readwrite') {
        IDBDatabase.prototype.transaction = original;
        throw new DOMException('Simulated storage limit', 'QuotaExceededError');
      }
      return original.apply(this, args);
    };
  });
  await editor(page).press('Control+s');
  const alert = page.getByRole('alert');
  await expect(alert).toContainText('Document could not be saved locally.');
  await expect(editor(page)).toHaveText('Field notes to keep');
  await page.getByRole('button', { name: 'Unsaved changes' }).click();
  await expect(alert).toBeFocused();
  await alert.getByRole('button', { name: 'Try saving again' }).click();
  await expect(alert).toHaveCount(0);
  await page.reload();
  await ready(page);
  await expect(editor(page)).toHaveText('Field notes to keep');
});

test('conflict backups preserve the saved version and live draft without saving', async ({
  page,
  context,
}) => {
  await editor(page).fill('Original shared draft');
  await save(page);
  const other = await context.newPage();
  await other.goto('/');
  await ready(other);
  await editor(page).fill('My unsaved draft');
  await editor(other).fill('Other tab saved version');
  await save(other);
  await expect(page.getByRole('button', { name: 'Save as a copy', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Import and backup', exact: true }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: 'Back up library (.json)', exact: true }).click();
  const backup = JSON.parse(await readFile((await (await download).path())!, 'utf8')) as {
    documents: { id: string; content: string }[];
  };
  expect(backup.documents.map((doc) => doc.content)).toEqual(
    expect.arrayContaining(['<p>My unsaved draft</p>', '<p>Other tab saved version</p>']),
  );
  expect(new Set(backup.documents.map((doc) => doc.id)).size).toBe(backup.documents.length);
  await other.reload();
  await ready(other);
  await expect(editor(other)).toHaveText('Other tab saved version');

  await page.getByRole('button', { name: 'Unsaved changes' }).click();
  await expect(page.getByRole('alert')).toBeFocused();
  await page.getByRole('button', { name: 'Save as a copy' }).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
  await page.reload();
  await ready(page);
  await expect(editor(page)).toHaveText('My unsaved draft');
  await fileAction(page, 'Open from library…');
  const library = page.getByRole('dialog', { name: 'Document library' });
  await expect(library).toContainText('Other tab saved version');
  await expect(library).toContainText('My unsaved draft');
});

async function fileAction(page: Page, name: string) {
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name, exact: true }).click();
}

test('resumes saving the live draft after another tab restores the deleted baseline', async ({
  page,
  context,
}) => {
  const backup = async () => {
    await fileAction(page, 'Import and backup');
    const download = page.waitForEvent('download');
    await page.getByRole('menuitem', { name: 'Back up library (.json)' }).click();
    return readFile((await (await download).path())!);
  };
  await page.getByRole('textbox', { name: 'Document name', exact: true }).fill('Field notes');
  await editor(page).fill('Original draft');
  await save(page);
  const original = await backup();
  const { documents } = JSON.parse(original.toString()) as { documents: { id: string }[] };
  expect(documents).toHaveLength(1);

  const other = await context.newPage();
  await other.goto('/');
  await ready(other);
  await fileAction(other, 'Open from library…');
  await other.getByRole('button', { name: 'Actions for Field notes' }).click();
  await other.getByRole('menuitem', { name: 'Delete' }).click();
  await editor(page).fill('Local edits to keep');
  await other.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
  const notice = page.getByRole('alert');
  await expect(notice).toContainText('deleted in another tab');
  await expect(notice.getByRole('button', { name: 'Open saved version' })).toHaveCount(0);
  const library = other.getByRole('dialog');
  await expect(library.getByText('Your documents will appear here')).toBeVisible();
  await library.getByRole('button', { name: 'Close' }).click();
  await fileAction(other, 'Import and backup');
  const chooser = other.waitForEvent('filechooser');
  await other.getByRole('menuitem', { name: 'Import library backup (.json)…' }).click();
  await (await chooser).setFiles({ name: 'notes.lwrite.json', mimeType: 'application/json', buffer: original });
  await expect(other.getByText('Library import finished: 1 imported, 0 skipped')).toBeVisible();

  await expect(notice).toHaveCount(0);
  await expect(editor(page)).toHaveText('Local edits to keep');
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
  await page.reload();
  await ready(page);
  await expect(editor(page)).toHaveText('Local edits to keep');
  expect(JSON.parse((await backup()).toString()).documents).toEqual([
    expect.objectContaining({ id: documents[0].id, name: 'Field notes', content: '<p>Local edits to keep</p>' }),
  ]);
});

test('reopens the library without the last failed search and duplicates a saved document', async ({ page }) => {
  await page.getByRole('textbox', { name: 'Document name', exact: true }).fill('Coast');
  await editor(page).fill('Field notes from the harbour.');
  await save(page);
  await fileAction(page, 'Open from library…');
  const search = page.getByRole('textbox', { name: 'Search saved documents' });
  await search.fill('missing');
  await expect(page.getByText('No documents match your search.')).toBeVisible();
  await search.press('Escape');
  await expect(page.getByRole('button', { name: 'File', exact: true })).toBeFocused();
  await fileAction(page, 'Open from library…');
  await expect(search).toHaveValue('');
  await page.getByRole('button', { name: 'Actions for Coast' }).click();
  await page.getByRole('menuitem', { name: 'Duplicate' }).click();
  await expect(page.getByRole('dialog').getByRole('listitem')).toHaveCount(2);
});

test('previews the version just saved and protects edits on restore', async ({ page }) => {
  await editor(page).fill('Original field notes');
  await save(page);
  await editor(page).fill('Revised field notes');
  await fileAction(page, 'Version history');
  const history = page.getByRole('dialog', { name: 'Version history' });
  const preview = history.locator('.document-preview');
  await expect(preview).toContainText('Original field notes');
  await history.getByRole('button', { name: 'Save current version' }).click();
  await expect(preview).toContainText('Revised field notes');
  await expect(history.getByRole('status')).toHaveText('Version saved');
  await history.getByRole('button', { name: /Automatic/ }).click();
  await history.getByRole('button', { name: 'Restore', exact: true }).click();
  const confirm = page.getByRole('alertdialog', { name: 'Restore this version?' });
  await confirm.getByRole('button', { name: 'Cancel' }).click();
  await expect(editor(page)).toHaveText('Revised field notes');
  await history.getByRole('button', { name: 'Restore', exact: true }).click();
  await confirm.getByRole('button', { name: 'Restore' }).click();
  await expect(history).toHaveCount(0);
  await expect(editor(page)).toHaveText('Original field notes');
  await fileAction(page, 'Version history');
  await history.getByRole('button', { name: /Safety copy/ }).click();
  await expect(preview).toHaveText('Revised field notes');
});

test('DOCX and ODT still round-trip through the bounded archive importer', async ({ page }) => {
  await openFile(
    page,
    'roundtrip.html',
    Buffer.from(
      '<h1>Report</h1><p>Archive round trip.</p><p><strong>Important text</strong></p><table><tr><td>Cell</td></tr></table>',
    ),
  );
  await save(page);
  for (const [extension, label] of [
    ['docx', 'Word document (.docx)'],
    ['odt', 'OpenDocument text (.odt)'],
  ]) {
    await expect(page.getByRole('menu')).toHaveCount(0);
    await page.getByRole('button', { name: 'File', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Export as', exact: true }).click();
    const download = page.waitForEvent('download');
    await page.getByRole('menuitem', { name: label, exact: true }).click();
    const bytes = await readFile((await (await download).path())!);
    await openFile(page, `roundtrip-${extension}.${extension}`, bytes);
    await expect(editor(page)).toContainText('Archive round trip.');
    await expect(editor(page).locator('table')).toContainText('Cell');
    await save(page);
  }
});
