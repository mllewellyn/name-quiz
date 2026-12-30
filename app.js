'use strict';

/* ==========================================================================
   Name Quiz
   - Everything runs in the browser. No network requests (see CSP in index.html).
   - Roster and score history live in one vault in localStorage, encrypted with
     AES-GCM using a key derived from a passkey (WebAuthn PRF extension + HKDF).
   - Settings contain no student data and are stored in plain localStorage.
   ========================================================================== */

// ---------- constants ----------

const SUBTEAMS = ['Electrical', 'Outreach/Business', 'Programming', 'Mechanical'];

const FIELDS = [
  { key: 'subteam', label: 'Subteam' },
  { key: 'pronouns', label: 'Pronouns' },
  { key: 'year', label: 'Graduation year' },
];

const ROUND_LABELS = {
  two_real: 'Two real',
  one_fake: 'One real + one fake',
  two_fake: 'Two fakes',
};

// What can be faked. A changed first or last name makes a name not on the roster, and the
// rest of the card is not unique, so that card counts as entirely fake. Detail fakes
// (subteam, pronouns, year) leave the name real. A card's fakes come from one group only.
const FAKE_KEYS = ['entire', 'first', 'last', 'subteam', 'pronouns', 'year'];
const FAKE_LABELS = {
  entire: 'entire card', first: 'first name', last: 'last name',
  subteam: 'subteam', pronouns: 'pronouns', year: 'grad year',
};


// Generic invented names for fake cards. Not drawn from any student list.
const FIRST_POOL = ['Avery', 'Jordan', 'Riley', 'Taylor', 'Morgan', 'Casey', 'Quinn', 'Reese', 'Harper', 'Rowan',
  'Emerson', 'Finley', 'Sage', 'Parker', 'Dakota', 'Logan', 'Hayden', 'Blake', 'Skyler', 'Kendall', 'Marlowe',
  'Shay', 'Lennon', 'Peyton', 'Devon', 'Kai', 'Remy', 'Ellis', 'Tatum', 'Wren', 'Arden', 'Indigo', 'Oakley',
  'Sawyer', 'Brooke', 'Nico', 'Lane', 'Jules'];
const LAST_POOL = ['Abernathy', 'Bellweather', 'Castellano', 'Donnelly', 'Ekwueme', 'Fairbanks', 'Gallagher',
  'Halvorsen', 'Iwasaki', 'Jankowski', 'Kowalczyk', 'Lindqvist', 'Marchetti', 'Nakamura', 'Okafor', 'Pemberton',
  'Quintero', 'Rasmussen', 'Sandoval', 'Thackeray', 'Ueda', 'Vasquez', 'Whitlock', 'Yildiz', 'Zielinski',
  'Akhtar', 'Brennan', 'Calloway', 'Dunmore', 'Eastman', 'Fenwick', 'Greaves', 'Hollis', 'Ingram', 'Joshi',
  'Keane', 'Lundgren', 'Mercer', 'Novak', 'Oyelaran', 'Prescott'];

const VAULT_KEY = 'nameQuiz.vault.v1';
const SETTINGS_KEY = 'nameQuiz.settings.v1';
const KDF_ITER = 250000;

// ---------- small helpers ----------

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const shuffle = (arr) => {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};
const nameKey = (p) => `${p.first}|${p.last}`.trim().toLowerCase();
const fullName = (p) => `${p.first} ${p.last}`;
const fieldLabel = (key) => FIELDS.find((f) => f.key === key).label;
// School year starts in August. In the school year starting in fall S, a class graduating
// in spring Y is in grade 13 - (Y - S): 2027 is a senior in the 2026-27 school year.
function schoolYearStart(now = new Date()) {
  return now.getMonth() >= 7 ? now.getFullYear() : now.getFullYear() - 1;
}

const GRADE_NAMES = { 12: 'Senior', 11: 'Junior', 10: 'Sophomore', 9: 'Freshman' };

