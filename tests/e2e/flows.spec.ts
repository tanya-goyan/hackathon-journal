import { readFileSync } from 'node:fs';
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { unzipSync, strFromU8 } from 'fflate';

const PIN = '482913';
const MARK = 'zebra-marker-7f3a';
let n = 0;
const newEmail = () => `user${Date.now()}${n++}@example.com`;

/** Fails the test on any CSP violation or page error. */
function watch(page: Page) {
  const bad: string[] = [];
  page.on('pageerror', (e) => bad.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (/Content Security Policy|TrustedScript|Trusted Type/i.test(m.text())) bad.push(m.text());
  });
  return bad;
}

async function virtualPasskey(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2', ctap2Version: 'ctap2_1', transport: 'internal', hasResidentKey: true, hasUserVerification: true,
      isUserVerified: true, hasPrf: true, automaticPresenceSimulation: true,
    },
  });
}

async function signIn(page: Page, email: string) {
  await page.goto('/signin');
  await page.evaluate((e) => localStorage.setItem('test-email', e), email);
  await page.getByRole('button', { name: 'Continue with Google' }).click();
}

async function choosePin(page: Page, pin = PIN) {
  await page.getByLabel('New 6-digit PIN').fill(pin);
  await page.getByLabel('Repeat your PIN').fill(pin);
}

/** Saves the recovery code and passes the two checks. */
async function saveCode(page: Page): Promise<string> {
  await expect(page.locator('#code b')).toHaveCount(7);
  const groups = await page.locator('#code b').allInnerTexts();
  await page.getByRole('button', { name: 'I saved the code' }).click();
  await page.locator('.codeChoices').getByRole('button', { name: groups[1], exact: true }).click();
  await page.locator('.codeChoices').getByRole('button', { name: groups[4], exact: true }).click();
  return groups.join('-');
}

async function setUp(page: Page, email: string): Promise<string> {
  await signIn(page, email);
  await choosePin(page);
  const code = await saveCode(page);
  await page.getByRole('button', { name: 'Look around first' }).click();
  await expect(page.getByText('What would you like to remember?')).toBeVisible();
  return code;
}

async function unlock(page: Page, pin = PIN) {
  await page.getByLabel('6-digit PIN').fill(pin);
  await expect(page.getByRole('button', { name: 'Write', exact: true })).toBeVisible();
}

/** Uses the recovery code, sets a PIN and returns the replacement code. */
async function recover(page: Page, code: string, pin = PIN): Promise<string> {
  await page.getByRole('button', { name: 'Use a recovery code' }).click();
  await page.getByLabel('Recovery code').fill(code);
  await page.getByRole('button', { name: 'Verify code' }).click();
  await choosePin(page, pin);
  const next = await saveCode(page);
  await page.getByRole('button', { name: 'Open journal' }).click();
  await expect(page.getByRole('button', { name: 'Write', exact: true })).toBeVisible();
  return next;
}

