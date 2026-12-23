/** Settings, privacy and unlock, storage and sync, sign-out. Follows the mock. */
import { useEffect, useState, type ReactNode } from 'react';
import type { Bytes } from '../crypto/core';
import type { PinSlot } from '../crypto/vault';
import { buildExport, download } from '../data/export';
import type { LocalStore, VaultRow } from '../data/local';
import { FREE_PLAN } from '../data/mediaStore';
import { changeSlots, MAX_SLOTS, passkeyMethod, savePin } from '../data/vaultOps';
import type { Journal } from '../data/journal';
import { Chevron, type Theme } from '../shared/gate';
import { ChoosePin, codeCopy, deviceName, EnterPin, SaveCode, useTask } from './access';
import { Ic, plural } from './art';
import { musicOn, setMusic } from './music';
import { Confirm, Dialog, Header, useJournal, useUi } from './ui';

function Option(p: { title: string; hint: string; value?: string; toggle?: boolean; onClick?: () => void; disabled?: boolean }) {
  return (
    <button
      className="optionRow"
      onClick={p.onClick}
      disabled={p.disabled}
      {...(p.toggle === undefined ? {} : { role: 'switch', 'aria-checked': p.toggle, 'aria-label': p.title })}
    >
      <span>
        <b>{p.title}</b>
        <small>{p.hint}</small>
      </span>
      {p.toggle === undefined ? (
        <strong className="rowEnd">
          {p.value && <span>{p.value}</span>}
          <Chevron />
        </strong>
      ) : (
        <span className="switchTrack" aria-hidden="true" />
      )}
    </button>
  );
}