function ordinal(n) {
  const suffix = n % 100 >= 11 && n % 100 <= 13 ? 'th'
    : ({ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th');
  return n + suffix;
}

function gradeLabel(year, now = new Date()) {
  const grade = 13 - (year - schoolYearStart(now));
  if (grade >= 13) return 'Graduated';
  if (grade < 1) return 'Not in school';
  return GRADE_NAMES[grade] || `${ordinal(grade)} grader`;
}

const fieldText = (key, v) => {
  if (key === 'pronouns') return v || '—';
  if (key === 'year') return v ? `${v} (${gradeLabel(v)})` : '—';
  return v || '—';
};

// ---------- settings (no student data) ----------

const DEFAULT_SETTINGS = {
  rounds: 10,
  shown: { subteam: true, pronouns: false, year: false },
  fakes: { entire: true, first: false, last: false, subteam: false, pronouns: false, year: false },
  roundTypes: { two_real: true, one_fake: true, two_fake: true },
  subteamsAll: true,   // true: every subteam; false: only those in `subteams`
  subteams: [],
};

function mergeSettings(raw) {
  const s = structuredClone(DEFAULT_SETTINGS);
  if (!raw || typeof raw !== 'object') return s;
  if (Number.isInteger(raw.rounds)) s.rounds = Math.min(100, Math.max(1, raw.rounds));
  // Settings saved before the fake options were reworked use `fields`, `invented` and `nameFakes`.
  const legacy = !raw.shown && !raw.fakes;
  for (const f of FIELDS) {
    const k = f.key;
    if (legacy) {
      const v = raw.fields?.[k];
      s.shown[k] = v === 'on' || v === 'mix';
      s.fakes[k] = v === 'mix';
    } else if (typeof raw.shown?.[k] === 'boolean') {
      s.shown[k] = raw.shown[k];
    }
  }
  if (legacy) {
    if (typeof raw.invented === 'boolean') s.fakes.entire = raw.invented;
    if (typeof raw.nameFakes === 'boolean') s.fakes.first = s.fakes.last = raw.nameFakes;
  } else {
    for (const k of FAKE_KEYS) if (typeof raw.fakes?.[k] === 'boolean') s.fakes[k] = raw.fakes[k];
  }
  // A detail can only be faked when it is shown on the card.
  for (const f of FIELDS) s.fakes[f.key] = s.fakes[f.key] && s.shown[f.key];
  for (const k of Object.keys(s.roundTypes)) {
    if (typeof raw.roundTypes?.[k] === 'boolean') s.roundTypes[k] = raw.roundTypes[k];
  }
  if (typeof raw.subteamsAll === 'boolean') s.subteamsAll = raw.subteamsAll;
  if (Array.isArray(raw.subteams)) s.subteams = raw.subteams.filter((x) => typeof x === 'string');
  return s;
}

function loadSettings() {
  try {
    return mergeSettings(JSON.parse(localStorage.getItem(SETTINGS_KEY)));
  } catch {
    return structuredClone(DEFAULT_SETTINGS);
  }
}

let settings = loadSettings();

function saveSettings() {
  if (persistent) localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}

function summarize(s) {
  const shown = FIELDS.filter((f) => s.shown[f.key])
    .map((f) => f.label.replace('Graduation year', 'grad year'));
  const fakeList = FAKE_KEYS.filter((k) => s.fakes[k]).map((k) => FAKE_LABELS[k]);
  const types = Object.keys(ROUND_LABELS).filter((k) => s.roundTypes[k]).map((k) => ROUND_LABELS[k]);
  return [
    shown.length ? `Name + ${shown.join(', ')}` : 'Name only',
    types.length ? types.join(' / ') : 'no round types',
    fakeList.length ? `fakes: ${fakeList.join(', ')}` : 'no fakes',
    s.subteamsAll ? 'all subteams' : `subteams: ${s.subteams.join(', ') || 'none'}`,
    `${s.rounds} rounds`,
  ].filter(Boolean).join(' · ');
}

// ---------- encrypted vault (passkey) ----------
//
// The vault key comes from a passkey via the WebAuthn PRF extension. The PRF output
// is stable for a given credential and salt, so the same passkey always re-derives
// the same key. Only the credential ID and PRF salt are stored in clear; neither is
// secret on its own.

let vault = null;       // { roster: [], history: [] } while unlocked
let vaultKey = null;    // AES-GCM CryptoKey while unlocked
let vaultMeta = null;   // { credId, prfSalt } (base64) while unlocked
let saveChain = Promise.resolve();
// false in guest mode (no passkey): nothing is written to localStorage, so data lasts
// only until the page is reloaded or locked.
let persistent = true;

const enc = new TextEncoder();
const dec = new TextDecoder();
const RP_NAME = 'Name Quiz';

function toB64(bytes) {
  const u = new Uint8Array(bytes);
  let s = '';
  for (let i = 0; i < u.length; i++) s += String.fromCharCode(u[i]);
  return btoa(s);
}

function fromB64(str) {
  const bin = atob(str);
  const u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return u;
}

async function keyFromPrf(ikm) {
  const base = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: enc.encode('name-quiz vault v2') },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

// Asks the authenticator for the PRF output for this credential and salt.
async function prfOutput(credId, salt) {
  let assertion;
  try {
    assertion = await navigator.credentials.get({
      publicKey: {
        challenge: crypto.getRandomValues(new Uint8Array(32)),
        allowCredentials: [{ type: 'public-key', id: credId }],
        userVerification: 'required',
        extensions: { prf: { eval: { first: salt } } },
        timeout: 60000,
      },
    });
  } catch (ex) {
    if (ex.name === 'NotAllowedError') throw new Error('Passkey prompt was cancelled.');
    throw new Error('Passkey request failed: ' + ex.message);
  }
  const out = assertion?.getClientExtensionResults().prf?.results?.first;
  if (!out) throw new Error(PRF_UNSUPPORTED);
  return out;
}

const PRF_UNSUPPORTED = 'This browser or passkey does not support the PRF extension, so the data cannot be encrypted with it. Try a recent Chrome, Edge or Safari, or a passkey manager that supports PRF.';

// Creates a passkey and returns the vault key material.
async function passkeyCreate() {
  const prfSalt = crypto.getRandomValues(new Uint8Array(32));
  let cred;
  try {
    cred = await navigator.credentials.create({
      publicKey: {
        challenge: crypto.getRandomValues(new Uint8Array(32)),
        rp: { name: RP_NAME },
        user: { id: crypto.getRandomValues(new Uint8Array(16)), name: 'name-quiz', displayName: RP_NAME },
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
        authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
        extensions: { prf: { eval: { first: prfSalt } } },
        timeout: 60000,
      },
    });
  } catch (ex) {
    if (ex.name === 'NotAllowedError') throw new Error('Passkey creation was cancelled.');
    throw new Error('Passkey creation failed: ' + ex.message);
  }
  if (!cred) throw new Error('No passkey was created.');
  let ikm = cred.getClientExtensionResults().prf?.results?.first;
  // Some browsers only return PRF output on get(), so fall back to asking for it.
  if (!ikm) ikm = await prfOutput(new Uint8Array(cred.rawId), prfSalt);
  return { meta: { credId: toB64(cred.rawId), prfSalt: toB64(prfSalt) }, ikm };
}

// Writes are queued so an older write can never land after a newer one.
function saveVault() {
  if (!persistent) return Promise.resolve();
  saveChain = saveChain.then(async () => {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, vaultKey, enc.encode(JSON.stringify(vault)));
    localStorage.setItem(VAULT_KEY, JSON.stringify({
      v: 2,
      credId: vaultMeta.credId,
      prfSalt: vaultMeta.prfSalt,
      iv: toB64(iv),
      data: toB64(ct),
    }));
  });
  return saveChain;
}

async function unlockOrCreate() {
  const stored = JSON.parse(localStorage.getItem(VAULT_KEY) || 'null');
  if (!stored) {
    const { meta, ikm } = await passkeyCreate();
    vaultKey = await keyFromPrf(ikm);
    vaultMeta = meta;
    vault = { roster: [], history: [] };
    await saveVault();
    return;
  }
  const ikm = await prfOutput(fromB64(stored.credId), fromB64(stored.prfSalt));
  const key = await keyFromPrf(ikm);
  let plain;
  try {
    plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(stored.iv) }, key, fromB64(stored.data));
  } catch {
    throw new Error('This passkey does not unlock this vault.');
  }
  vault = JSON.parse(dec.decode(plain));
  vault.roster ||= [];
  vault.history ||= [];
  vaultKey = key;
  vaultMeta = { credId: stored.credId, prfSalt: stored.prfSalt };
}

