/** Settings, unlock methods, export, rotation and sign-out. */
import { useEffect, useState, type ReactNode } from 'react';
import type { Bytes } from '../crypto/core';
import type { Slot } from '../crypto/vault';
import { buildExport, download } from '../data/export';
import type { VaultRow } from '../data/local';
import { canRemove, changeSlots, MAX_SLOTS, passkeyMethod, type Method } from '../data/vaultOps';
import { deviceName, PassphraseForm, SaveCode, UnlockForm, useTask } from './access';
import { plural } from './art';
import { Confirm, Dialog, Header, useJournal, useUi } from './ui';

function Option(p: { title: string; hint: string; value?: ReactNode; onClick?: () => void; disabled?: boolean }) {
  return (
    <button className="optionRow" onClick={p.onClick} disabled={p.disabled}>
      <span>
        <b>{p.title}</b>
        <small>{p.hint}</small>
      </span>
      <strong>{p.value ?? '›'}</strong>
    </button>
  );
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
      <p>You get a ZIP with every entry as text, plus your photos and recordings. Trash is not included.</p>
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

export function Settings({ onSignOut, onDelete }: { onSignOut: () => void; onDelete: () => void }) {
  const j = useJournal();
  const ui = useUi();
  const s = j.status;
  const sync = !s.online ? 'Offline' : s.syncing ? 'Syncing…' : s.pending ? `${s.pending} waiting` : 'Up to date';
  return (
    <>
      <Header title="Settings" />
      <div className="page preferences">
        <h1>Settings</h1>
        <p className="sub">{ui.email}</p>
        <h2>Journal</h2>
        <Option title="Privacy & unlock" hint="Passkeys, recovery and auto-lock" onClick={() => ui.go({ v: 'security' })} />
        <Option title="Sync" hint="Tap to sync now" value={sync} onClick={() => void j.retryNow()} />
        <Option title="Appearance" hint="Switch between light and dark" value={ui.theme === 'dark' ? 'Dark' : 'Light'} onClick={() => ui.setTheme(ui.theme === 'dark' ? 'light' : 'dark')} />
        <label className="optionRow">
          <span>
            <b>Voice notes</b>
            <small>Whether speech is turned into text</small>
          </span>
          <select
            aria-label="Voice notes"
            value={j.settings.voiceChoice ?? ''}
            onChange={(e) => j.setSettings({ voiceChoice: (e.target.value || null) as never })}
          >
            <option value="">Ask me</option>
            <option value="transcribe">Transcribe</option>
            <option value="record">Record only</option>
          </select>
        </label>
        <Option title="Trash" hint="Kept for 30 days" onClick={() => ui.go({ v: 'trash' })} />
        <Option title="Export" hint="Download everything as a ZIP" onClick={() => ui.dialog(<ExportDialog />)} />
        <h2>Account</h2>
        <Option title="Lock now" hint="Clear this screen until you unlock again" onClick={ui.lock} />
        <Option
          title="Sign out"
          hint="Removes the local copy from this device"
          onClick={() =>
            ui.dialog(
              s.pending ? (
                <Dialog title="Some changes aren’t backed up yet">
                  <p>{plural(s.pending, 'change')} would be lost. Reconnect and let them sync first, or lock instead.</p>
                  <div className="acts">
                    <button className="btn pri" onClick={() => ui.dialog(null)}>
                      OK
                    </button>
                  </div>
                </Dialog>
              ) : (
                <Confirm title="Sign out?" yes="Sign out" onYes={onSignOut}>
                  Your journal stays safe in the cloud. You’ll need to sign in and unlock again.
                </Confirm>
              ),
            )
          }
        />
        <Option title="Delete account" hint="Removes everything, for good" onClick={onDelete} />
      </div>
    </>
  );
}

const NAMES = { passkey: 'Passkey', recovery: 'Recovery code', passphrase: 'Passphrase' };

/** Asks the user to unlock again, then runs one change with the raw vault key. */
function ChangeDialog(p: { title: string; data: VaultRow; onReady: (vk: Bytes) => Promise<ReactNode | void> }) {
  const { uid } = useUi();
  const [next, setNext] = useState<ReactNode>(null);
  return (
    <Dialog title={p.title}>
      {next ?? (
        <>
          <p>First, confirm it’s you.</p>
          <UnlockForm uid={uid} slots={p.data.slots} onVk={async (vk) => setNext((await p.onReady(vk)) ?? null)} />
        </>
      )}
    </Dialog>
  );
}

/** Adds or replaces the recovery code. */
export function BackupDialog({ data, reload }: { data: VaultRow; reload: () => Promise<void> }) {
  const ui = useUi();
  const old = data.slots.filter((s) => s.type === 'recovery');
  return (
    <ChangeDialog
      title={old.length ? 'New recovery code' : 'Add a backup'}
      data={data}
      onReady={async (vk) => <SaveBackup onSave={async (m) => {
        await changeSlots(ui.uid, vk, data.vault.vkVersion, [m], old);
        vk.fill(0);
        await reload();
        ui.dialog(null);
        ui.toast('Recovery code saved');
      }} />}
    />
  );
}

function SaveBackup({ onSave }: { onSave: (m: Method) => Promise<void> }) {
  const t = useTask();
  return (
    <>
      <p>Keep this code outside Haven. It opens your journal if you lose your passkey or passphrase.</p>
      <SaveCode busy={t.busy} error={t.error} onDone={(m) => void t.run(() => onSave(m))} />
    </>
  );
}

export function Security({ data, reload, onRotate }: { data: VaultRow; reload: () => Promise<void>; onRotate: () => void }) {
  const j = useJournal();
  const ui = useUi();
  const [labels, setLabels] = useState<Record<string, string | null>>({});
  const t = useTask();
  const online = j.status.online;

  useEffect(() => {
    void Promise.all(data.slots.map(async (s) => [s.id, await j.slotLabel(s)] as const)).then((x) => setLabels(Object.fromEntries(x)));
  }, [data]);

  const save = async (vk: Bytes, add: Method[], remove: Slot[], text: string) => {
    await changeSlots(ui.uid, vk, data.vault.vkVersion, add, remove);
    vk.fill(0);
    await reload();
    ui.dialog(null);
    ui.toast(text);
  };
  const change = (title: string, onReady: (vk: Bytes) => Promise<ReactNode | void>) =>
    ui.dialog(<ChangeDialog title={title} data={data} onReady={onReady} />);
  const full = data.slots.length >= MAX_SLOTS;

  return (
    <>
      <Header title="Privacy & unlock" back />
      <div className="page preferences">
        <h1>Privacy & unlock</h1>
        <p className="sub">Signing in finds the journal. Unlocking makes it readable.</p>
        <h2>Unlock methods</h2>
        {data.slots.map((s) => (
          <div className="optionRow" key={s.id}>
            <span>
              <b>{labels[s.id] || NAMES[s.type]}</b>
              <small>{s.type === 'passphrase' ? 'Weaker than a passkey. Consider removing it once a passkey works.' : NAMES[s.type]}</small>
            </span>
            {canRemove(data.slots, s) && (
              <button
                className="btn ghost danger"
                disabled={!online}
                onClick={() =>
                  ui.dialog(
                    <Confirm
                      title="Remove this unlock method?"
                      yes="Remove"
                      danger
                      onYes={() =>
                        void t.run(async () => {
                          await changeSlots(ui.uid, new Uint8Array(32), data.vault.vkVersion, [], [s]);
                          await reload();
                        })
                      }
                    >
                      If a device was stolen, use “Change the vault key” instead. That also locks out anyone who copied the old key.
                    </Confirm>,
                  )
                }
              >
                Remove
              </button>
            )}
          </div>
        ))}
        <p className="err">{t.error}</p>
        <Option
          title="Add a passkey"
          hint={full ? `Limit of ${MAX_SLOTS} reached` : 'For this device or a security key'}
          disabled={!online || full}
          onClick={() =>
            change('Add a passkey', async (vk) => (
              <AddPasskey onDone={(m) => save(vk, [m], [], 'Passkey added')} email={ui.email} />
            ))
          }
        />
        <Option
          title="Add a passphrase"
          hint="For browsers without passkey support"
          disabled={!online || full}
          onClick={() =>
            change('Add a passphrase', async (vk) => (
              <PassphraseForm onBack={() => ui.dialog(null)} onDone={(m) => void t.run(() => save(vk, [m], [], 'Passphrase added'))} />
            ))
          }
        />
        <Option
          title={data.slots.some((s) => s.type === 'recovery') ? 'New recovery code' : 'Add a backup'}
          hint={data.slots.some((s) => s.type === 'recovery') ? 'The old code stops working' : 'A recovery code, in case you lose your passkey'}
          disabled={!online}
          onClick={() => ui.dialog(<BackupDialog data={data} reload={reload} />)}
        />
        <h2>This journal</h2>
        <label className="optionRow">
          <span>
            <b>Auto-lock</b>
            <small>After leaving the app</small>
          </span>
          <select aria-label="Auto-lock interval" value={j.settings.autoLockMinutes} onChange={(e) => j.setSettings({ autoLockMinutes: Number(e.target.value) })}>
            {[1, 5, 15, 30, 60].map((n) => (
              <option key={n} value={n}>
                {n} min
              </option>
            ))}
          </select>
        </label>
        <Option
          title="Change the vault key"
          hint="Use this if a device or recovery code may be in someone else’s hands"
          disabled={!online || j.status.pending > 0 || j.status.rotating}
          value={j.status.rotating ? 'In progress' : undefined}
          onClick={() =>
            ui.dialog(
              <Confirm title="Change the vault key?" yes="Continue" onYes={onRotate}>
                <p>Your journal is locked with a new key, and every current passkey, passphrase and recovery code stops working. You’ll set up a new one now and can add the others again later.</p>
                <p>Photos and recordings keep their own keys, which move to the new lock with your entries.</p>
              </Confirm>,
            )
          }
        />
        <Option title="Lock now" hint="Clear this screen until you unlock again" onClick={ui.lock} />
      </div>
    </>
  );
}

function AddPasskey({ email, onDone }: { email: string; onDone: (m: Method) => Promise<void> }) {
  const [name, setName] = useState(deviceName);
  const t = useTask();
  return (
    <div className="col">
      <label className="lab" htmlFor="pkname">
        Name
      </label>
      <div className="field">
        <input id="pkname" type="text" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} />
      </div>
      <p className="fine">You’ll be asked twice: once to create it and once to test it.</p>
      <p className="err">{t.error}</p>
      <button className="btn pri" disabled={t.busy} onClick={() => void t.run(async () => onDone(await passkeyMethod(email, name)))}>
        Create passkey
      </button>
    </div>
  );
}