const Pick = (p: { title: string; hint: string; label: string; value: string | number; options: [string | number, string][]; onChange: (v: string) => void }) => (
  <label className="optionRow">
    <span>
      <b>{p.title}</b>
      <small>{p.hint}</small>
    </span>
    <span className="intervalSelect">
      <select aria-label={p.label} value={p.value} onChange={(e) => p.onChange(e.target.value)}>
        {p.options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
      <Chevron />
    </span>
  </label>
);

const size = (n: number) =>
  n >= 1e9 ? `${(n / 1e9).toFixed(2)} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)} MB` : `${Math.ceil(n / 1000)} KB`;

export function syncText(j: Journal): string {
  const { pending, syncing, online, error } = j.status;
  const n = plural(pending, 'change');
  if (error && pending) return 'Couldn’t sync';
  if (!online) return pending ? `Offline · ${n} waiting` : 'Offline';
  if (syncing && pending) return `Syncing ${n}…`;
  return pending ? `${n} waiting` : 'Up to date';
}

function ExportDialog() {
  const j = useJournal();
  const { dialog } = useUi();
  const [at, setAt] = useState('');
  const t = useTask();
  const run = () =>
    t.run(async () => {
      const { zips, missing } = await buildExport(j, (n, all) => setAt(`${n} of ${all}`));
      zips.forEach((z) => download(z.name, z.blob));
      setAt(missing ? `Done, but ${plural(missing, 'item')} could not be read. They are listed in entries.json.` : 'Done. Check your downloads.');
    });
  return (
    <Dialog title="Export your journal">
      <p>You get a ZIP with every entry as text, plus your photos, voice notes and videos. Trash is not included.</p>
      <p>
        <b>The ZIP is not encrypted.</b> Anyone who opens it can read it.
      </p>
      <p role="status" className="sub">
        {at}
      </p>
      <p className="err">{t.error}</p>
      <div className="acts">
        <button className="btn ghost" onClick={() => dialog(null)}>
          Close
        </button>
        <button className="btn pri" disabled={t.busy} onClick={() => void run()}>
          Export
        </button>
      </div>
    </Dialog>
  );
}

function SignOutDialog({ onSignOut }: { onSignOut: () => void }) {
  const j = useJournal();
  const ui = useUi();
  const { pending, online, syncing, error } = j.status;
  const held = pending > 0 || !online;
  const title = syncing && pending ? 'Finishing sync…' : error && pending ? 'Sync didn’t finish' : !online ? 'You’re offline' : held ? 'Sync before signing out?' : 'Sign out on this device?';
  return (
    <Dialog title={title} className="d-exitDemo">
      <p role="status">
        {held
          ? `${pending ? `${plural(pending, 'change')} ${pending === 1 ? 'isn’t' : 'aren’t'} confirmed in the cloud.` : 'Haven can’t verify your cloud copies while offline.'} Nothing will be cleared. Lock instead to keep working later.`
          : 'All changes are synced. Signing out clears the copies and the PIN on this device, not your cloud journal. You’ll need your recovery code or passkey to open it here again.'}
      </p>
      {held
        ? online && !syncing && (
            <button className="btn pri" onClick={() => void j.retryNow()}>
              {error ? 'Retry sync' : 'Sync now'}
            </button>
          )
        : (
            <button className="btn pri" onClick={onSignOut}>
              Sign out and clear local copies
            </button>
          )}
      <button className="btn" onClick={ui.lock}>
        Lock instead
      </button>
      <button className="btn ghost" onClick={() => ui.dialog(null)}>
        Cancel
      </button>
    </Dialog>
  );
}

export function Settings({ onSignOut, onDelete }: { onSignOut: () => void; onDelete: () => void }) {
  const j = useJournal();
  const ui = useUi();
  const [music, set] = useState(musicOn);
  return (
    <>
      <Header title="Journals" back={() => ui.go({ v: 'home' })} right={<span className="fine">{ui.email}</span>} />
      <div className="page preferences">
        <h1>Settings</h1>
        <p className="sub">Personalize this device.</p>
        <h2>Journal</h2>
        <Option title="Privacy & unlock" hint="Device PIN, recovery and auto-lock" onClick={() => ui.go({ v: 'security' })} />
        <Option title="Storage & sync" hint="Local copies and pending changes" value={syncText(j)} onClick={() => ui.go({ v: 'storage' })} />
        <div className="optionRow appearance">
          <span>
            <b id="themeLabel">Appearance</b>
          </span>
          <div className="themeChoices" role="group" aria-labelledby="themeLabel">
            {(['light', 'dark'] as Theme[]).map((v) => (
              <button key={v} aria-pressed={ui.theme === v} onClick={() => ui.setTheme(v)}>
                <Ic n={`${v}_mode`} />
                {v === 'light' ? 'Light' : 'Dark'}
              </button>
            ))}
          </div>
        </div>
        <Option
          title="Growth music"
          hint="When your plant grows or you replay it"
          toggle={music}
          onClick={() => {
            setMusic(!music);
            set(!music);
          }}
        />
        <Pick
          title="Voice notes"
          hint="Whether speech is turned into text"
          label="Voice notes"
          value={j.settings.voiceChoice ?? ''}
          options={[
            ['', 'Ask me'],
            ['transcribe', 'Transcribe'],
            ['record', 'Record only'],
          ]}
          onChange={(v) => j.setSettings({ voiceChoice: (v || null) as never })}
        />
        <Option title="Trash" hint="Deleted entries, kept for 30 days" onClick={() => ui.go({ v: 'trash' })} />
        <Option title="Export" hint="Download everything as a ZIP" onClick={() => ui.dialog(<ExportDialog />)} />
        <h2>Account</h2>
        <Option title="Lock now" hint="Clear this screen until you enter your PIN" onClick={ui.lock} />
        <Option title="Sign out" hint="Review local files before signing out" onClick={() => ui.dialog(<SignOutDialog onSignOut={onSignOut} />)} />
        {!FREE_PLAN && <Option title="Delete account" hint="Removes everything, for good" onClick={onDelete} />}
      </div>
    </>
  );
}

export interface SecurityProps {
  data: VaultRow;
  store: LocalStore;
  pin: PinSlot | null;
  reload: () => Promise<void>;
  onRotate: () => void;
}

/** Asks for the current PIN, then shows the next step with the raw vault key. */
function AfterPin(p: SecurityProps & { title: string; next: (vk: Bytes, pin: string) => ReactNode }) {
  const ui = useUi();
  const [body, setBody] = useState<ReactNode>(null);
  if (body) return body;
  return (
    <Dialog title="Confirm your current PIN">
      <p className="sub">Verify access before you {p.title}.</p>
      {p.pin && <EnterPin uid={ui.uid} store={p.store} slot={p.pin} label="Confirm PIN" onLocked={ui.lock} onVk={(vk, pin) => setBody(p.next(vk, pin))} />}
      <button className="btn ghost" onClick={() => ui.dialog(null)}>
        Cancel
      </button>
    </Dialog>
  );
}

function AddPasskey({ email, onDone }: { email: string; onDone: (m: Awaited<ReturnType<typeof passkeyMethod>>) => Promise<void> }) {
  const { dialog } = useUi();
  const t = useTask();
  return (
    <Dialog title="Add a recovery passkey">
      <p className="sub">
        A passkey can help you recover your journal if you forget your PIN. You’ll be asked twice: once to create it and once to test it.
      </p>
      <p className="err" role="alert">
        {t.error}
      </p>
      <button className="btn pri" disabled={t.busy} onClick={() => void t.run(async () => onDone(await passkeyMethod(email, deviceName())))}>
        Create passkey
      </button>
      <button className="btn ghost" onClick={() => dialog(null)}>
        Cancel
      </button>
    </Dialog>
  );
}

export function Security(p: SecurityProps) {
  const j = useJournal();
  const ui = useUi();
  const [labels, setLabels] = useState<Record<string, string | null>>({});
  const t = useTask();
  const online = j.status.online;
  const { slots, vault } = p.data;
  const passkeys = slots.filter((s) => s.type === 'passkey');

  useEffect(() => {
    void Promise.all(passkeys.map(async (s) => [s.id, await j.slotLabel(s)] as const)).then((x) => setLabels(Object.fromEntries(x)));
  }, [p.data]);

  const finish = async (vk: Bytes, text: string) => {
    vk.fill(0);
    await p.reload();
    ui.dialog(null);
    ui.toast(text);
  };
  const ask = (title: string, next: (vk: Bytes, pin: string) => ReactNode) => ui.dialog(<AfterPin {...p} title={title} next={next} />);

  return (
    <>
      <Header title="Settings" back={() => ui.go({ v: 'settings' })} right={<span />} />
      <div className="page preferences">
        <h1>Privacy & unlock</h1>
        <p className="sub">Signing in finds the journal. Unlocking makes it readable.</p>
        <h2>Unlock methods</h2>
        <Option
          title="Change PIN"
          hint="Only on this device"
          onClick={() =>
            ask('change the PIN on this device', (vk) => (
              <ChoosePin
                cancel="Cancel"
                onCancel={() => ui.dialog(null)}
                onDone={async (pin) => {
                  await savePin(ui.uid, p.store, vault.vkVersion, vk, pin);
                  await finish(vk, 'PIN changed on this device');
                }}
                wrap={(again, body) => (
                  <Dialog key={String(again)} title={again ? 'Confirm your PIN' : 'Choose a new PIN'}>
                    <p className="sub">{again ? 'Repeat the same six digits.' : 'Your entries and other devices won’t change.'}</p>
                    {body}
                  </Dialog>
                )}
              />
            ))
          }
        />
        <Option
          title="New recovery code"
          hint="The old code stops working"
          disabled={!online}
          onClick={() =>
            ask('replace your recovery code', (vk) => (
              <SaveCode
                onDone={async (m) => {
                  await changeSlots(ui.uid, vk, vault.vkVersion, [m], slots.filter((s) => s.type === 'recovery'));
                  await finish(vk, 'New recovery code saved');
                }}
                wrap={(checking, group, body) => {
                  const c = codeCopy(checking, group, true);
                  return (
                    <Dialog key={String(checking)} title={c.title}>
                      <p className="sub">{c.text}</p>
                      {body}
                    </Dialog>
                  );
                }}
              />
            ))
          }
        />
        <Option
          title="Recovery passkey"
          hint={passkeys.length ? 'Add another backup way to unlock' : 'Add a backup way to unlock'}
          disabled={!online || slots.length >= MAX_SLOTS}
          onClick={() =>
            ask('add a passkey', (vk) => (
              <AddPasskey
                email={ui.email}
                onDone={async (m) => {
                  await changeSlots(ui.uid, vk, vault.vkVersion, [m], []);
                  await finish(vk, 'Passkey added');
                }}
              />
            ))
          }
        />
        {passkeys.map((s) => (
          <div className="optionRow" key={s.id}>
            <span>
              <b>{labels[s.id] || 'Passkey'}</b>
              <small>Can recover your journal</small>
            </span>
            <button
              className="btn ghost danger"
              disabled={!online}
              onClick={() =>
                ui.dialog(
                  <Confirm
                    title="Remove this passkey?"
                    yes="Remove"
                    onYes={() =>
                      void t.run(async () => {
                        await changeSlots(ui.uid, new Uint8Array(32), vault.vkVersion, [], [s]);
                        await p.reload();
                      })
                    }
                  >
                    If a device was stolen, use “Change the journal key” instead. That also locks out anyone who copied the old key.
                  </Confirm>,
                )
              }
            >
              Remove
            </button>
          </div>
        ))}
        <p className="err">{t.error}</p>
        <h2>This journal</h2>
        <Pick
          title="Auto-lock"
          hint="After leaving the app"
          label="Auto-lock interval"
          value={j.settings.autoLockMinutes}
          options={[1, 5, 15, 30, 60].map((n) => [n, `${n} min`])}
          onChange={(v) => j.setSettings({ autoLockMinutes: Number(v) })}
        />
        <Option
          title="Change the journal key"
          hint="If a device or recovery code may be in someone else’s hands"
          disabled={!online || j.status.pending > 0 || j.status.rotating}
          value={j.status.rotating ? 'In progress' : undefined}
          onClick={() =>
            ui.dialog(
              <Confirm title="Change the journal key?" yes="Continue" onYes={p.onRotate}>
                Your entries are locked with a new key. Your recovery code and passkeys stop working, and other devices must recover access. You’ll save a new code now.
              </Confirm>,
            )
          }
        />
        <Option title="Lock now" hint="Clear this screen until you enter your PIN" onClick={ui.lock} />
      </div>
    </>
  );
}

export function Storage() {
  const j = useJournal();
  const ui = useUi();
  const [local, setLocal] = useState<number | null>(null);
  const { pending, online, syncing, error } = j.status;
  useEffect(() => void navigator.storage?.estimate?.().then((e) => setLocal(e.usage ?? 0)), [j.version]);
  const files = [...j.entries.values()].reduce((n, e) => n + e.media.length, 0);
  return (
    <>
      <Header title="Settings" back={() => ui.go({ v: 'settings' })} right={<span />} />
      <div className="page preferences">
        <h1>Storage & sync</h1>
        <p className="sub">Text is kept on this device for offline use. Photos and clips download when you open them.</p>
        <div className="usage">
          <div>
            <small>On this device</small>
            <b>{local === null ? '…' : size(local)}</b>
          </div>
          <div>
            <small>Files in the cloud</small>
            <b>{size(j.mediaBytes())}</b>
          </div>
        </div>
        <h2>{syncText(j)}</h2>
        <p className="sub" role="status">
          {pending ? 'Pending edits stay on this device until sync succeeds.' : 'No pending changes.'}
        </p>
        {pending > 0 && online && !syncing && (
          <div className="syncActions">
            <button className="btn pri" onClick={() => void j.retryNow()}>
              {error ? 'Retry' : 'Sync now'}
            </button>
          </div>
        )}
        <h2>In your journal</h2>
        <div className="optionRow">
          <span>
            <b>Entries</b>
            <small>Includes captions and transcripts for offline search</small>
          </span>
          <strong>{j.entries.size}</strong>
        </div>
        <div className="optionRow">
          <span>
            <b>Photos and clips</b>
            <small>{FREE_PLAN ? 'The free plan holds about 1 GB in total' : 'Stored encrypted'}</small>
          </span>
          <strong>{files}</strong>
        </div>
        {pending > 0 && (
          <button
            className="btn ghost reviewDiscard"
            disabled={syncing}
            onClick={() =>
              ui.dialog(
                <Confirm
                  title="Discard unsynced changes?"
                  yes="Discard unsynced changes"
                  no="Keep changes"
                  onYes={() => void j.discardPending().then((ok) => ui.toast(ok ? 'Unsynced changes discarded' : 'Sync status changed. Nothing discarded'))}
                >
                  {plural(pending, 'change')} on this device will go back to the last synced version. New entries that never synced will be lost. This can’t be undone.
                </Confirm>,
              )
            }
          >
            Discard unsynced changes…
          </button>
        )}
      </div>
    </>
  );
}