// Guest mode: no passkey, nothing persisted. Lost on reload or lock.
function startGuest() {
  persistent = false;
  vault = { roster: [], history: [] };
  vaultKey = null;
  vaultMeta = null;
}

function lock() {
  persistent = true;
  vault = null;
  vaultKey = null;
  vaultMeta = null;
  session = null;
  activeRound = null;
  $('nav').hidden = true;
  updateGate();
  showView('gate');
}

// ---------- roster parsing ----------

const normSubteam = (s) => String(s).toLowerCase().replace(/[\s/-]/g, '');

function matchSubteam(raw) {
  const k = normSubteam(raw);
  return SUBTEAMS.find((s) => normSubteam(s) === k) || null;
}

// Splits one line on a tab, or on commas with simple quote handling.
function splitRow(line, delim) {
  if (delim === '\t') return line.split('\t').map((s) => s.trim());
  const out = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (c === '"') quoted = false;
      else cur += c;
    } else if (c === '"') {
      quoted = true;
    } else if (c === delim) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += c;
    }
  }
  out.push(cur.trim());
  return out;
}

function parseRoster(text) {
  const lines = text.split(/\r?\n/).filter((l) => l.trim() !== '');
  const delim = lines.some((l) => l.includes('\t')) ? '\t' : ',';
  const students = [];
  const problems = [];
  const exact = new Set();        // identical rows, dropped silently (counted)
  const byName = new Map();       // nameKey -> count, to flag same name with different details
  const unknownSubteams = new Set();
  let exactDupes = 0;

  lines.forEach((line, i) => {
    const lineNo = i + 1;
    const cols = splitRow(line, delim);
    if (!cols.some((c) => c)) return;
    if (i === 0 && /^first/i.test(cols[0] || '') && /^last/i.test(cols[1] || '')) return; // header row

    const [first = '', last = '', subteamRaw = '', , pronouns = '', yearRaw = ''] = cols;
    const yearMatch = yearRaw.match(/\d{4}/);
    const year = yearMatch ? Number(yearMatch[0]) : NaN;

    // Subteam: the four standard names are matched loosely; anything else is kept as typed.
    let subteam = matchSubteam(subteamRaw);
    if (!subteam && subteamRaw) {
      subteam = subteamRaw;
      unknownSubteams.add(subteamRaw);
    }

    const errors = [];
    if (!first || !last) errors.push('missing first or last name');
    if (!(year >= 1950 && year <= 2200)) errors.push(`bad graduation year "${yearRaw}"`);
    if (errors.length) {
      problems.push(`Line ${lineNo} skipped: ${errors.join('; ')}.`);
      return;
    }

    const student = { first, last, subteam: subteam || '', pronouns, year };
    const rowKey = JSON.stringify(student);
    if (exact.has(rowKey)) { exactDupes++; return; }
    exact.add(rowKey);

    const nk = nameKey(student);
    byName.set(nk, (byName.get(nk) || 0) + 1);
    students.push(student);
  });

  const sameNameDiffDetails = [...byName.values()].filter((n) => n > 1).length;
  if (unknownSubteams.size) {
    problems.push(`Subteam(s) not in the standard four, kept as typed: ${[...unknownSubteams].join(', ')}.`);
  }
  if (sameNameDiffDetails) {
    problems.push(`${sameNameDiffDetails} name(s) appear more than once with different details; all kept.`);
  }
  return { students, problems, exactDupes };
}