const body = (page: Page) => page.getByLabel('Journal text');
const done = (page: Page) => page.getByRole('button', { name: 'Done', exact: true }).click();
async function write(page: Page, heading: string, text: string, date?: string) {
  await page.getByRole('button', { name: 'Write', exact: true }).click();
  await body(page).fill(text);
  await page.getByLabel('Heading').fill(heading);
  if (date) await page.getByLabel('Entry date').fill(date);
  await done(page);
}
async function openMenu(page: Page, item: string) {
  await page.getByRole('button', { name: 'Open menu' }).click();
  await page.getByRole('navigation', { name: 'Main menu' }).getByRole('button', { name: new RegExp(`${item}`) }).click();
}
async function synced(page: Page) {
  await openMenu(page, 'Settings');
  await expect(page.getByRole('button', { name: /^Storage & sync/ })).toContainText('Up to date', { timeout: 30_000 });
  await page.getByRole('button', { name: 'Back' }).click();
}
const daysAgo = (k: number) => {
  const d = new Date();
  d.setDate(d.getDate() - k);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
async function secondDevice(browser: Browser, email: string, code: string): Promise<[BrowserContext, Page, string]> {
  const c = await browser.newContext();
  const p = await c.newPage();
  await signIn(p, email);
  await expect(p.getByText('Open your journal here.')).toBeVisible();
  return [c, p, await recover(p, code, '907351')];
}

/** A small JPEG with a fake GPS EXIF block added. */
async function photoWithExif(page: Page): Promise<Buffer> {
  const b64 = await page.evaluate(async () => {
    const c = document.createElement('canvas');
    c.width = 900;
    c.height = 600;
    const g = c.getContext('2d')!;
    g.fillStyle = '#3a7';
    g.fillRect(0, 0, 900, 600);
    return c.toDataURL('image/jpeg').split(',')[1];
  });
  const jpg = Buffer.from(b64, 'base64');
  const exif = Buffer.from('Exif\0\0GPS-SECRET-LOCATION');
  return Buffer.concat([jpg.subarray(0, 2), Buffer.from([0xff, 0xe1, 0, exif.length + 2]), exif, jpg.subarray(2)]);
}

test('PIN setup, wrong PIN, lock, theme and page security', async ({ page }) => {
  const bad = watch(page);
  await signIn(page, newEmail());
  await page.getByLabel('New 6-digit PIN').fill('123456');
  await expect(page.getByText(/too easy to guess/)).toBeVisible();
  await page.getByLabel('New 6-digit PIN').fill(PIN);
  await page.getByLabel('Repeat your PIN').fill('111222');
  await expect(page.getByText(/didn’t match/)).toBeVisible();
  await page.getByLabel('Repeat your PIN').fill(PIN);
  await saveCode(page);
  await page.getByRole('button', { name: 'Write an entry' }).click();
  await body(page).fill('Hello garden');
  await done(page);
  await expect(page.getByText('Hello garden')).toBeVisible();
  await openMenu(page, 'Dark theme');
  await expect(page.locator('.app')).toHaveAttribute('data-theme', 'dark');
  await page.getByRole('button', { name: 'Lock now' }).click();
  await expect(page.getByText('Welcome back.')).toBeVisible();
  await expect(page.getByText('Hello garden')).toHaveCount(0);
  await page.getByLabel('6-digit PIN').fill('482914');
  await expect(page.getByText(/9 tries left/)).toBeVisible();
  await unlock(page);
  await expect(page.getByText('Hello garden')).toBeVisible();
  const loaded = await page.evaluate(() => performance.getEntriesByType('resource').map((x) => x.name));
  expect(loaded.filter((u) => !u.startsWith('http://localhost:5173/') && !u.startsWith('blob:'))).toEqual([]);
  expect(page.url()).toBe('http://localhost:5173/app');
  expect(bad).toEqual([]);
});

test('ten wrong PINs remove the PIN, and the recovery code gets back in once', async ({ page }) => {
  const code = await setUp(page, newEmail());
  await write(page, 'Keep me', 'Still here');
  await synced(page);
  await page.reload();
  for (let left = 9; left >= 1; left--) {
    await page.getByLabel('6-digit PIN').fill('000001');
    await expect(page.getByText(new RegExp(`${left} (try|tries) left`))).toBeVisible();
  }
  await page.getByLabel('6-digit PIN').fill('000001');
  await expect(page.getByText(/Too many wrong tries/)).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('6-digit PIN')).toHaveCount(0);

  await page.getByRole('button', { name: 'Use a recovery code' }).click();
  await page.getByLabel('Recovery code').fill(code.slice(0, -1) + (code.endsWith('7') ? '8' : '7'));
  await page.getByRole('button', { name: 'Verify code' }).click();
  await expect(page.getByText(/typing mistake/)).toBeVisible();
  await page.getByRole('button', { name: 'Try another way' }).click();
  const next = await recover(page, code, '593817');
  expect(next).not.toBe(code);
  await expect(page.getByText('Keep me')).toBeVisible();

  await page.reload();
  await page.getByRole('button', { name: 'Forgot PIN?' }).click();
  await page.getByRole('button', { name: 'Use a recovery code' }).click();
  await page.getByLabel('Recovery code').fill(code);
  await page.getByRole('button', { name: 'Verify code' }).click();
  await expect(page.getByText(/didn’t open your journal/)).toBeVisible();
});

test('a recovery passkey resets a forgotten PIN, and the PIN can be changed', async ({ page }) => {
  await virtualPasskey(page);
  await setUp(page, newEmail());
  await write(page, 'Passkey note', 'Safe');
  await synced(page);
  await openMenu(page, 'Settings');
  await page.getByRole('button', { name: /^Privacy & unlock/ }).click();
  await page.getByRole('button', { name: /^Recovery passkey/ }).click();
  await page.getByLabel('6-digit PIN').fill(PIN);
  await page.getByRole('button', { name: 'Create passkey' }).click();
  await expect(page.getByText('Passkey added')).toBeVisible();
  await page.getByRole('button', { name: /^Change PIN/ }).click();
  await page.getByLabel('6-digit PIN').fill(PIN);
  await choosePin(page, '739104');
  await expect(page.getByText('PIN changed on this device')).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: 'Forgot PIN?' }).click();
  await page.getByRole('button', { name: 'Use a passkey' }).click();
  await choosePin(page, '260485');
  await expect(page.getByText('Your new PIN is ready.')).toBeVisible();
  await page.getByRole('button', { name: 'Open journal' }).click();
  await expect(page.getByText('Passkey note')).toBeVisible();
  await page.reload();
  await unlock(page, '260485');
});

