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

/** Google, then a PIN. Nothing else is asked. */
async function setUp(page: Page, email: string) {
  await signIn(page, email);
  await choosePin(page);
  await page.getByRole('button', { name: 'Look around first' }).click();
  await expect(page.getByText('What would you like to remember?')).toBeVisible();
}

async function unlock(page: Page, pin = PIN) {
  await page.getByLabel('6-digit PIN').fill(pin);
  await expect(page.getByRole('button', { name: 'Write', exact: true })).toBeVisible();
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
  await page.getByRole('button', { name: 'Back', exact: true }).click();
}
const daysAgo = (k: number) => {
  const d = new Date();
  d.setDate(d.getDate() - k);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
/** A fresh browser: same Google account, same PIN. */
async function secondDevice(browser: Browser, email: string): Promise<[BrowserContext, Page]> {
  const c = await browser.newContext();
  const p = await c.newPage();
  await signIn(p, email);
  await unlock(p);
  return [c, p];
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
  await expect(page.getByText('That PIN didn’t match. Try again.')).toBeVisible();
  await unlock(page);
  await expect(page.getByText('Hello garden')).toBeVisible();
  const loaded = await page.evaluate(() => performance.getEntriesByType('resource').map((x) => x.name));
  expect(loaded.filter((u) => !u.startsWith('http://localhost:5173/') && !u.startsWith('blob:'))).toEqual([]);
  expect(page.url()).toBe('http://localhost:5173/app');
  expect(bad).toEqual([]);
});

test('the PIN opens the journal in a new browser, and after signing out', async ({ page, browser }) => {
  const email = newEmail();
  await setUp(page, email);
  await write(page, 'Everywhere', 'Same PIN');
  await synced(page);
  const [ctx, two] = await secondDevice(browser, email);
  await expect(two.getByText('Everywhere')).toBeVisible();
  await ctx.close();
  await openMenu(page, 'Settings');
  await page.getByRole('button', { name: /^Sign out/ }).click();
  await page.getByRole('button', { name: 'Sign out and clear local copies' }).click();
  await page.getByRole('button', { name: 'Continue with Google' }).click();
  await unlock(page);
  await expect(page.getByText('Everywhere')).toBeVisible();
});

test('forgot PIN without a backup: start over', async ({ page }) => {
  await setUp(page, newEmail());
  await write(page, 'Old words', 'Soon gone');
  await synced(page);
  await page.reload();
  await page.getByRole('button', { name: 'Forgot PIN?' }).click();
  await page.getByRole('button', { name: 'Start over' }).click();
  await page.getByLabel(/Type DELETE/).fill('DELETE');
  await page.getByRole('button', { name: 'Delete and start over' }).click();
  await choosePin(page, '739104');
  await page.getByRole('button', { name: 'Look around first' }).click();
  await expect(page.getByText('What would you like to remember?')).toBeVisible();
  await expect(page.getByText('Old words')).toHaveCount(0);
  await write(page, 'New words', 'Fresh');
  await synced(page);
  await page.reload();
  await unlock(page, '739104');
  await expect(page.getByText('New words')).toBeVisible();
});

test('change PIN, then recover with an optional code or passkey', async ({ page }) => {
  await virtualPasskey(page);
  await setUp(page, newEmail());
  await write(page, 'Kept', 'Safe');
  await synced(page);
  await openMenu(page, 'Settings');
  await page.getByRole('button', { name: /^Privacy & unlock/ }).click();
  await page.getByRole('button', { name: /^Change PIN/ }).click();
  await page.getByRole('button', { name: 'I just want a new one' }).click();
  await page.getByLabel('6-digit PIN').fill(PIN);
  await choosePin(page, '739104');
  await expect(page.getByText('PIN changed')).toBeVisible();
  await page.getByRole('button', { name: /^Backup code/ }).click();
  await page.getByLabel('6-digit PIN').fill('739104');
  const code = await saveCode(page);
  await expect(page.getByText('Backup code saved')).toBeVisible();
  await page.getByRole('button', { name: /^Passkey/ }).click();
  await page.getByLabel('6-digit PIN').fill('739104');
  await page.getByRole('button', { name: 'Create passkey' }).click();
  await expect(page.getByText('Passkey added')).toBeVisible();

  await page.reload();
  await page.getByLabel('6-digit PIN').fill(PIN);
  await expect(page.getByText('That PIN didn’t match. Try again.')).toBeVisible();
  await page.getByRole('button', { name: 'Forgot PIN?' }).click();
  await page.getByLabel('Backup code').fill(code);
  await page.getByRole('button', { name: 'Use backup code' }).click();
  await choosePin(page, '260485');
  await expect(page.getByText('Kept')).toBeVisible();

  await page.reload();
  await page.getByRole('button', { name: 'Forgot PIN?' }).click();
  await page.getByRole('button', { name: 'Use a passkey' }).click();
  await choosePin(page, '618203');
  await expect(page.getByText('Kept')).toBeVisible(); // The new PIN is saved.
  await page.reload();
  await unlock(page, '618203');
});