// ---------- round generation ----------

// Students included in a session: all of them, or only the chosen subteams.
function sessionRoster(roster, s) {
  return s.subteamsAll ? roster : roster.filter((r) => s.subteams.includes(r.subteam));
}

// Which round types and fake methods are possible with this roster and these settings.
function availability(roster, s) {
  if (!roster.length) return { types: [], nameKeys: [], fieldKeys: [] };
  const nameKeys = nameFakeKeys(s);
  const fieldKeys = fieldFakeKeys(roster, s);
  const canFake = s.fakes.entire || nameKeys.length > 0 || fieldKeys.length > 0;
  const types = [];
  if (s.roundTypes.two_real && roster.length >= 2) types.push('two_real');
  if (s.roundTypes.one_fake && roster.length >= 1 && canFake) types.push('one_fake');
  if (s.roundTypes.two_fake && canFake) types.push('two_fake');
  return { types, nameKeys, fieldKeys };
}

// Name parts a fake can change. Each fake changes only one of them, never both.
function nameFakeKeys(s) {
  return NAME_PARTS.filter((k) => s.fakes[k]);
}

// Every value a field takes on the roster, blanks included. Fake details are drawn from these.
const realValues = (roster, k) => [...new Set(roster.map((r) => r[k]))];

// Detail fields (subteam, pronouns, year) that can be faked: shown, ticked, and varied in the roster.
function fieldFakeKeys(roster, s) {
  return FIELDS.map((f) => f.key)
    .filter((k) => s.shown[k] && s.fakes[k] && realValues(roster, k).length >= 2);
}

const NAME_PARTS = ['first', 'last'];

// Parts of a card the player can see and mark: first name, last name, and each shown field.
function visibleParts(s) {
  return [...NAME_PARTS, ...FIELDS.filter((f) => s.shown[f.key]).map((f) => f.key)];
}

function partLabel(key) {
  if (key === 'first') return 'First name';
  if (key === 'last') return 'Last name';
  return fieldLabel(key);
}

function partText(key, p) {
  return NAME_PARTS.includes(key) ? p[key] : fieldText(key, p[key]);
}

// Returns a fake card: { p, fake: true, how, bad: [wrong parts], real: { part: real value } }, or null.
function makeFake(roster, s, avail, used) {
  const canMix = avail.nameKeys.length > 0 || avail.fieldKeys.length > 0;
  const useMix = canMix && (!s.fakes.entire || Math.random() < 0.5);
  if (useMix) {
    const rosterNames = new Set(roster.map(nameKey));
    for (const src of shuffle(roster.filter((r) => !used.has(nameKey(r))))) {
      // One group per card: the name or the details.
      const groups = [];
      if (avail.nameKeys.length) groups.push('name');
      if (avail.fieldKeys.length) groups.push('details');
      const p = { ...src };
      const real = {};
      if (pick(groups) === 'name') {
        // The changed name is not on the roster, so the whole card counts as fake.
        const k = pick(avail.nameKeys);
        p[k] = pick((k === 'first' ? FIRST_POOL : LAST_POOL).filter((v) => v !== src[k]));
        if (rosterNames.has(nameKey(p)) || used.has(nameKey(p))) continue;
        return { p, fake: true, how: 'invented', bad: visibleParts(s), real: {} };
      }
      // One or more details, all from the detail group.
      const count = 1 + Math.floor(Math.random() * avail.fieldKeys.length);
      const bad = shuffle(avail.fieldKeys).slice(0, count);
      for (const k of bad) {
        real[k] = src[k];
        p[k] = pick(realValues(roster, k).filter((v) => v !== src[k]));
      }
      return { p, fake: true, how: 'mixed', bad, real };
    }
    if (!s.fakes.entire) return null;
  }

  const rosterNames = new Set(roster.map(nameKey));
  let first = pick(FIRST_POOL);
  let last = pick(LAST_POOL);
  for (let i = 0; i < 100; i++) {
    first = pick(FIRST_POOL);
    last = pick(LAST_POOL);
    const k = `${first}|${last}`.toLowerCase();
    if (!rosterNames.has(k) && !used.has(k)) break;
  }
  return {
    p: {
      first,
      last,
      // Only subteams present in the session's pool, so fakes stay inside the selected subteams.
      subteam: pick(realValues(roster, 'subteam')),
      pronouns: pick(realValues(roster, 'pronouns')),
      year: pick(realValues(roster, 'year')),
    },
    fake: true,
    how: 'invented',
    bad: visibleParts(s),   // the whole card is fake
    real: {},
  };
}

