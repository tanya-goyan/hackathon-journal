# Private multimedia journal: implementation plan

This is a plan for a web app where one person keeps a private journal of text, voice and photos. Everything is encrypted on the user's device before it reaches Firebase, so the stored data is unreadable to whoever runs the service.

The [interactive mocks](http://mocks/) use sample data. The production backend is still a proposal. The security rules here are drafts and have not been run in the emulator.

**Source marks.** Facts about platforms carry a link. `[P]` means the primary page was read while writing this plan. `[S]` means it comes from a search summary of the linked page, because that site was not reachable from the machine used. Anything unconfirmed is listed in [section 22](#22-not-verified).

**Decisions needed before work starts:** questions 1 to 3 in [section 21](#21-open-questions) (who owns the project, name, domain). The rest have defaults the plan already uses.

---

## 1. Scope

### In scope for the first release

- Google sign-in.  
- Dated entries with an editable heading, several per day. One tap creates a new entry.  
- Optional collections such as Travel or Work.  
- Typing, voice (original audio plus editable transcript), and photos with an optional caption. No AI on photos.  
- Calendar with an entry count per day. Tapping a date shows that day's entries and a new-entry button, including for past dates.  
- Search over headings, text, captions and transcripts.  
- Streaks with one automatic rest day per week, best streak kept, celebrations at 5 and 30.  
- End-to-end encryption with passkey unlock, a recovery code, and a passphrase where passkeys cannot do the job.  
- Offline writing, sync across devices, export, and account deletion.  
- Phone and laptop as equals. Light and dark themes.

### Not in scope

- Sharing, comments, or more than one person per journal.  
- Email login. It comes later ([section 9.3](#93-why-email-login-must-verify-the-address)).  
- Native apps. This is a web app that can be installed.  
- Server-side search, reminders by email or push, or any server feature that needs to read entries.  
- Transcribing a recording after it was made. The browser API is built around live audio.  
- Import, video, drawing, and rich text formatting.  
- Keeping full-resolution photo originals ([question 8](#21-open-questions)).

---

## 2. Recommended stack

| Part | Choice | Reason |
| ----- | ----- | ----- |
| Language | TypeScript, strict mode | Catches mix-ups between plaintext and ciphertext types |
| UI | React with Vite | Escapes text by default and has a small, static build output |
| Styling | CSS custom properties, no runtime CSS library | The chosen design direction becomes one token file, and CSP stays strict |
| Crypto | Browser WebCrypto: AES-256-GCM and HKDF-SHA-256 | Built in, so no crypto code of our own |
| Passphrase hashing | Argon2id through `hash-wasm`, self-hosted | WebCrypto has no Argon2id |
| Sign-in | Firebase Authentication, Google provider | Decided |
| Entries | Cloud Firestore, Standard edition | Realtime sync and per-user rules |
| Media | Cloud Storage for Firebase | Decided |
| Hosting | Firebase Hosting, static files only | Custom headers and no server rendering, so no server ever handles plaintext |
| Server code | One Cloud Function for account deletion plus a scheduled retry | Web clients should not delete whole collections themselves ([docs](https://firebase.google.com/docs/firestore/manage-data/delete-data) \[P\]) |
| Local storage | Our own IndexedDB store holding ciphertext | See [section 12](#12-offline-and-multi-device) for why we skip Firestore's offline cache |
| Tests | Vitest, Playwright, `@firebase/rules-unit-testing`, Emulator Suite | Covers logic, browser flows and rules |

**Plan requirement.** The Firebase project must be on the pay-as-you-go Blaze plan. Cloud Storage for Firebase no longer works on the free Spark plan, and calls return 402 or 403 errors ([FAQ](https://firebase.google.com/docs/storage/faqs-storage-changes-announced-sept-2024) \[P\]). Deploying Cloud Functions also needs Blaze ([docs](https://firebase.google.com/docs/functions/get-started) \[P\]). Blaze still includes free usage.

---

## 3. Architecture

```
flowchart LR
  subgraph Device["User's device"]
    SI["/signin page<br/>Google sign-in scripts allowed"]
    APP["/app page<br/>only our own scripts"]
    W["Worker<br/>encrypt, decrypt, search index"]
    IDB[("IndexedDB<br/>ciphertext, outbox, drafts")]
    PK["Passkey provider<br/>WebAuthn PRF"]
    SR["Browser speech recognition"]
  end
  subgraph FB["Firebase project"]
    H["Hosting"]
    A["Authentication"]
    F[("Firestore<br/>ciphertext documents")]
    S[("Cloud Storage<br/>ciphertext media")]
    FN["Function: deleteAccount"]
  end
  V["Browser vendor speech service"]
  HF["helper origin<br/>App Check token frame"]

  H -->|"static files"| SI
  H -->|"static files"| APP
  SI --> A
  PK -->|"PRF secret, stays on device"| APP
  APP <--> W
  W <--> IDB
  APP <-->|"ciphertext"| F
  APP <-->|"ciphertext"| S
  APP --> FN
  FN --> F
  FN --> S
  FN --> A
  HF -->|"App Check token only"| APP
  APP -.->|"live audio, only if user chooses"| SR
  SR -.->|"some browsers"| V
```

Three points worth knowing:

1. **Signing in and unlocking are separate.** Google sign-in decides which ciphertext you may fetch. The passkey decides whether you can read it. Someone who gets into the Google account can fetch, damage or delete data but cannot read it.  
2. **Google's scripts stay out of the page that holds decrypted entries.** `/signin` and `/app` are separate documents with different security headers.  
3. **No server code ever receives plaintext or keys.**

---

## 4. Keys and unlocking

### 4.1 Key hierarchy

```
flowchart TD
  P["Passkey PRF output"] -->|HKDF| K1["Slot key"]
  R["Recovery code, 128 random bits"] -->|HKDF| K2["Slot key"]
  PP["Passphrase"] -->|Argon2id, HKDF| K3["Slot key"]
  K1 --> VK["Vault key (VK)<br/>256 random bits, made on device"]
  K2 --> VK
  K3 --> VK
  VK -->|"HKDF 'doc'"| KD["Document key<br/>entries, collections, settings, labels"]
  VK -->|"HKDF 'local'"| KL["Local key<br/>drafts, recording slices"]
  VK -->|"HKDF 'rotate'"| KR["Rotation key<br/>wraps older vault keys"]
  KD --> E["Entry payload"]
  E -->|"contains"| MK["Random key per photo or recording"]
  MK --> M["Media parts in Cloud Storage"]
```

- The vault key is random. No passkey, code or passphrase encrypts entries directly. Each one only wraps the vault key in a "key slot", so adding or removing an unlock method does not touch the entries.  
- Every stored ciphertext is `12-byte random IV + AES-GCM ciphertext + 16-byte tag`. Media parts are the exception and use a fixed nonce ([section 10.2](#102-encryption-format)).  
- Associated data ties each ciphertext to its place. A slot uses `journal/v1/slot|uid|slotId|type|kv`. A document uses `journal/v1/doc|uid|path|rev|kv`. This stops a server from swapping one entry's ciphertext into another.  
- Derived keys are non-extractable WebCrypto keys and live in memory only. The raw 32-byte vault key exists briefly in JavaScript memory during setup, unlock, rotation and when adding an unlock method, and the buffer is overwritten after use. JavaScript cannot promise that no copy remains.

### 4.2 Passkey PRF support

The WebAuthn PRF extension lets a site ask a passkey for a secret that is stable for a given input. Support depends on three things together: the browser, the operating system, and where the passkey is stored.

| Platform | Expected result | Source |
| ----- | ----- | ----- |
| Safari 18+ with iCloud Keychain | Works | [Safari 18 release notes](https://developer.apple.com/documentation/safari-release-notes/safari-18-release-notes) \[S\] |
| Chrome on Android with Google Password Manager | Works | [Corbado survey](https://www.corbado.com/blog/passkeys-prf-webauthn) \[S\], third party |
| Chrome on macOS | Works, with passkey store differences | [Yubico guide](https://developers.yubico.com/WebAuthn/Concepts/PRF_Extension/Developers_Guide_to_PRF.html) \[S\] |
| Windows 11 with Windows Hello | Recent versions only. Sources disagree on which updates and browsers | [Corbado](https://www.corbado.com/blog/passkeys-prf-webauthn) says yes on updated 24H2/25H2; [Yubico](https://developers.yubico.com/WebAuthn/Concepts/PRF_Extension/Developers_Guide_to_PRF.html) says no \[S\] |
| Firefox desktop | macOS and hardware keys work. Windows Hello is unclear | [MDN](https://developer.mozilla.org/en-US/docs/Web/API/Web_Authentication_API/WebAuthn_extensions) \[S\] |
| Firefox on Android or Linux | Treat as unsupported | Forum reports only |

Because of this, the app never decides by browser name. It creates the passkey, then does a real unlock with it, and only then saves the slot. If that test fails, the app offers the passphrase. Milestone 0 tests real devices.

Rules for every passkey call:

- `userVerification: "required"`. Authenticators hold different secrets for verified and unverified use, so a mixed setting could produce different keys ([CTAP 2.1 draft](https://fidoalliance.org/specs/fido-v2.1-rd-20191217/fido-client-to-authenticator-protocol-v2.1-rd-20191217.html) \[S\]).  
- Do not expect a PRF result at creation. `create()` may only report `enabled`, so follow with `get()` ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/Web_Authentication_API/WebAuthn_extensions) \[S\]).  
- Send one random 32-byte PRF input per slot through `evalByCredential`.  
- The PRF output is never sent, stored or logged.

### 4.3 Flows

**First-time setup**

1. User signs in with Google. The app finds no vault document.  
2. The device makes the vault key.  
3. The user creates a passkey. The app runs the real unlock test. If it fails, the user sets a passphrase instead.  
4. The app shows a recovery code: 128 random bits plus a checksum, in groups of 4 characters. The user copies, prints or downloads it, then types two groups back to confirm.  
5. One batched write creates the vault document, the slots and the settings document. If another device finished setup first, the write fails and the app goes to unlock instead.

The setup screen says plainly: "If you lose your passkey, passphrase and recovery code, nobody can open your journal, including us."

**Everyday unlock**

1. The app reads the slots, from the local copy when offline.  
2. The passkey prompt returns the PRF secret. The app derives the slot key and unwraps the vault key.  
3. The app locks after 15 minutes hidden (adjustable), on "Lock now", and when the page is closed or reloaded. Locking first saves the draft encrypted, then clears keys, decrypted text and the search index.

The vault key is not kept on the device between sessions. That means one fingerprint or face check after a reload.

**New device**

1. Sign in with Google.  
2. If the passkey has synced through the same Apple or Google account, unlock as usual.  
3. If not, use the recovery code or passphrase, then add a passkey for this device.  
4. Unlocking a laptop by scanning a QR code with a phone may return a different PRF secret than on the phone itself ([developer report](https://stackoverflow.com/questions/79026100/different-prf-output-when-using-platform-or-cross-platform-authentication-attach) \[S\], not confirmed). If unwrap fails, the app says "This passkey can't unlock from here" and offers the other methods. It never reports damaged data.

**Recovery code**

1. The user enters the code. A checksum catches typing errors before any attempt.  
2. The app unlocks, then immediately requires a new passkey or passphrase and issues a new recovery code.  
3. The old recovery slot is deleted in the same batch, so the code works once.

Limit: someone who has the old code and an old copy of the slot (for example from a backup) could still unwrap that vault key. If the code may have been seen by someone, the app recommends rotation, not just a new code.

**Passphrase fallback**

- Offered when the PRF test fails. The app suggests a generated six-word passphrase and enforces a minimum strength on custom ones.  
- Argon2id starts at 64 MiB, 3 passes, parallelism 1, tuned on real phones in milestone 0. It never goes below the OWASP minimum of 19 MiB and 2 passes ([OWASP](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html) \[S\]).  
- This is the weakest slot, because someone with the stored data can guess offline. The UI says so and suggests removing it once a passkey works.

**Adding a second passkey**

1. The user unlocks again with an existing method. This is needed because the working keys cannot be exported.  
2. Create the passkey, run the unlock test, wrap the vault key, save the new slot.  
3. Existing slots stay. The limit is 10 slots, enforced in the client only.

**Removing an unlock method.** The app refuses to remove the last slot that is not the recovery code. Removing a slot does not change the vault key. If a device was stolen, the app points to rotation.

**Key rotation**, used when a device or code may be compromised:

1. The user unlocks and confirms.  
2. The device makes a new vault key, a new recovery code, and a new slot for the unlock method in use.  
3. One batch deletes all old slots, writes the new ones, raises `vkVersion`, adds the old vault key to `oldVks` (a list of earlier vault keys, encrypted under the new one), and sets `rotating: true`.  
4. The device re-encrypts entries, collections and settings in batches of up to 10. It can stop and resume on any unlocked device.  
5. When no live document has the old version, it sets `rotating: false`. `oldVks` stays, so a device that was offline during rotation can still read its unsent drafts and recordings once it is unlocked with a current method. It re-encrypts them with the new key before upload.

Consequences to show the user: other passkeys and the passphrase must be added again, because each needs its owner present to wrap the new key. Photos and recordings are not re-encrypted. Their keys sit inside entries that are. Someone who already had the old vault key may know those media keys, but would still need access to the files.

### 4.4 Passkeys are tied to the domain

A passkey belongs to one RP ID, which is a host name, and works only there ([WebAuthn](https://www.w3.org/TR/webauthn-3/) \[S\]). So the production domain must be final **before the first real user sets up a vault**.

- Use the full app host as the RP ID, for example `app.example.com`, not `example.com`. Then no other subdomain, including the helper origin, can ask for these passkeys.  
- Refuse vault setup on any other host. This covers the default Firebase Hosting addresses and preview links.  
- Staging has its own host, passkeys and data.  
- If the domain must change later, a browser feature called Related Origin Requests lets a new domain use old passkeys while the old domain keeps serving a small file. It is reported in Chrome 128, Safari 18 and Firefox 152 ([Corbado](https://www.corbado.com/blog/webauthn-related-origins-cross-domain-passkeys) \[S\]). Treat it as an emergency path. The recovery code is not tied to a domain and is the dependable way across.

---

## 5. What the server can still see

End-to-end encryption hides content. It does not hide everything.

| The server can see | Why |
| ----- | ----- |
| Account email, display name, profile photo link, sign-in times | Firebase Authentication stores them |
| IP address and browser details | Any web service receives these |
| When each document and file is written | Firestore and Storage record it |
| Number of entries, collections, slots, photos or recordings, and how often each is edited | Each is a separate document or group of files |
| Rough sizes | Text is padded to 1, 2, 4 ... 512 KiB. Media is padded to a multiple of 64 KiB |
| Unlock method types, passkey IDs, Argon2 settings | Needed before unlock |
| Which entries were deleted | Deleted entries leave an empty marker |
| Likely link between an entry and its media | They are written close together |

| The server cannot see |
| ----- |
| Heading, text, caption, transcript |
| The date the user gave the entry, its time zone, or whether it is backdated |
| Collection names and which entries belong to them |
| Photos, audio, their type, dimensions, or duration |
| Streak, best streak, search terms |

**Honest note on dates.** An entry written today for today is saved today, so the write time usually gives away the entry date. The plan hides the date the user *chose*, not the moment of writing. Hiding writing times would need delayed or fake writes, which is out of scope.

**How features work without leaking more**

- **Calendar:** after unlock, the device decrypts its local copies and builds a map of date to count in memory.  
- **Search:** the device scans decrypted text in memory. Nothing is sent. Start with a simple scan and add an index only if the milestone 4 speed check fails.  
- **Streaks:** worked out on the device from entry dates. Only the best streak is stored, inside the encrypted settings.

The cost is a first full download on each new device. Text documents are small, and the calendar fills in while it runs.

---

## 6. Limits of encryption in a web app

"The operator cannot read entries" is true of stored data. It is **not** fully true of an operator who chooses to attack. The operator serves the JavaScript, so a changed version could copy text after unlock. Someone who takes over the hosting account could do the same, as could a harmful dependency or a cross-site scripting (XSS) bug. Every web app with end-to-end encryption has this limit.

The app should describe this in its privacy page: "Your journal is stored so that we can't read it. You are still trusting the app code we send you."

| Risk | Mitigation | What remains |
| ----- | ----- | ----- |
| XSS | Strict CSP, Trusted Types, text rendered as text only, lint rule against raw HTML | A missed bug exposes the open session |
| Bad dependency | Few dependencies, lockfile, review of updates, no scripts from other hosts in `/app` | A compromised build tool |
| Changed code on the server | Public build hash per release, reproducible build, protected deploys with a second approval where possible | Users cannot easily check on their own |
| Google scripts for sign-in and App Check | Kept out of `/app` | Same-origin `/signin` still runs them. Google also hosts the site, so this adds code but not a new party |
| Stolen unlocked device | Auto-lock, "Lock now" | Whatever is on screen |
| Browser extensions | None possible | Extensions with page access can read entries. Say so in help |
| Server returns old or missing data | Associated data plus the highest `rev` each device has seen | A new device cannot detect it |

---

## 7. Firestore data model

All paths sit under one user. `ct` always means `IV + ciphertext + tag`.

```
users/{uid}                              vault document
users/{uid}/keySlots/{slotId}            one per unlock method
users/{uid}/entries/{entryId}
users/{uid}/journalCollections/{id}
users/{uid}/state/settings
allowedUsers/{uid}                       written by the owner, private release only
deletions/{uid}                          written by the deletion function only
```

**`users/{uid}`**

| Field | Type | Readable by server | Meaning |
| ----- | ----- | ----- | ----- |
| `v` | int | Yes | Schema version, 1 |
| `vkVersion` | int | Yes | Current vault key version |
| `rotating` | bool | Yes | Re-encryption in progress |
| `oldVks` | bytes or null | No | Earlier vault keys, encrypted under the current one. 60 bytes after the first rotation, 32 more after each later one |
| `createdAt`, `updatedAt` | timestamp | Yes | Server time |

**`keySlots/{slotId}`**, never edited, only created and deleted

| Field | Type | Readable by server | Meaning |
| ----- | ----- | ----- | ----- |
| `v`, `kv` | int | Yes | Schema and vault key version |
| `type` | string | Yes | `passkey`, `recovery` or `passphrase` |
| `salt` | bytes(32) | Yes | PRF input for a passkey, otherwise the KDF salt. Safe to expose |
| `credentialId` | bytes or null | Yes | Passkey ID |
| `kdf` | map or null | Yes | Argon2id settings for a passphrase |
| `ct` | bytes(60) | No | Wrapped vault key |
| `label` | bytes(92) or null | No | Name such as "Work laptop", padded to 64 bytes |
| `createdAt` | timestamp | Yes | Server time |

**`entries`, `journalCollections`, `state/settings`** share one shape

| Field | Type | Readable by server | Meaning |
| ----- | ----- | ----- | ----- |
| `v`, `kv` | int | Yes | Schema and vault key version |
| `rev` | int | Yes | Goes up by 1 per save. Used to detect conflicts |
| `deleted` | bool | Yes | Marker so other devices learn of a deletion |
| `ct` | bytes | No | Encrypted payload, or empty when deleted |
| `updatedAt` | timestamp | Yes | Server time, used for sync |

**Encrypted entry payload**

| Field | Meaning |
| ----- | ----- |
| `heading`, `body` | Plain text |
| `entryDate` | `YYYY-MM-DD`, chosen by the user |
| `entryTime`, `timeZone` | Local time and zone name at creation |
| `createdAt`, `modifiedAt` | Device clock |
| `collectionIds` | List, may be empty |
| `media[]` | `mediaId`, `kind`, `key`, `mime`, `parts`, `byteLength`, `caption`, size or duration, thumbnail details, and for audio `transcript { text, lang, source, edited }` |
| `trashedAt` | Set while in Trash |
| `conflictOf` | Set on an unresolved conflict copy |

Collection payload: `name`, `color`, `order`. Settings payload: `bestStreak`, `autoLockMinutes`, `voiceChoice`. The theme is kept in plain local storage, because it is needed before unlock.

**Limits**

- A Firestore document can be at most 1 MiB ([limits](https://firebase.google.com/docs/firestore/quotas) \[P\]). We cap the padded payload at 512 KiB, so `ct` is at most 524,316 bytes. The editor warns well before that.  
- Turn off indexing for `ct`, `oldVks`, `salt`, `label` and `credentialId`. Only `updatedAt`, `kv` and `deleted` need indexes.  
- The database location cannot be changed later ([locations](https://firebase.google.com/docs/firestore/locations) \[P\]).

---

## 8. Storage layout

```
users/{uid}/media/{mediaId}/full-0
users/{uid}/media/{mediaId}/full-1
users/{uid}/media/{mediaId}/thumb-0
```

- `mediaId` is random. File names show only full or thumbnail and the part number.  
- Every object has type `application/octet-stream` and no custom metadata.  
- Objects are never replaced. Changing a photo makes a new `mediaId`.  
- Use `getBytes` or `getBlob`, never `getDownloadURL`. The first two respect security rules, while URLs are links that can be passed around. The bucket needs a CORS setting for direct browser downloads ([docs](https://firebase.google.com/docs/storage/web/download-files) \[P\]). Limit it to the app's own origins.  
- Cloud Storage keeps deleted objects for 7 days by default ([soft delete](https://docs.cloud.google.com/storage/docs/soft-delete) \[P\]). Keep that as protection against accidents, and say so in the deletion text.

---

## 9. Security rules (drafts)

### 9.1 Firestore

```
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {

    function verified() {
      return request.auth.token.firebase.sign_in_provider == 'google.com'
          || request.auth.token.email_verified == true;
    }
    function owns(uid) {
      return request.auth != null && request.auth.uid == uid && verified();
    }
    function vaultAfter(uid) {
      return getAfter(/databases/$(database)/documents/users/$(uid)).data;
    }

    // Shared shape for entries, journalCollections and settings.
    function envelope(uid, maxCt) {
      let d = request.resource.data;
      let f = ['v', 'kv', 'rev', 'deleted', 'ct', 'updatedAt'];
      return d.keys().hasOnly(f) && d.keys().hasAll(f)
        && d.v == 1
        && d.kv == vaultAfter(uid).vkVersion
        && d.rev is int
        && d.deleted is bool
        && d.ct is bytes
        && d.updatedAt == request.time
        && (d.deleted ? d.ct.size() == 0
                      : d.ct.size() >= 1052 && d.ct.size() <= maxCt);
    }
    function firstRev() {
      return request.resource.data.rev == 1
          && request.resource.data.deleted == false;
    }
    function nextRev() {
      return resource.data.deleted == false
          && request.resource.data.rev == resource.data.rev + 1;
    }

    match /users/{uid} {
      function vaultShape() {
        let d = request.resource.data;
        let f = ['v', 'vkVersion', 'rotating', 'oldVks', 'createdAt', 'updatedAt'];
        return d.keys().hasOnly(f) && d.keys().hasAll(f)
          && d.v == 1 && d.vkVersion is int && d.rotating is bool
          && d.updatedAt == request.time;
      }
      function startsRotation() {
        return resource.data.rotating == false
          && request.resource.data.rotating == true
          && request.resource.data.vkVersion == resource.data.vkVersion + 1
          && request.resource.data.oldVks is bytes
          && request.resource.data.oldVks.size() <= 1052
          && request.resource.data.oldVks.size() ==
             (resource.data.oldVks == null ? 60 : resource.data.oldVks.size() + 32);
      }
      function endsRotation() {
        return resource.data.rotating == true
          && request.resource.data.rotating == false
          && request.resource.data.vkVersion == resource.data.vkVersion
          && request.resource.data.oldVks == resource.data.oldVks;
      }

      allow get: if owns(uid);
      allow create: if owns(uid) && vaultShape()
        && request.resource.data.vkVersion == 1
        && request.resource.data.rotating == false
        && request.resource.data.oldVks == null
        && request.resource.data.createdAt == request.time
        // Private release gate. Remove this line to open sign-up.
        && exists(/databases/$(database)/documents/allowedUsers/$(uid))
        && !exists(/databases/$(database)/documents/deletions/$(uid));
      allow update: if owns(uid) && vaultShape()
        && request.resource.data.createdAt == resource.data.createdAt
        && (startsRotation() || endsRotation());
      // No list and no delete. The deletion function removes this document.

      match /keySlots/{slotId} {
        function slotShape() {
          let d = request.resource.data;
          let f = ['v', 'kv', 'type', 'salt', 'credentialId', 'kdf',
                   'ct', 'label', 'createdAt'];
          return d.keys().hasOnly(f) && d.keys().hasAll(f)
            && d.v == 1
            && d.kv == vaultAfter(uid).vkVersion
            && d.salt is bytes && d.salt.size() == 32
            && d.ct is bytes && d.ct.size() == 60
            && (d.label == null || (d.label is bytes && d.label.size() == 92))
            && d.createdAt == request.time
            && slotTypeOk(d);
        }
        function slotTypeOk(d) {
          return (d.type == 'passkey' && d.kdf == null
                  && d.credentialId is bytes && d.credentialId.size() <= 1023)
              || (d.type == 'recovery' && d.kdf == null && d.credentialId == null)
              || (d.type == 'passphrase' && d.credentialId == null
                  && d.kdf.keys().hasOnly(['alg', 'mKiB', 't', 'p'])
                  && d.kdf.alg == 'argon2id'
                  && d.kdf.mKiB >= 19456 && d.kdf.t >= 2 && d.kdf.p >= 1);
        }
        allow read, delete: if owns(uid);
        allow create: if owns(uid) && slotShape();
      }

      match /entries/{entryId} {
        allow read: if owns(uid);
        allow create: if owns(uid) && envelope(uid, 524316) && firstRev();
        allow update: if owns(uid) && envelope(uid, 524316) && nextRev();
      }
      match /journalCollections/{id} {
        allow read: if owns(uid);
        allow create: if owns(uid) && envelope(uid, 4124) && firstRev();
        allow update: if owns(uid) && envelope(uid, 4124) && nextRev();
      }
      match /state/settings {
        allow read: if owns(uid);
        allow create: if owns(uid) && envelope(uid, 4124) && firstRev();
        allow update: if owns(uid) && envelope(uid, 4124) && nextRev()
          && request.resource.data.deleted == false;
      }
    }
    // allowedUsers, deletions and everything else: no rule, so no access.
  }
}
```

What these rules do beyond checking the owner:

- **Conflicts:** a save must raise `rev` by exactly 1, so a stale device cannot overwrite newer text.  
- **Rotation:** new writes must use the current key version. `getAfter` sees the state after the whole batch, so setup and rotation can create the vault and slots together.  
- **Deletion:** once the vault document is gone, `vaultAfter` fails and every write is refused. A device that was offline cannot bring back a deleted account.  
- **Limits:** rules allow 10 document lookups for a single request and 20 for a batch ([limits](https://firebase.google.com/docs/firestore/quotas) \[P\]). Creating a vault needs 2, and every other create or update needs at most 1. Slot deletions need none. The app puts at most 10 creates or updates in a batch, which stays inside both limits.

### 9.2 Cloud Storage

```
rules_version = '2';
service firebase.storage {
  match /b/{bucket}/o {
    function owns(uid) {
      return request.auth != null && request.auth.uid == uid
        && (request.auth.token.firebase.sign_in_provider == 'google.com'
            || request.auth.token.email_verified == true);
    }
    match /users/{uid}/media/{mediaId}/{part} {
      allow get, delete: if owns(uid);
      allow create: if owns(uid)
        && resource == null
        && firestore.exists(/databases/(default)/documents/users/$(uid))
        && mediaId.matches('^[A-Za-z0-9_-]{20,32}$')
        && part.matches('^(full|thumb)-[0-9]{1,3}$')
        && request.resource.contentType == 'application/octet-stream'
        && request.resource.size >= 65552
        && request.resource.size <= 4194320;
    }
    match /users/{uid}/media/{allPaths=**} {
      allow list: if owns(uid);
    }
  }
}
```

- `resource == null` matters. In Storage rules, `create` covers any write of file contents and `update` covers only metadata ([syntax](https://firebase.google.com/docs/storage/security/core-syntax) \[P\]). Without the check, an upload could replace an existing file. An emulator test must prove this.  
- The `firestore.exists` check stops people without a vault from using the bucket. It works only with the default Firestore database, counts as a billed read, and rules allow two such lookups ([docs](https://firebase.google.com/docs/storage/security/rules-conditions) \[P\]).  
- Rules cannot limit a user's total storage. The private allowlist and budget alerts cover that for now. A quota is needed before open sign-up.

### 9.3 Why email login must verify the address

Ownership is always by `uid`, never by email. Even so, anyone can create a password account with someone else's address. Firebase treats Google as trusted for `@gmail.com`, and treats unverified email and password as untrusted. If an untrusted account exists and the real owner then signs in with Google, the trusted provider replaces the untrusted one ([docs](https://firebase.google.com/docs/auth/users) \[P\]).

Without a check, a stranger could sign up first with the victim's address and set up a vault whose key the stranger knows. The victim might later land in that account. The `verified()` rule prevents this, because an unverified account can neither create a vault nor upload.

Before email login ships:

- Keep one account per email address.  
- Require the verification link before vault setup, and refresh the ID token after it is clicked.  
- When someone signed in with Google wants a password too, link it from inside the signed-in session. Never merge by matching email.  
- Make it clear that resetting the account password does not unlock the journal.

The rule accepts any Google sign-in, because Firebase's list marks Google as trusted only for `@gmail.com`. A Google account with another domain should not be locked out by that detail.

---

## 10. Photos and audio

### 10.1 Photos

1. The picker accepts JPEG, PNG and WebP. iPhones usually convert HEIC to JPEG for such pickers. Safari can read HEIC, while Chrome and Firefox cannot ([report](https://stackoverflow.com/questions/64093027/is-it-possible-to-make-ios-safari-upload-original-heic-photos-without-jpeg-conve) \[S\]). If a file cannot be read, show a clear message and keep the entry.  
2. Resize to 2560 px on the long edge at JPEG quality 0.85, plus a 480 px thumbnail. This also stays well below the canvas limit reported for iPhones, about 16.7 million pixels ([PQINA](https://pqina.nl/blog/canvas-area-exceeds-the-maximum-limit/) \[S\]).  
3. Redrawing on a canvas drops EXIF data such as location ([MDN toBlob](https://developer.mozilla.org/en-US/docs/Web/API/HTMLCanvasElement/toBlob) \[S\]). The app then scans the output and refuses to continue if any EXIF or XMP block remains.  
4. Encrypt, store the ciphertext locally, upload.

### 10.2 Encryption format

- Each photo or recording gets its own random 256-bit key, stored only inside the entry payload.  
- The file is split into parts of 4 MiB. The last part is padded to a multiple of 64 KiB, and the real length is in the payload.  
- Each part is one AES-GCM message. The nonce is `variant byte + seven zero bytes + part number`. This is safe because each key encrypts each part exactly once. A retry sends the stored ciphertext and never encrypts again.  
- Associated data is `journal/v1/media|uid|mediaId|variant|part|partCount`, so parts cannot be reordered, dropped or swapped unnoticed.

### 10.3 Voice

**Recording.** `MediaRecorder` captures audio and hands over a slice every few seconds. Each slice is encrypted with the local key and saved in IndexedDB at once, so a crash loses only the last few seconds. The app picks the first supported format from `audio/mp4`, then `audio/webm;codecs=opus`. MP4 comes first because Safari could not record WebM before 18.4 ([WebKit](https://webkit.org/blog/16574/webkit-features-in-safari-18-4/) \[S\]). Playback of every format in every supported browser is checked in milestone 0. The limit is 60 minutes per recording.

**Transcription.** Browser speech recognition runs during the recording, if the user chose it.

| Browser | Where audio goes | Source |
| ----- | ----- | ----- |
| Chrome, default mode | Google's servers | [MDN](https://developer.mozilla.org/en-US/docs/Web/API/Web_Speech_API/Using_the_Web_Speech_API) \[S\] |
| Chrome 139+, on-device mode, supported languages | Stays on the device | [Chrome 139 notes](https://developer.chrome.com/release-notes/139) \[P\] |
| Safari | May go to Apple | Third-party reports only \[S\] |
| Firefox 160+ desktop | Stays on the device | [Mozilla support](https://support.mozilla.org/en-US/kb/speech-recognition-firefox) \[S\] |
| Firefox on Android | Not available | [Firefox 160 notes](https://developer.mozilla.org/en-US/docs/Mozilla/Firefox/Releases/160) \[S\] |

So on-device mode is used wherever the browser confirms it is available. That improves on the trade-off the user already accepted. The first time on each device, the app asks:

> **How should voice notes work here?** **Record and transcribe.** Your browser turns speech into text. In this browser, live audio may be sent to its maker. **Record only.** Audio stays encrypted. You can type a transcript later.

When on-device mode is confirmed, the first option says "Audio stays on this device." The recording screen always shows the current mode and lets the user change it.

**Main risk.** Reports say recording and recognition compete for the microphone on iPhones ([third-party report](https://www.technetexperts.com/ios-safari-web-speech-api-bug-fix/) \[S\], not confirmed). Milestone 0 tests this on real phones. **The audio always wins.** If recognition fails or stops, recording continues and the transcript stays editable. On devices where both cannot run, only "Record only" is offered.

### 10.4 Upload and recovery

1. Save the entry locally first. The user can keep writing.  
2. Upload each part with `uploadBytesResumable`, which can continue after a network drop while the page is open.  
3. After a reload, the app checks which parts exist and sends only the missing ones. Splitting files into parts provides this without storing upload session links.  
4. Write the entry to Firestore only after every part exists. Other devices therefore never see an entry pointing to a missing file.  
5. Delete the local ciphertext copy only after the entry write is confirmed.

| Failure | Result |
| ----- | ----- |
| Network drops | Upload pauses, then retries with growing delays |
| App closed mid-upload | Finished parts stay, the rest resume next time |
| Local storage is full | Warn before recording. Never discard unsaved audio silently |
| Upload refused by rules | Stop retrying, keep the local copy, show an error with a code |
| Part missing or damaged on download | Show a placeholder for that item. The rest of the entry works |

### 10.5 Orphan cleanup

The server cannot tell which files are in use, because references are encrypted. So a client does the cleanup. After a complete sync, it lists the user's media, compares it with every readable entry including Trash and conflict copies, and deletes unreferenced files older than 30 days. It does nothing if any entry failed to decrypt or if a rotation is running.

If a device was offline for over 30 days with a half-finished upload, its parts may have been cleaned up. It still has the local copy, so step 3 uploads them again.

---

## 11. App screens and design tokens

The [design guide](http://mocks/design-languages.md) covers five directions: Garden, Field Recorder, Print Shop, Horizon and Darkroom. The user picks one, and its guide becomes `tokens.css`.

- Components use only meaning-based names such as `--surface`, `--text`, `--accent`, `--rest-day`, `--recording`, `--focus-ring`, `--radius`, `--space-*`, `--font-heading` and `--motion-*`.  
- Light and dark are two value sets for the same names. The default follows the system, with a manual switch.  
- Fonts are self-hosted, so no outside request reveals usage.  
- The guide must supply both themes, contrast values, and the empty, error, locked, offline and recording states.

Screens: sign in, vault setup, unlock, today, entry editor, calendar and day view, search, collections, recorder, settings and security, export, delete account.

Creating an entry is one tap. It opens an editor with today's date (or the chosen calendar date) and the cursor in the body. Nothing is saved until there is content, so an accidental tap does not count.

---

## 12. Offline and multi-device

**Why not Firestore's own offline cache.** Its queued writes use "last write wins" ([docs](https://firebase.google.com/docs/firestore/manage-data/enable-offline) \[P\]). For a journal, that could silently erase text written on another device. With our `rev` rule the stale write would be rejected instead, and we would still need our own copy to avoid losing it. So Firestore runs with its default in-memory cache, and the app keeps its own encrypted local store and outbox.

**Saving**

1. Encrypt the draft to IndexedDB about one second after typing stops, and whenever the page is hidden.  
2. Send to Firestore after a longer pause or when leaving the entry. This limits writes and edit-timing data.  
3. One tab at a time runs the outbox, using a Web Lock.

**Receiving.** Listen for documents with `updatedAt` after the last seen time, with a 10-minute overlap. Ignore anything whose `rev` is already known. Listeners stop while the app is locked.

**Conflicts.** Each save is a transaction that checks `rev`. If the server is ahead:

| Situation | Result |
| ----- | ----- |
| Different fields changed | Merge them |
| Media or collections changed on both | Combine additions, honour removals |
| Heading or date changed on both | Keep the later edit by device clock |
| Body changed on both | Keep the server version, save ours as a new entry with `conflictOf`, and show "Two versions" with keep one, keep both, or merge by hand |
| Deleted there, edited here | Save the edited version as a new entry. Text beats deletion |
| Settings | Keep the higher `bestStreak`. Latest edit wins for the rest |

Unresolved conflict copies do not count in the calendar or streaks. Choosing "keep both" clears `conflictOf`, and then it counts.

**Trash.** Deleting moves an entry to Trash for 30 days by setting `trashedAt`. After that, or on "Delete now", the app writes the empty marker and removes the media. If no device opens the app, removal waits until one does.

**Storage loss on iPhones.** Safari can clear a site's local storage after 7 days of browser use without a visit. Apps added to the home screen are exempt ([WebKit](https://webkit.org/tracking-prevention/) \[S\]). The app requests persistent storage, suggests installing, and always shows how many items are not yet backed up. A home-screen app has separate storage from Safari, so the user signs in again there.

---

## 13. Streaks

### 13.1 Rules

- A day counts if at least one entry has that `entryDate`. Entries in Trash and unresolved conflict copies do not count.  
- The number shown is days written. A rest day protects the streak but does not add to it.  
- Each calendar week, Monday to Sunday, has one rest day. It is used automatically by the first missed day while a streak is running. A second missed day in the same week ends the streak.  
- Today is never a missed day until it is over.  
- Backdated entries count for their own date, so filling a gap can repair a streak.  
- Best streak never goes down, even if entries are deleted.

**Time zones.** `entryDate` is the calendar date on the device when the entry was made, unless the user changed it. It never changes when the user travels. "Today" is the device's current local date. All date arithmetic uses calendar dates, not milliseconds, so clock changes cannot shift a day. Flying across the date line can skip a date, which counts as a missed day and is normally covered by the rest day.

### 13.2 Algorithm

```
streak(days, today):
  days = dates in days that are not after today
  run = 0; best = 0; restUsedInWeek = none
  for d from first(days) to today, one day at a time:
    if d in days:
      run = run + 1; best = max(best, run)
    else if d == today:
      nothing                         # today is still open
    else if run > 0:
      if restUsedInWeek != mondayOf(d):
        restUsedInWeek = mondayOf(d)  # rest day
      else:
        run = 0                       # streak ends
  return run, best
```

With no dates, both results are 0. Shown best is `max(best, settings.bestStreak)`. The function depends only on the set of dates and today, so edits, deletions, backdating and sync all simply run it again.

**Celebrations.** When the user saves an entry, compare the run before and after. If it crosses 5 or 30, celebrate. Entries that arrive by sync do not trigger it.

**Restart.** When a run ends, show "Fresh start. Your best is 12 days." No red, no broken-chain image, no guilt.

### 13.3 Test cases

These were run against a small prototype of the algorithm above. 4 January 2027 is a Monday. Numbers are days in January 2027.

| # | Case | Days written | Today | Current | Best |
| ----- | ----- | ----- | ----- | ----- | ----- |
| 1 | No entries | none | 6 | 0 | 0 |
| 2 | First entry | 6 | 6 | 1 | 1 |
| 3 | Three in a row | 4, 5, 6 | 6 | 3 | 3 |
| 4 | Today not written yet | 4, 5 | 6 | 2 | 2 |
| 5 | One rest day | 4, 5, 7 | 7 | 3 | 3 |
| 6 | Yesterday missed, today open | 4, 5 | 7 | 2 | 2 |
| 7 | Second miss in a week, today open | 4, 6 | 8 | 0 | 2 |
| 8 | Same, after writing today | 4, 6, 8 | 8 | 1 | 2 |
| 9 | Sunday and Monday missed, different weeks | 8, 9, 12 | 12 | 3 | 3 |
| 10 | Sunday, Monday and Tuesday missed | 8, 9, 13 | 13 | 1 | 2 |
| 11 | Reaches 5 with a rest day, celebrate | 4, 5, 7, 8, 9 | 9 | 5 | 5 |
| 12 | Gap before backdating | 4, 5, 8, 9 | 9 | 2 | 2 |
| 13 | Same, after backdating the 7th, celebrate | 4, 5, 7, 8, 9 | 9 | 5 | 5 |
| 14 | Future date is ignored | 5, 6, 8 | 6 | 2 | 2 |
| 15 | Restart does not earn a second rest day that week | 4, 6, 8, 10 | 10 | 1 | 2 |
| 16 | Misses before the streak began use no rest day | 6, 8 | 8 | 2 | 2 |
| 17 | Best kept after a break | 4, 5, 6, 7, 8, 14 | 14 | 1 | 5 |

Also test: two entries on one day count once; a deleted only-entry of the day; moving an entry to another date; stored best higher than calculated best; daylight saving changes; year end; date line in both directions; two devices saving on the same day.

---

## 14. Export and account deletion

**Export** runs on the device after unlock. It builds a ZIP with `entries.json` (documented, versioned), one Markdown file per entry, and media in normal formats. The app warns that the ZIP is not encrypted. Large journals are split by year to limit memory use. Items that cannot be decrypted are listed in the export, not skipped silently.

**Delete account** does not need an unlock, because someone who has lost their keys must still be able to delete.

1. The user confirms and signs in again. Firebase also requires a recent sign-in for deletion ([docs](https://firebase.google.com/docs/auth/web/manage-users) \[P\]).  
2. The app calls `deleteAccount`. The function checks that the sign-in is recent and uses only the caller's own `uid`.  
3. The function writes `deletions/{uid}`, deletes the vault document (which blocks all writes), then all subcollections, media, the allowlist entry, and the Authentication user.  
4. Every step can be repeated safely. A scheduled run retries unfinished deletions. It removes the marker a day after everything is gone, so a leftover session cannot create a new vault in between.  
5. The device clears its local data. Other devices clear theirs when their session fails.

Tell the user that passkeys must be removed from their own password manager, and that hidden copies expire later: Storage soft delete after 7 days, Firestore's own recent versions after about an hour ([docs](https://docs.cloud.google.com/firestore/native/docs/pitr) \[P\]), and Firestore backups after their set period.

Firebase's ready-made "Delete User Data" extension is not a good base, because Firebase Extensions shuts down on 31 March 2027 ([notice](https://firebase.google.com/docs/extensions) \[P\]).

---

## 15. App Check, CSP and logging

**App Check** helps confirm that requests come from our app. It reduces abuse but does not control access. The rules do that. It supports Firestore, Storage and Authentication ([docs](https://firebase.google.com/docs/app-check/enable-enforcement) \[P\]).

On the web it relies on reCAPTCHA, which means a Google script. Loading that inside `/app` would put outside code next to decrypted entries. The plan is to run it in a small frame on a separate `helper` origin that passes only the token to the app. `/app` receives it through App Check's `CustomProvider`. This is an unusual setup and must be proven in milestone 0. If it does not work, the private release runs without App Check enforcement, relying on rules and the allowlist, and enforcement becomes a condition for open sign-up.

**Headers for `/app`** (start in report-only mode; confirm the host list against real traffic)

```
Content-Security-Policy:
  default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self';
  font-src 'self'; img-src 'self' blob:; media-src blob:; worker-src 'self';
  manifest-src 'self'; frame-src https://helper.DOMAIN;
  connect-src 'self' https://firestore.googleapis.com
    https://identitytoolkit.googleapis.com https://securetoken.googleapis.com
    https://firebasestorage.googleapis.com https://DELETE_FUNCTION_HOST;
  base-uri 'none'; form-action 'none'; frame-ancestors 'none';
  require-trusted-types-for 'script'
Cross-Origin-Opener-Policy: same-origin
Referrer-Policy: no-referrer
X-Content-Type-Options: nosniff
Permissions-Policy: microphone=(self), camera=(), geolocation=(),
  publickey-credentials-get=(self), publickey-credentials-create=(self)
Strict-Transport-Security: max-age=31536000
```

- `'wasm-unsafe-eval'` is needed for Argon2id and allows WebAssembly only, not `eval` ([MDN](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/script-src) \[S\]).  
- In `/app`, start Auth with `initializeAuth` and leave out the popup resolver, so sign-in helper code is not included ([docs](https://firebase.google.com/docs/auth/web/custom-dependencies) \[P\]).  
- `/signin` has its own policy allowing Google's sign-in hosts. Use the custom domain as `authDomain` if redirect sign-in is used ([docs](https://firebase.google.com/docs/auth/web/redirect-best-practices) \[P\]).

**Logging**

- No analytics, session replay or third-party error tool.  
- Client errors are a fixed list of codes. Never log content, headings, dates, search terms, file names, keys, PRF results or full error objects.  
- Error reports are off by default and show their exact contents before sending.  
- The function logs a random request ID, step and result. No email.  
- Leave Firestore Data Access audit logs off, which is the default ([docs](https://docs.cloud.google.com/logging/docs/audit) \[P\]).  
- Notifications, page titles and URLs never contain entry text or dates.

---

## 16. Accessibility

Target: [WCAG 2.2](https://www.w3.org/TR/WCAG22/) level AA in both themes.

- Text contrast at least [4.5:1](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html) \[S\], controls and icons at least [3:1](https://www.w3.org/WAI/WCAG21/Understanding/non-text-contrast.html) \[S\]. Check this before choosing a design direction, since calm palettes often fail it.  
- Touch targets of 44 px. The AA minimum is [24 px](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html) \[S\].  
- The calendar is a proper grid with arrow keys. Each day reads as "Tuesday 5 January, 2 entries". Counts never rely on colour alone.  
- Recording state is shown by text, shape and an announcement, not only by colour or movement. Start and stop work by keyboard.  
- Live transcript text is not announced word by word. The final result is announced once.  
- Recordings without a transcript have a visible "Add transcript" action. Photo captions serve as alt text, and photos without one are announced as "Photo, no caption".  
- Celebrations respect reduced motion. The message is a dialog that takes focus, closes with Escape, and returns focus afterwards.  
- The recovery code can be selected, copied, and read in groups by a screen reader.  
- Auto-lock saves the draft and warns first, with a way to extend.  
- Layout works at 320 px width, 200% text size, and with the phone keyboard open.

---

## 17. Testing

| Layer | What it proves |
| ----- | ----- |
| Crypto test vectors | HKDF, AES-GCM and Argon2id match published vectors. Our own fixed vectors for slots, documents and media parts guard the format against accidental change |
| Crypto failure tests | Wrong key, changed byte, wrong user, wrong path, wrong `rev`, reordered or missing part all fail cleanly |
| Property tests | Any payload survives encrypt, pad, unpad, decrypt. No IV repeats across a large sample |
| Rules tests in the emulator | Every allow has a matching deny. See below |
| Unit tests | Streak table, merge table, date handling, recovery code checksum |
| Browser tests | Setup, unlock, write, conflict, offline, rotation, export and deletion. Chrome's virtual authenticator can simulate PRF with `hasPrf` ([protocol types](https://pkg.go.dev/github.com/chromedp/cdproto/webauthn) \[S\]) |
| Leak test | Write a marker phrase in every field, a file name and a collection. Search Firestore, Storage, function logs, network traffic and IndexedDB for it. Expect zero hits, except for live audio sent by the browser |
| Fault tests | Stop the app at each step of upload, rotation and deletion, then resume |
| Real devices | Passkeys, microphone and storage. Simulators cannot prove these |
| Accessibility | Automated checks plus VoiceOver, TalkBack, NVDA and keyboard-only |

**Rules cases that must exist:** signed out; another user's data; unverified email; not on the allowlist; extra or missing field; wrong type; `ct` too large, too small or not empty when deleted; `rev` skipped, repeated or lowered; old `kv` after rotation; changing `oldVks` outside a rotation; reviving a deleted entry; editing a slot; weak Argon2 settings; deleting or listing vault documents; writing after the vault is gone; client access to `allowedUsers` and `deletions`; replacing an existing file; bad file name, type or size; upload without a vault; listing another user's media.

---

## 18. Environments, CI and rollout

| Environment | Purpose | Domain and passkeys |
| ----- | ----- | ----- |
| Local | Emulators only, no cloud project | `localhost` |
| Staging | Separate Firebase project, made-up data only | Own fixed host |
| Production | Separate Firebase project | Final domain |

**On every change:** type check, lint, unit and crypto tests, rules tests, browser tests against emulators, build, bundle size check, dependency audit, and a check that `/app` contains no outside script.

**Release:** deploy to staging, run the leak test and device checklist, get approval, deploy rules and indexes, then hosting. Publish the build hash. The previous version can be restored from Hosting history.

**Compatibility:** rules must accept both the current and previous app versions, because installed apps update late. The app must refuse to edit a document with a newer schema `v` than it knows, instead of dropping unknown fields.

**Rollout:** the owner alone, then a few invited people, then a decision on wider access. Sign-up stays behind `allowedUsers`. A new user sees their ID to send to the owner. Moving to the next stage requires no data-loss bug and one successful recovery-code test by each person.

**Backups:** daily Firestore backups kept for 7 days. Firestore supports up to 14 weeks ([docs](https://firebase.google.com/docs/firestore/backups) \[P\]). Backups hold ciphertext. They do not cover photos and audio, which have only the 7-day soft delete, so the export is the user's real media backup. Practise one restore before inviting anyone.

---

## 19. Cost drivers

| Item | Free amount on Blaze | Notes |
| ----- | ----- | ----- |
| Firestore | 1 GiB stored, 50K reads and 20K writes a day | Each save also costs about one extra read for the vault check |
| Storage, new `firebasestorage.app` bucket | 5 GB stored, 100 GB download a month, 5K upload and 50K download operations a month | Only in `us-central1`, `us-east1` and `us-west1` |
| Authentication | 50K monthly users | Google sign-in |
| reCAPTCHA for App Check | 10K checks a month per organisation | By default the token refreshes about twice an hour while in use |

Sources: [Firebase pricing](https://firebase.google.com/pricing) \[P\], [reCAPTCHA tiers](https://cloud.google.com/recaptcha/docs/compare-tiers) \[P\], [App Check](https://firebase.google.com/docs/app-check/web/recaptcha-enterprise-provider) \[P\].

**Example for one person, using assumed sizes:** two photos a day at 0.64 MB each with thumbnails, and three minutes of audio at 32 kbps (0.72 MB). That is about 2 MB a day or 0.73 GB a year, so the free 5 GB lasts nearly 7 years. It uses about 150 upload operations a month.

What raises cost: audio length and quality, photo size, full downloads on new devices, and saving too often. Set budget alerts from the first day. An alert does not stop spending. Domain registration is separate.

---

## 20. Milestones

These are in dependency order. No dates are attached, because there is nothing yet to base them on.

| # | Milestone | Depends on | Deliverables | Done when |
| ----- | ----- | ----- | ----- | ----- |
| 0 | Decisions and device checks | Nothing | Answers to questions 1 to 3. Throwaway tests for PRF, recording with recognition, audio playback, helper frame, sign-in inside an installed iPhone app, and Argon2id speed | A results table covers Safari on iPhone and Mac, Chrome on Android, Mac and Windows, Edge, and Firefox. Each cell is pass, fail or fallback. This plan is updated for every fail |
| 1 | Foundation | 0 | Repo, CI, local and staging setups, Google sign-in, separate `/signin` and `/app`, headers, token file with a placeholder theme | A signed-in user reaches an empty `/app` on staging, with no script from another host and no CSP violations |
| 2 | Vault | 1 | Crypto library, format document, rules for the vault, slots and settings, setup, unlock, lock, recovery, passphrase, second passkey | All vectors pass. Two devices unlock the same vault. The recovery code works once and then fails. All rules tests for these documents pass |
| 3 | Entry storage and sync | 2 | Entry rules, encrypted local store, outbox, conflicts, Trash | Two devices editing the same entry offline lose no text. The leak test finds nothing |
| 4 | Journal screens | 3, chosen design | Today, editor, headings, collections, calendar, backdated entries, search, both themes | One tap opens a new entry. Calendar counts match a known data set. With 10,000 made-up entries, search shows results within 200 ms on the slowest test phone, or an index is added |
| 5 | Streaks | 4 | Streak function, display, rest day, celebrations, restart message | Every row in section 13.3 passes, plus the extra cases listed under it |
| 6 | Photos | 3, 4 | Media rules, resize, metadata check, encrypted parts, upload queue, cleanup | A geotagged photo comes back with no metadata. Closing the app mid-upload loses nothing. Replacing a file is refused |
| 7 | Voice | 6 | Recorder, slice saving, disclosure, transcription, transcript editing, playback | Closing the app mid-recording keeps all but the last slice. With "Record only", no speech request is made. A recognition failure never stops recording |
| 8 | Account control | 3, 6, 7 | Export, deletion function and retry, rotation | The export opens without the app and matches the source. After deletion, no live data remains for that user. Rotation and deletion finish after being interrupted at each step |
| 9 | Hardening | 5, 8 | Enforced CSP, App Check decision, privacy page, accessibility fixes, independent review of crypto and rules, restore practice | No open high-severity finding. Accessibility checklist passes in both themes. A backup has been restored |
| 10 | Private release | 9, final domain | Production project, allowlist, budget alerts, public build hash | Owner completes setup, a second device, and recovery in production. Then invited users do the same |
| 11 | Email login | 10 | Verified email sign-in, account linking | Unverified accounts are refused by every rules test. The sign-up-first attack in section 9.3 is reproduced and blocked |

The production domain can be bought at any time, but no real vault may be created before it is final. Milestones 5 and 6 can run side by side.

---

## 21. Open questions

| # | Question | Recommended answer |
| ----- | ----- | ----- |
| 1 | Who owns the Firebase project? | Confirm who manages billing, access and deployment before creating resources. |
| 2 | What is it called? | Pick a short name that does not reveal it is a diary, because it shows in passkey prompts and on the home screen. "Daybook" can stay as a working title |
| 3 | Which domain? | Buy a dedicated domain and use `app.DOMAIN` permanently. Confirm before milestone 10 |
| 4 | Who can sign up? | Only people the owner adds. Opening it up needs storage quotas, abuse handling and App Check first |
| 5 | Can backdated entries repair a streak? | Yes. It is a private journal, and "any entry counts" is the simplest reading |
| 6 | When does the rest day reset? | Every Monday. This allows Sunday and Monday off in a row, which is easy to explain and suits a gentle tone |
| 7 | Do rest days add to the number? | No. They protect it. Celebrations at 5 and 30 mean days actually written |
| 8 | Keep original photos? | No. Keep a 2560 px copy without metadata. It costs less and removes location data. Say so in the app |
| 9 | How soon should it lock? | After 15 minutes hidden, adjustable from 1 to 60. Always on close |
| 10 | Can an entry be in several collections? | Yes. The format is a list either way, and the UI can start with a simple picker |
| 11 | When does a day end? | Midnight local time. The date can be edited for late-night entries |
| 12 | Where should data be stored? | A US region with free Storage usage, unless the user prefers data closer to home. This cannot be changed for Firestore later |
| 13 | How long do deleted entries stay in Trash? | 30 days, with "Delete now" |
| 14 | Which design direction? | Whichever passes contrast in both themes and is clearest on a phone. The user decides from the mocks |

---

## 22. Not verified

None of these should be treated as fact until milestone 0 or the emulator proves them.

- Exact Windows Hello, Edge and Firefox versions where PRF works. Sources conflict.  
- Whether scanning a QR code with a phone gives the same PRF secret as using the phone directly.  
- Whether passkey unlock works with no network on every platform.  
- Whether iPhones can record and transcribe at once, and whether recognition works in home-screen apps. [WebKit bug 225298](https://bugs.webkit.org/show_bug.cgi?id=225298) covers the second.  
- Whether Safari sends live audio to Apple in every case. The app should assume yes.  
- Google popup sign-in inside an installed iPhone app.  
- The helper-frame design for App Check.  
- The full list of hosts the CSP needs, and Trusted Types with the chosen Firebase version.  
- That canvas output is always free of metadata. The app checks each file for this reason.  
- Search speed at 10,000 entries, and Argon2id time and memory use on older phones.  
- The draft rules. They have not been compiled or run.  
- All `[S]` links. Open the pages and confirm them when the related milestone starts, since browser support changes often.

---

## 23. Main risks

| Risk | Effect | Response |
| ----- | ----- | ----- |
| User loses every unlock method | Journal is gone for good | Confirm the code at setup, suggest a second passkey, remind to export. No back door |
| Domain changes after launch | Passkeys stop working | Finalise first. Recovery code and related origins as a way out |
| Tampered app code | Entries exposed after unlock | Section 6, and honest wording |
| iPhone recording and recognition conflict | No live transcript there | Recording comes first, "Record only" fallback |
| Uneven passkey support | Some users need a passphrase | Real unlock test before saving any slot |
| Safari clears local data | Unsent entries lost | Fast upload, install prompt, visible unsent count |
| Someone in the Google account deletes data | Data loss, not disclosure | Backups, soft delete, export. Advise 2-step verification |
| Mistake in crypto or rules | Wide exposure or data loss | Small format, fixed vectors, independent review |
| Metadata reveals habits | Partial privacy loss | Padding, encrypted dates, plain disclosure |
| Shared or forced device access | Entries exposed | Auto-lock. Hiding that the journal exists is out of scope |