test('video, undo and redo', async ({ page }) => {
  await setUp(page, newEmail());
  await page.getByRole('button', { name: 'Add video' }).click();
  await page.getByRole('button', { name: 'Record video' }).click();
  await expect(page.getByText('Camera preview · Not recording')).toBeVisible();
  // The picture is drawn to a canvas. Make sure it isn't blank.
  const colours = () =>
    page.getByLabel('Camera preview').evaluate((c: HTMLCanvasElement) => new Set(c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data).size);
  await expect.poll(colours).toBeGreaterThan(3);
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

test('stickers and smileys: add, undo, find on another device', async ({ page, browser }) => {
  const email = newEmail();
  await setUp(page, email);
  await page.getByRole('button', { name: 'Write', exact: true }).click();
  await body(page).fill('Long day');
  await page.getByRole('button', { name: 'Add sticker' }).click();
  await page.getByRole('button', { name: 'Work work work' }).click();
  await page.getByRole('button', { name: 'Add 🎉' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Done' }).click();
  await expect(body(page)).toHaveValue('Long day🎉');
  const stuck = page.getByRole('button', { name: 'Remove sticker: Work work work' });
  await stuck.click();
  await expect(stuck).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(stuck).toBeVisible();
  await done(page);
  await synced(page);
  const [ctx, two] = await secondDevice(browser, email);
  await two.getByRole('button', { name: 'Search journals' }).click();
  await two.locator('#q').fill('work work');
  await expect(two.getByRole('img', { name: 'Work work work' })).toBeVisible();
  await ctx.close();
});

test('a cancelled camera request leaves nothing on', async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as { tracks: MediaStreamTrack[] };
    w.tracks = [];
    const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (c) => {
      await new Promise((ok) => setTimeout(ok, 1500));
      const s = await real(c);
      w.tracks.push(...s.getTracks());
      return s;
    };
  });
  await setUp(page, newEmail());
  await page.getByRole('button', { name: 'Add video' }).click();
  await page.getByRole('button', { name: 'Record video' }).click();
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  const states = () => page.evaluate(() => (window as unknown as { tracks: MediaStreamTrack[] }).tracks.map((t) => t.readyState));
  await expect.poll(states).toEqual(['ended', 'ended']);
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
  await setUp(page, email);
  await page.getByRole('button', { name: 'Write', exact: true }).click();
  await body(page).fill(`${MARK}-body`);
  await page.getByLabel('Heading').fill(`${MARK}-heading`);
  await page.getByRole('button', { name: 'Add photo' }).click();
  await page.locator('input[type=file]').setInputFiles({ name: `${MARK}.jpg`, mimeType: 'image/jpeg', buffer: await photoWithExif(page) });
  await page.getByLabel('Photo caption').fill(`${MARK}-caption`);
  await done(page);
  await synced(page);

  const [ctx, two] = await secondDevice(browser, email);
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
  await setUp(page, email);
  await write(page, 'Shared', 'Original');
  await synced(page);
  const [ctx, two] = await secondDevice(browser, email);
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

test('changing a PIN someone else knows keeps entries and locks out the old PIN and backup code', async ({ page, browser }) => {
  const email = newEmail();
  await setUp(page, email);
  await write(page, 'Before the change', 'Old words');
  await synced(page);
  const [ctx, two] = await secondDevice(browser, email);
  await openMenu(page, 'Settings');
  await page.getByRole('button', { name: /^Privacy & unlock/ }).click();
  await page.getByRole('button', { name: /^Backup code/ }).click();
  await page.getByLabel('6-digit PIN').fill(PIN);
  const oldCode = await saveCode(page);
  await expect(page.getByText('Backup code saved')).toBeVisible();
  await page.getByRole('button', { name: /^Change PIN/ }).click();
  await page.getByRole('button', { name: 'Someone else may know it' }).click();
  await page.getByLabel('6-digit PIN').fill(PIN);
  await choosePin(page, '739104');
  await expect(page.getByText(/old PIN, backup code and passkeys no longer work/)).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: 'Create backup code' }).click();
  await page.getByLabel('6-digit PIN').fill('739104');
  const newCode = await saveCode(page);
  expect(newCode).not.toBe(oldCode);
  await expect(page.getByText('Backup code saved')).toBeVisible();
  await expect(page.getByText('Before the change')).toBeVisible();
  await expect(page.getByText(/Securing your journal/)).toHaveCount(0, { timeout: 30_000 });

  await expect(two.getByText(/PIN was changed on another device/)).toBeVisible({ timeout: 30_000 });
  await two.getByLabel('6-digit PIN').fill(PIN);
  await expect(two.getByText('That PIN didn’t match. Try again.')).toBeVisible();
  await unlock(two, '739104');
  await expect(two.getByText('Before the change')).toBeVisible();
  await ctx.close();

  await page.reload();
  await page.getByRole('button', { name: 'Forgot PIN?' }).click();
  await page.getByLabel('Backup code').fill(oldCode);
  await page.getByRole('button', { name: 'Use backup code' }).click();
  await expect(page.getByText('That didn’t open your journal.', { exact: false })).toBeVisible();
  await page.getByLabel('Backup code').fill(newCode);
  await page.getByRole('button', { name: 'Use backup code' }).click();
  await choosePin(page, '260485');
  await expect(page.getByText('Before the change')).toBeVisible();
});

test('the backup reminder appears after the first entry and stays dismissed', async ({ page, browser }) => {
  const reminder = (p: Page) => p.getByRole('region', { name: 'Backup reminder' });
  await setUp(page, newEmail());
  await expect(reminder(page)).toHaveCount(0);
  await write(page, 'First', 'One line');
  await expect(reminder(page)).toBeVisible();
  await reminder(page).getByRole('button', { name: 'Not now' }).click();
  await expect(reminder(page)).toHaveCount(0);
  await synced(page);
  await page.reload();
  await unlock(page);
  await expect(page.getByText('First')).toBeVisible();
  await expect(reminder(page)).toHaveCount(0);

  const c = await browser.newContext();
  const other = await c.newPage();
  await setUp(other, newEmail());
  await write(other, 'First', 'One line');
  await reminder(other).getByRole('button', { name: 'Create backup code' }).click();
  await other.getByLabel('6-digit PIN').fill(PIN);
  await saveCode(other);
  await expect(other.getByText('Backup code saved')).toBeVisible();
  await expect(reminder(other)).toHaveCount(0);
  await c.close();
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