// Real students not yet shown this session. A real card is drawn from here, so nobody
// comes back until everyone in the session has been shown once.
let realDeck = [];

// The next real student to show, skipping anyone already in this round. Starts a new pass
// through the roster when everyone has been shown. Nothing is removed until the round is built.
function pickReal(roster, used) {
  let cand = realDeck.filter((r) => !used.has(nameKey(r)));
  if (!cand.length) {
    realDeck = shuffle(roster);
    cand = realDeck.filter((r) => !used.has(nameKey(r)));
  }
  return cand[0] || null;
}

function buildRound(roster, s, avail) {
  if (!avail.types.length) return null;
  for (let attempt = 0; attempt < 20; attempt++) {
    const type = pick(avail.types);
    const kinds = type === 'two_real' ? ['real', 'real']
      : type === 'one_fake' ? shuffle(['real', 'fake'])
        : ['fake', 'fake'];
    const used = new Set();
    const cards = [];
    const chosen = [];
    let ok = true;

    for (const kind of kinds.filter((k) => k === 'real')) {
      const st = pickReal(roster, used);
      if (!st) { ok = false; break; }
      used.add(nameKey(st));
      chosen.push(st);
      cards.push({ p: { ...st }, fake: false, how: null });
    }
    if (!ok) continue;

    for (const kind of kinds.filter((k) => k === 'fake')) {
      const f = makeFake(roster, s, avail, used);
      if (!f) { ok = false; break; }
      used.add(nameKey(f.p));
      cards.push(f);
    }
    if (!ok) continue;

    realDeck = realDeck.filter((r) => !chosen.includes(r));
    return {
      type,
      checked: false,
      cards: shuffle(cards).map((c) => ({ ...c, marked: [] })),
    };
  }
  return null;
}

// ---------- scoring ----------

const sameSet = (a, b) => a.length === b.length && b.every((x) => a.includes(x));
const isFlagged = (c) => (c.marked || []).length > 0;

// Real card: right if left unflagged. Fake card: right only if flagged AND the marked
// parts are exactly the wrong parts.
function cardCorrect(c) {
  if (!c.fake) return !isFlagged(c);
  return isFlagged(c) && sameSet(c.marked || [], c.bad || []);
}

function scoreOf(rounds) {
  const out = { total: 0, correct: 0, fakes: 0, found: 0, falseAlarms: 0, wrongParts: 0, perfect: 0 };
  for (const r of rounds) {
    let perfect = true;
    for (const c of r.cards) {
      out.total++;
      const right = cardCorrect(c);
      if (right) out.correct++; else perfect = false;
      if (c.fake) {
        out.fakes++;
        if (right) out.found++;
        else if (isFlagged(c)) out.wrongParts++;
      } else if (isFlagged(c)) out.falseAlarms++;
    }
    if (perfect) out.perfect++;
  }
  return out;
}

const pctOf = (sc) => (sc.total ? Math.round((100 * sc.correct) / sc.total) : 0);

// ---------- quiz state ----------

let session = null;      // { id, startedAt, settings, rounds: [], finished }
let activeRound = null;  // { type, checked, cards: [{ p, fake, how, bad, real, marked }] }

function startSession() {
  if (!availability(sessionRoster(vault.roster, settings), settings).types.length) return;
  session = {
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
    startedAt: new Date().toISOString(),
    settings: structuredClone(settings),
    rounds: [],
    finished: false,
  };
  realDeck = shuffle(sessionRoster(vault.roster, session.settings));
  nextRound();
}

function nextRound() {
  const pool = sessionRoster(vault.roster, session.settings);
  activeRound = buildRound(pool, session.settings, availability(pool, session.settings));
}

// Saves the session into history once its first round is checked.
function saveSession() {
  if (!vault.history.includes(session)) vault.history.push(session);
  return saveVault();
}

function checkRound() {
  if (!activeRound || activeRound.checked) return;
  activeRound.checked = true;
  session.rounds.push(activeRound);
  saveSession();
  renderQuiz();
}

function advance() {
  if (!activeRound || !activeRound.checked) return;
  if (session.rounds.length >= session.settings.rounds) {
    endSession();
  } else {
    nextRound();
  }
  renderQuiz();
}

function endSession() {
  activeRound = null;
  session.finished = true;
}

// ---------- quiz rendering ----------

function explain(c) {
  if (!c.fake) return 'On the roster.';
  if (c.how === 'invented') return 'Whole card is invented: name not on the roster.';
  return 'Wrong part(s): ' + c.bad
    .map((k) => `${partLabel(k)} is "${partText(k, c.p)}", real is "${partText(k, c.real)}"`)
    .join('; ') + '.';
}