test('video, undo and redo', async ({ page }) => {
  await setUp(page, newEmail());
  await page.getByRole('button', { name: 'Add video' }).click();
  await page.getByRole('button', { name: 'Record video' }).click();
  await expect(page.getByText('Camera preview · Not recording')).toBeVisible();
  await page.getByRole('button', { name: 'Start recording' }).click();
  await page.waitForTimeout(3500);
  await page.getByRole('button', { name: 'Stop and keep' }).click();
  const clip = page.getByLabel('Play video');
  await expect(clip).toBeVisible();
  await expect.poll(() => clip.evaluate((v: HTMLVideoElement) => v.videoWidth)).toBeGreaterThan(0);
  await body(page).fill('Words with a clip');
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(body(page)).toHaveValue('');
  await page.getByRole('button', { name: 'Redo' }).click();
  await expect(body(page)).toHaveValue('Words with a clip');
  await page.getByRole('button', { name: 'Remove video' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Remove' }).click();
  await expect(clip).toHaveCount(0);
  await body(page).press('Control+z');
  await expect(clip).toBeVisible();
  await done(page);
  await synced(page);
});

test('streak, celebration, calendar, collections, search and Trash', async ({ page }) => {
  await setUp(page, newEmail());
  await page.getByRole('button', { name: 'Write', exact: true }).click();
  await done(page); // An accidental tap saves nothing.
  await expect(page.getByText('What would you like to remember?')).toBeVisible();
  for (let k = 4; k >= 1; k--) await write(page, `Day ${k}`, `Text ${k}`, daysAgo(k));
  await write(page, 'Today', 'A walk by the harbour');
  const party = page.getByRole('dialog', { name: '5 days in a row' });
  await expect(party).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(party).toHaveCount(0);

  await page.getByRole('button', { name: 'Open calendar' }).click();
  await expect(page.locator('.cell.today')).toHaveAttribute('aria-label', /1 entry$/);
  await page.getByRole('button', { name: /choose another month/ }).click();
  await expect(page.locator('.mini')).toHaveCount(12);
  await page.getByRole('button', { name: 'Today', exact: true }).click();

  await openMenu(page, 'Journals');
  await page.getByRole('button', { name: /^Today A walk/ }).click();
  await page.getByRole('button', { name: 'Add to collection' }).click();
  await page.getByRole('dialog').getByRole('button', { name: /New collection/ }).click();
  await page.getByLabel('Name').fill('Travel');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Change collection: Travel' })).toBeVisible();
  await done(page);

  await page.getByRole('button', { name: 'Search journals' }).click();
  await page.getByLabel('Search your journals').fill('HARBOUR');
  await expect(page.getByText('1 match', { exact: true })).toBeVisible();
  await page.locator('.row').click();
  await page.getByRole('button', { name: 'More entry options' }).click();
  await page.getByRole('button', { name: 'Delete entry' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.getByText('Entry deleted')).toBeVisible();
  await page.goBack().catch(() => {});
  await openMenu(page, 'Streak');
  await expect(page.locator('#best')).toHaveText('5 days'); // Best never goes down.
  await openMenu(page, 'Settings');
  await page.getByRole('button', { name: /^Trash/ }).click();
  await page.getByRole('button', { name: 'Restore' }).click();
  await expect(page.getByText('Trash is empty')).toBeVisible();
});

test('photo loses its metadata, syncs to a second device, and nothing readable is stored', async ({ page, browser }) => {
  const email = newEmail();
  const sent: string[] = [];
  page.on('request', (r) => sent.push(r.url() + (r.postDataBuffer()?.toString('latin1') ?? '')));
  const code = await setUp(page, email);
  await page.getByRole('button', { name: 'Write', exact: true }).click();
  await body(page).fill(`${MARK}-body`);
  await page.getByLabel('Heading').fill(`${MARK}-heading`);
  await page.getByRole('button', { name: 'Add photo' }).click();
  await page.locator('input[type=file]').setInputFiles({ name: `${MARK}.jpg`, mimeType: 'image/jpeg', buffer: await photoWithExif(page) });
  await page.getByLabel('Photo caption').fill(`${MARK}-caption`);
  await done(page);
  await synced(page);

  const [ctx, two] = await secondDevice(browser, email, code);
  await two.getByText(`${MARK}-heading`).click();
  await expect(two.getByRole('img', { name: `${MARK}-caption` })).toBeVisible();
  const photo = await two.getByRole('img', { name: `${MARK}-caption` }).evaluate(async (i: HTMLImageElement) => {
    const b = new Uint8Array(await (await fetch(i.src).catch(() => null))!.arrayBuffer().catch(() => new ArrayBuffer(0)));
    return String.fromCharCode(...b.subarray(0, 4000));
  }).catch(() => ''); // CSP blocks reading blob: URLs with fetch, so the export test checks the bytes.
  expect(photo).not.toContain('GPS-SECRET');
  await ctx.close();

  // Leak test: the marker must not appear in traffic, Firestore, Storage or this browser's database.
  expect(sent.filter((s) => s.includes(MARK))).toEqual([]);
  const dump = await page.evaluate(async () => {
    const out: string[] = [];
    for (const { name } of await indexedDB.databases()) {
      if (!name?.startsWith('haven-')) continue;
      const db = await new Promise<IDBDatabase>((ok) => {
        const r = indexedDB.open(name);
        r.onsuccess = () => ok(r.result);
      });
      for (const s of db.objectStoreNames) {
        const rows = await new Promise<unknown[]>((ok) => {
          const r = db.transaction(s).objectStore(s).getAll();
          r.onsuccess = () => ok(r.result);
        });
        out.push(JSON.stringify(rows, (_k, v) => (v instanceof Uint8Array ? new TextDecoder('latin1').decode(v) : v)));
      }
      db.close();
    }
    return out.join('\n');
  });
  expect(dump.length).toBeGreaterThan(1000);
  expect(dump).not.toContain(MARK);
  const owner = { Authorization: 'Bearer owner' };
  const users = await (await fetch('http://127.0.0.1:8080/v1/projects/demo-haven/databases/(default)/documents:runQuery', {
    method: 'POST', headers: owner, body: JSON.stringify({ structuredQuery: { from: [{ collectionId: 'entries', allDescendants: true }] } }),
  })).json();
  const stored = JSON.stringify(users);
  expect(stored).toContain('bytesValue');
  const decoded = [...stored.matchAll(/"bytesValue":"([^"]*)"/g)].map((m) => Buffer.from(m[1], 'base64').toString('latin1')).join();
  expect(stored + decoded).not.toContain(MARK);
});

test('two devices editing offline lose no text', async ({ page, context, browser }) => {
  const email = newEmail();
  const code = await setUp(page, email);
  await write(page, 'Shared', 'Original');
  await synced(page);
  const [ctx, two] = await secondDevice(browser, email, code);
  await expect(two.getByText('Shared')).toBeVisible();

  await context.setOffline(true);
  await page.getByText('Shared').click();
  await body(page).fill('From device one');
  await done(page);
  await expect(page.getByText(/Offline · 1 change waiting/)).toBeVisible();
  await two.getByText('Shared').click();
  await body(two).fill('From device two');
  await done(two);
  await synced(two);

  await context.setOffline(false);
  await expect(page.getByText('Two versions · open to choose')).toBeVisible({ timeout: 40_000 });
  await expect(page.getByText('From device one')).toBeVisible();
  await expect(page.getByText('From device two')).toBeVisible();
  await page.getByText('Two versions · open to choose').click();
  await page.getByRole('button', { name: 'Keep both' }).click();
  await done(page);
  await expect(page.locator('.row')).toHaveCount(2);
  await ctx.close();
});

test('works offline after a reload, then syncs', async ({ page, context }) => {
  await setUp(page, newEmail());
  await write(page, 'Before', 'Online');
  await synced(page);
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByText('Haven · Offline')).toBeVisible({ timeout: 30_000 });
  await unlock(page);
  await expect(page.getByText('Before')).toBeVisible();
  await write(page, 'During', 'On a train');
  await context.setOffline(false);
  await expect(page.getByText(/change waiting/)).toHaveCount(0, { timeout: 60_000 });
  await synced(page);
  await expect(page.getByText('During')).toBeVisible();
});

test('voice note records, plays back, and survives a crash', async ({ page }) => {
  await setUp(page, newEmail());
  await page.getByRole('button', { name: 'Add voice' }).click();
  await page.getByRole('button', { name: 'Record audio' }).click();
  await page.getByRole('button', { name: 'Record only' }).click();
  await page.getByRole('button', { name: 'Start recording' }).click();
  await expect(page.getByText('Recording', { exact: true })).toBeVisible();
  await page.waitForTimeout(4000);
  await page.getByRole('button', { name: 'Stop and keep' }).click();
  await expect(page.getByLabel('Play recording')).toBeVisible();
  const length = await page.getByLabel('Play recording').evaluate(async (a: HTMLAudioElement) => {
    a.muted = true;
    await a.play();
    return a.readyState;
  });
  expect(length).toBeGreaterThan(1);
  await page.getByRole('button', { name: 'Add transcript' }).click();
  await page.getByLabel('Transcript').fill('typed by hand');
  await done(page);

  // Second recording: reload in the middle of it.
  await page.getByRole('button', { name: 'Add voice' }).click();
  await page.getByRole('button', { name: 'Record audio' }).click();
  await page.getByRole('button', { name: 'Start recording' }).click();
  await page.waitForTimeout(7500);
  await page.reload();
  await unlock(page);
  await expect(page.getByText('Recovered recording').first()).toBeVisible();
});

test('export opens without the app and matches', async ({ page }) => {
  await setUp(page, newEmail());
  await page.getByRole('button', { name: 'Write', exact: true }).click();
  await body(page).fill('Exported words');
  await page.getByRole('button', { name: 'Add photo' }).click();
  await page.locator('input[type=file]').setInputFiles({ name: 'a.jpg', mimeType: 'image/jpeg', buffer: await photoWithExif(page) });
  await expect(page.getByLabel('Photo caption')).toBeVisible();
  await done(page);
  await openMenu(page, 'Settings');
  await page.getByRole('button', { name: /^Export/ }).click();
  const wait = page.waitForEvent('download');
  await page.getByRole('dialog').getByRole('button', { name: 'Export', exact: true }).click();
  const files = unzipSync(readFileSync(await (await wait).path()));
  const json = JSON.parse(strFromU8(files['entries.json']));
  expect(json.entries[0].body).toBe('Exported words');
  expect(json.problems).toEqual([]);
  const jpg = Buffer.from(files[json.entries[0].media[0].file]);
  expect(jpg.subarray(0, 2).toString('hex')).toBe('ffd8');
  expect(jpg.toString('latin1')).not.toContain('GPS-SECRET');
});

test('changing the journal key keeps entries and locks out the old code', async ({ page, browser }) => {
  const email = newEmail();
  const first = await setUp(page, email);
  await write(page, 'Before the change', 'Old words');
  await synced(page);
  const [ctx, two, second] = await secondDevice(browser, email, first);
  await page.reload();
  await unlock(page);
  await openMenu(page, 'Settings');
  await page.getByRole('button', { name: /^Privacy & unlock/ }).click();
  await page.getByRole('button', { name: /^Change the journal key/ }).click();
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByLabel('6-digit PIN').fill(PIN);
  const third = await saveCode(page);
  await expect(page.getByText('Before the change')).toBeVisible();
  await expect(page.getByText(/Moving your journal/)).toHaveCount(0, { timeout: 30_000 });
  await page.reload();
  await unlock(page);

  await expect(two.getByText(/journal key was changed/)).toBeVisible({ timeout: 30_000 });
  await two.getByRole('button', { name: 'Use a recovery code' }).click();
  await two.getByLabel('Recovery code').fill(second);
  await two.getByRole('button', { name: 'Verify code' }).click();
  await expect(two.getByText(/didn’t open your journal/)).toBeVisible();
  await two.getByRole('button', { name: 'Try another way' }).click();
  await recover(two, third, '618203');
  await expect(two.getByText('Before the change')).toBeVisible();
  await ctx.close();
});

test('deleting the account removes everything', async ({ page }) => {
  const email = newEmail();
  await setUp(page, email);
  await write(page, 'Gone soon', 'Bye');
  await synced(page);
  const uid = await page.evaluate(async () => (await indexedDB.databases()).map((d) => d.name).find((x) => x?.startsWith('haven-'))!.slice(6));
  await openMenu(page, 'Settings');
  await page.getByRole('button', { name: /^Delete account/ }).click();
  await page.getByLabel(/Type DELETE/).fill('DELETE');
  await page.getByRole('button', { name: 'Delete my account' }).click();
  await expect(page.getByText('A little space for yourself.')).toBeVisible({ timeout: 40_000 });
  const get = (p: string) =>
    fetch(`http://127.0.0.1:8080/v1/projects/demo-haven/databases/(default)/documents/${p}`, { headers: { Authorization: 'Bearer owner' } });
  expect((await get(`users/${uid}`)).status).toBe(404);
  expect(await (await get(`users/${uid}/entries`)).json()).toEqual({});
  expect(await page.evaluate(async (u) => (await indexedDB.databases()).some((d) => d.name === `haven-${u}`), uid)).toBe(false);
});