function cardHTML(c, i, s, checked) {
  const marked = c.marked || [];
  const flagged = isFlagged(c);
  const interactive = !checked;
  const cls = ['student'];
  if (flagged) cls.push('flagged');
  if (checked) cls.push(cardCorrect(c) ? 'right' : 'wrong');

  const partAttrs = (k) => (interactive
    ? `data-action="part" data-i="${i}" data-part="${k}" role="button" tabindex="0"` : '');
  const markCls = (k) => (marked.includes(k) ? ' marked' : '');

  // After checking, a wrong part the player missed shows the real value next to it.
  const answer = (k) => (checked && c.fake && c.bad.includes(k) && !marked.includes(k)
    ? ` <span class="answer">real: ${esc(partText(k, c.real))}</span>` : '');

  const namePart = (k) => `<span class="part${markCls(k)}" ${partAttrs(k)}>${esc(c.p[k])}${answer(k)}</span>`;
  const rows = FIELDS.filter((f) => s.shown[f.key])
    .map((f) => `<div class="row part${markCls(f.key)}" ${partAttrs(f.key)}><dt>${esc(f.label)}</dt><dd>${esc(fieldText(f.key, c.p[f.key]))}${answer(f.key)}</dd></div>`)
    .join('');
  const foot = interactive
    ? `<div class="card-foot"><button type="button" class="link" data-action="whole" data-i="${i}">${flagged ? 'Clear' : 'Whole card'}</button></div>`
    : '';

  let verdict = '';
  if (checked) {
    const ok = cardCorrect(c);
    verdict = `<div class="verdict"><strong>${ok ? '✓ Correct' : '✗ Wrong'}</strong> · ${c.fake ? 'FAKE' : 'real'}. ${esc(explain(c))}</div>`;
  }
  return `<div class="${cls.join(' ')}">
      <div class="name">${namePart('first')} ${namePart('last')}</div>
      <dl>${rows}</dl>${foot}${verdict}
    </div>`;
}

function summaryHTML() {
  const sc = scoreOf(session.rounds);
  const body = session.rounds.length
    ? `<p class="big">${pctOf(sc)}%</p>
       <p>${sc.correct} of ${sc.total} cards right · ${sc.perfect} of ${session.rounds.length} rounds perfect</p>
       <p>Fakes found ${sc.found} of ${sc.fakes} · False alarms ${sc.falseAlarms}</p>`
    : '<p>No rounds were checked, so nothing was saved.</p>';
  return `
    <div class="card">
      <h2>Session complete</h2>
      ${body}
      <p class="hint">${esc(summarize(session.settings))}</p>
      <div class="actions"><button class="primary" data-action="new">New session</button></div>
    </div>`;
}

function renderQuiz() {
  const body = $('quiz-body');
  const home = $('quiz-home');
  const loaded = vault ? vault.roster.length : 0;
  $('quiz-count').textContent = loaded ? `${loaded} student${loaded === 1 ? '' : 's'} loaded.` : 'No students loaded.';
  if (!vault || !vault.roster.length) {
    home.hidden = false;
    renderSettings();
    body.innerHTML = `<div class="card"><h2>No roster yet</h2>
      <p>Paste your attendance rows on the <button class="link" data-goto="roster">Roster</button> page first.</p></div>`;
    return;
  }
  if (!session) {
    home.hidden = false;
    body.innerHTML = '';
    renderSettings();
    return;
  }
  home.hidden = true;
  if (session.finished) { body.innerHTML = summaryHTML(); return; }

  const s = session.settings;
  const done = session.rounds.length;
  const n = activeRound && activeRound.checked ? done : done + 1;
  const sc = scoreOf(session.rounds);

  let html = `<div class="card">
    <div class="quiz-head"><span>Round ${n} of ${s.rounds}</span><span>Cards right ${sc.correct} of ${sc.total}</span></div>`;

  if (!activeRound) {
    html += `<p class="error">Couldn't build a round with the current roster and settings. Check Settings.</p>
      <div class="actions"><button class="ghost" data-action="end">End session</button></div></div>`;
    body.innerHTML = html;
    return;
  }

  const checked = activeRound.checked;
  if (!checked) html += '<p class="hint">Tap each wrong field on a fake card. Leave real cards alone.</p>';
  html += `<div class="cards">${activeRound.cards.map((c, i) => cardHTML(c, i, s, checked)).join('')}</div>`;

  if (checked) {
    const cards = activeRound.cards;
    const missed = cards.filter((c) => c.fake && !isFlagged(c)).length;
    const partial = cards.filter((c) => c.fake && isFlagged(c) && !cardCorrect(c)).length;
    const falseAlarms = cards.filter((c) => !c.fake && isFlagged(c)).length;
    const ok = cards.every(cardCorrect);
    const bits = [];
    if (missed) bits.push(`${missed} fake${missed === 1 ? '' : 's'} missed`);
    if (partial) bits.push(`${partial} with wrong parts`);
    if (falseAlarms) bits.push(`${falseAlarms} false alarm${falseAlarms === 1 ? '' : 's'}`);
    html += `<p class="result ${ok ? 'good' : 'bad'}">${ok ? 'Round correct!' : bits.join(' · ')}</p>`;
  }

  html += '<div class="actions">';
  if (!checked) html += '<button class="primary" data-action="check">Check</button>';
  else html += `<button class="primary" data-action="next">${done >= s.rounds ? 'See summary' : 'Next round'}</button>`;
  html += '<button class="ghost" data-action="end">End session</button></div></div>';
  body.innerHTML = html;
}

$('start-btn').addEventListener('click', () => {
  startSession();
  renderQuiz();
});

$('quiz-body').addEventListener('keydown', (e) => {
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[role="button"][data-action]')) {
    e.preventDefault();
    e.target.click();
  }
});

$('quiz-body').addEventListener('click', (e) => {
  const el = e.target.closest('[data-action], [data-goto]');
  if (!el) return;
  if (el.dataset.goto) return showView(el.dataset.goto);
  switch (el.dataset.action) {
    case 'part': {
      if (!activeRound || activeRound.checked) return;
      const c = activeRound.cards[Number(el.dataset.i)];
      const k = el.dataset.part;
      c.marked = c.marked.includes(k) ? c.marked.filter((x) => x !== k) : [...c.marked, k];
      break;
    }
    case 'whole': {
      if (!activeRound || activeRound.checked) return;
      const c = activeRound.cards[Number(el.dataset.i)];
      c.marked = isFlagged(c) ? [] : visibleParts(session.settings);
      break;
    }
    case 'check': checkRound(); return;
    case 'next': advance(); return;
    case 'end': if (session) endSession(); break;
    case 'new': session = null; break;
    default: return;
  }
  renderQuiz();
});

// ---------- roster view ----------

function renderRoster() {
  const r = vault.roster;
  $('roster-summary').textContent = r.length ? `${r.length} students loaded.` : 'No students loaded yet.';
  $('roster-table').innerHTML = r.length
    ? `<table><thead><tr><th>First</th><th>Last</th><th>Subteam</th><th>Pronouns</th><th>Grad year</th></tr></thead><tbody>${
      r.map((p) => `<tr><td>${esc(p.first)}</td><td>${esc(p.last)}</td><td>${esc(p.subteam)}</td><td>${esc(p.pronouns)}</td><td>${esc(p.year)}</td></tr>`).join('')
    }</tbody></table>`
    : '';
}

$('roster-save').addEventListener('click', async () => {
  const rep = $('roster-report');
  if (!vault) { rep.className = 'report error'; rep.textContent = 'Unlock first.'; return; }
  const { students, problems, exactDupes } = parseRoster($('roster-input').value);
  if (!students.length) {
    rep.className = 'report error';
    rep.textContent = 'No valid rows found. ' + problems.join(' ');
    return;
  }
  vault.roster = students;
  session = null;
  activeRound = null;
  await saveVault();
  $('roster-input').value = '';
  rep.className = 'report good';
  rep.innerHTML = `Saved ${students.length} students` + (exactDupes ? ` (${exactDupes} identical row${exactDupes === 1 ? '' : 's'} ignored)` : '') + '.' +
    (problems.length ? `<ul>${problems.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>` : '');
  renderRoster();
  showView('quiz');
});

$('roster-delete').addEventListener('click', async () => {
  if (!confirm('Delete the roster on this device? Score history is kept.')) return;
  vault.roster = [];
  session = null;
  activeRound = null;
  await saveVault();
  $('roster-report').textContent = '';
  renderRoster();
});

// ---------- history view ----------

function renderHistory() {
  const list = vault.history.slice().reverse();
  const all = scoreOf(list.flatMap((s) => s.rounds));
  $('history-stats').innerHTML = list.length
    ? `<div class="stats">
        <div><span>${list.length}</span>sessions</div>
        <div><span>${pctOf(all)}%</span>cards right overall</div>
        <div><span>${Math.max(...list.map((s) => pctOf(scoreOf(s.rounds))))}%</span>best session</div>
      </div>`
    : '';
  $('history-list').innerHTML = list.length
    ? list.map((s) => {
      const sc = scoreOf(s.rounds);
      return `<article class="hist">
          <header><strong>${esc(new Date(s.startedAt).toLocaleString())}</strong><span class="pct">${pctOf(sc)}%</span></header>
          <p>${sc.correct} of ${sc.total} cards · ${s.rounds.length} rounds · fakes found ${sc.found} of ${sc.fakes} · false alarms ${sc.falseAlarms}</p>
          <p class="hint">${esc(summarize(s.settings))}</p>
        </article>`;
    }).join('')
    : '<p class="hint">No sessions yet. Check at least one round in the Quiz to record it here.</p>';
}

$('history-clear').addEventListener('click', async () => {
  if (!confirm('Delete all score history on this device?')) return;
  vault.history = [];
  session = null;
  activeRound = null;
  await saveVault();
  renderHistory();
});

// ---------- settings view ----------

function renderAvailable() {
  const el = $('set-available');
  const start = $('start-btn');
  if (!vault || !vault.roster.length) {
    el.textContent = 'Load a roster on the Roster page to start a session.';
    start.disabled = true;
    return;
  }
  const pool = sessionRoster(vault.roster, settings);
  if (!pool.length) {
    el.textContent = 'No students in the selected subteams.';
    start.disabled = true;
    return;
  }
  const types = availability(pool, settings).types;
  el.textContent = types.length
    ? `Possible round types now: ${types.map((t) => ROUND_LABELS[t]).join(', ')}.`
    : 'No round types are possible with this roster and these settings.';
  start.disabled = !types.length;
}

// Subteam checkboxes: the four standard subteams plus any other subteam in the roster.
function renderSubteams() {
  const roster = vault ? vault.roster : [];
  const names = [...new Set([...SUBTEAMS, ...roster.map((r) => r.subteam).filter(Boolean)])];
  $('set-sub-all').checked = settings.subteamsAll;
  $('set-subteams').classList.toggle('greyed', settings.subteamsAll);
  $('set-subteams').innerHTML = names.map((n) => {
    const checked = settings.subteamsAll || settings.subteams.includes(n);
    return `<label class="check"><input type="checkbox" class="sub-cb" value="${esc(n)}" ${checked ? 'checked' : ''} ${settings.subteamsAll ? 'disabled' : ''}> ${esc(n)}</label>`;
  }).join('');
}

function renderSettings() {
  $('set-rounds').value = settings.rounds;
  for (const f of FIELDS) $(`set-show-${f.key}`).checked = settings.shown[f.key];
  for (const k of FAKE_KEYS) $(`set-fake-${k}`).checked = settings.fakes[k];
  for (const k of Object.keys(ROUND_LABELS)) $(`set-rt-${k}`).checked = settings.roundTypes[k];
  renderSubteams();
  renderAvailable();
}

$('settings-form').addEventListener('submit', (e) => e.preventDefault());

$('settings-form').addEventListener('change', (e) => {
  const raw = {
    rounds: Number($('set-rounds').value),
    shown: {},
    fakes: {},
    roundTypes: {},
    subteamsAll: $('set-sub-all').checked,
    subteams: [...document.querySelectorAll('.sub-cb')].filter((c) => c.checked).map((c) => c.value),
  };
  for (const f of FIELDS) raw.shown[f.key] = $(`set-show-${f.key}`).checked;
  for (const k of FAKE_KEYS) raw.fakes[k] = $(`set-fake-${k}`).checked;
  // Ticking a detail's fake box also shows that detail on the card.
  for (const f of FIELDS) {
    if (e.target.id === `set-fake-${f.key}` && e.target.checked) raw.shown[f.key] = true;
  }
  for (const k of Object.keys(ROUND_LABELS)) raw.roundTypes[k] = $(`set-rt-${k}`).checked;
  settings = mergeSettings(raw);
  saveSettings();
  renderSettings();
});

// ---------- navigation and gate ----------

const VIEWS = ['gate', 'quiz', 'roster', 'history'];

function showView(name) {
  // Nothing but the unlock screen is reachable without an unlocked vault.
  if (name !== 'gate' && !vault) name = 'gate';
  for (const v of VIEWS) $(`view-${v}`).hidden = v !== name;
  document.querySelectorAll('.nav-btn[data-view]').forEach((b) => b.classList.toggle('active', b.dataset.view === name));
  if (name === 'quiz') renderQuiz();
  if (name === 'roster') renderRoster();
  if (name === 'history') renderHistory();
}

function updateGate() {
  const hasVault = !!localStorage.getItem(VAULT_KEY);
  $('gate-title').textContent = hasVault ? 'Unlock' : 'Create your vault';
  $('gate-help').textContent = hasVault
    ? 'Use your passkey to unlock the roster and score history stored on this device.'
    : 'Your roster and score history will be encrypted on this device with a passkey. There is no passphrase. If you lose access to this passkey, the data cannot be recovered.';
  $('gate-submit').textContent = hasVault ? 'Unlock with passkey' : 'Create passkey';
  $('guest-hint').textContent = 'Without a passkey, nothing is saved. The roster, history and options are lost when you reload or lock.';
}

$('guest-btn').addEventListener('click', () => {
  startGuest();
  $('nav').hidden = false;
  showView('roster');
});

$('gate-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const isNew = !localStorage.getItem(VAULT_KEY);
  const err = $('gate-error');
  err.textContent = '';
  if (!window.isSecureContext || !window.PublicKeyCredential) {
    err.textContent = 'Passkeys need this page to be opened over HTTPS (GitHub Pages) or localhost, in a browser that supports them.';
    return;
  }
  const btn = $('gate-submit');
  btn.disabled = true;
  btn.textContent = 'Waiting for passkey…';
  try {
    await unlockOrCreate();
    $('nav').hidden = false;
    // New vault: paste the roster first. Existing passkey: go straight to the quiz.
    showView(isNew ? 'roster' : 'quiz');
  } catch (ex) {
    err.textContent = ex.message;
  } finally {
    btn.disabled = false;
    updateGate();
  }
});

document.querySelectorAll('.nav-btn[data-view]').forEach((b) =>
  b.addEventListener('click', () => showView(b.dataset.view)));
$('lock-btn').addEventListener('click', lock);

updateGate();
showView('gate');
