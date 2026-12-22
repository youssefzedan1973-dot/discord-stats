// @description Personal stats: messages and replies per person and server, voice time per server, call and friend, mute time, games and who you played with. Only counts are saved, never message text.
// @version 1.1.2
// @author SPIDER 
// @permissions gateway discord http

const settings = phoenix.settings.define({
  messages: {
    type: "switch",
    title: "Count messages and replies",
    description: "Only numbers are saved, never the text of a message.",
    default: true,
  },
  voice: {
    type: "switch",
    title: "Track voice time",
    default: true,
  },
  games: {
    type: "switch",
    title: "Track games and music",
    description: "Needs Discord to show your current activity (Settings > Activity Privacy).",
    default: true,
  },
  lookups: {
    type: "switch",
    title: "Look up names",
    description: "A few Discord API requests, once per name, so the stats show names instead of ids.",
    default: true,
  },
  summary: {
    type: "button",
    title: "Show summary",
    onPress() {
      return showSummary();
    },
  },
  exportBtn: {
    type: "button",
    title: "Copy export for the dashboard",
    description: "Copies all stats as JSON. Paste it into the dashboard page.",
    onPress() {
      return exportData();
    },
  },
  info: {
    type: "button",
    title: "Show debug info",
    description: "Shows which events were seen and what is being tracked. Copies it.",
    onPress() {
      showDebug();
    },
  },
  reset: {
    type: "button",
    title: "Delete all stats",
    onPress() {
      return resetAll();
    },
  },
  about: {
    type: "notice",
    title: "Privacy",
    description:
      "Everything stays on this computer. Only counts and times are saved, never message text. People's names are saved so the stats can show them. If you are already in a voice channel when the plugin starts, counting begins at your next change (mute, unmute or move).",
  },
  headerDash: {
    type: "switch",
    title: "Header button: open the dashboard",
    description: "A chart button in the chat header that opens the stats dashboard in your browser.",
    default: true,
    onChange() {
      placeHeaderButtons();
    },
  },
  dashIcon: {
    type: "select",
    title: "Dashboard button icon",
    description: "Icons come from Discord itself. Pick the one that looks best.",
    options: [
      { value: "ic_mana_browser_link", label: "Web page with a link" },
      { value: "ic_mana_browser", label: "Web page" },
      { value: "ic_mana_grid_horizontal", label: "Grid" },
      { value: "ic_mana_widgets_plus", label: "Widgets" },
      { value: "ic_mana_collection", label: "Collection" },
      { value: "ic_mana_quests_missions", label: "Missions" },
      { value: "ic_mana_goal", label: "Goal" },
    ],
    default: "ic_mana_browser_link",
    onChange() {
      placeHeaderButtons();
    },
  },
  exportIcon: {
    type: "select",
    title: "Export button icon",
    options: [
      { value: "ic_mana_cloud_upload", label: "Cloud upload" },
      { value: "ic_mana_file_up", label: "File up" },
      { value: "ic_mana_send_message", label: "Send" },
      { value: "ic_mana_synchronize", label: "Sync" },
      { value: "ic_mana_receipt", label: "Receipt" },
    ],
    default: "ic_mana_receipt",
    onChange() {
      placeHeaderButtons();
    },
  },
  headerExport: {
    type: "switch",
    title: "Header button: copy the export",
    description: "An upload button in the chat header that copies your stats export, ready to paste into the dashboard.",
    default: true,
    onChange() {
      placeHeaderButtons();
    },
  },
});

// ---- helpers -----------------------------------------------------------------------------

function zeros(n) {
  return new Array(n).fill(0);
}
function inc(o, k, n) {
  o[k] = (o[k] || 0) + (n === undefined ? 1 : n);
}
function incT(o, k, dt) {
  o[k] = Math.round(((o[k] || 0) + dt) * 100) / 100;
}
function pad(n) {
  return n < 10 ? "0" + n : "" + n;
}
function dayKey(t) {
  const d = new Date(t);
  return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
}
function toast(text) {
  try {
    phoenix.ui.toast(text);
  } catch (err) {
    // ignore
  }
}

// Adds every number in `from` onto `into`: numbers add, arrays add per slot, objects recurse.
function merge(into, from) {
  for (const k in from) {
    const v = from[k];
    if (typeof v === "number") {
      into[k] = (into[k] || 0) + v;
    } else if (Array.isArray(v)) {
      const a = Array.isArray(into[k]) ? into[k] : (into[k] = []);
      for (let i = 0; i < v.length; i++) a[i] = (a[i] || 0) + (v[i] || 0);
    } else if (v && typeof v === "object") {
      merge(into[k] && typeof into[k] === "object" ? into[k] : (into[k] = {}), v);
    }
  }
  return into;
}

// ---- data: one stored object per day ------------------------------------------------------
// m: messages   dm {channel:[sent,received]}  gs {server:n}  gc {channel:n}  rp {user: replies I sent}
//               rr {user: replies to me}  men, chars, att, sent, h[24]
// v: voice      t total, g {server|dm: sec}, c {channel: sec}, w {user: sec together}, s {um, mu, df, sv},
//               h[24], n sessions, cam, str, snd
// p: games      {game: [sec in voice, sec outside]}   pw {game: {user: sec}}   mu {artist: sec}

function emptyDay() {
  return {
    m: { dm: {}, gs: {}, gc: {}, rp: {}, rr: {}, men: 0, chars: 0, att: 0, sent: 0, h: zeros(24) },
    v: { t: 0, g: {}, c: {}, w: {}, s: { um: 0, mu: 0, df: 0, sv: 0 }, h: zeros(24), n: 0, cam: 0, str: 0, snd: 0 },
    p: {},
    pw: {},
    mu: {},
  };
}

const days = {}; // day key -> day object, kept in memory once loaded
const dirty = new Set();
let namesDirty = false;
let metaDirty = false;

function loadDay(key) {
  let d = days[key];
  if (!d) {
    let saved = null;
    try {
      saved = phoenix.storage.get("d:" + key);
    } catch (err) {
      phoenix.log.warn("Could not read day " + key + ":", String(err));
    }
    d = emptyDay();
    if (saved && typeof saved === "object") merge(d, saved);
    days[key] = d;
  }
  return d;
}
function dayObj(key) {
  const d = loadDay(key);
  dirty.add(key);
  return d;
}

const cache = { u: {}, g: {}, c: {}, dm: {} }; // names, and DM channel -> people
let meta = { longest: null, first: null };

try {
  const names = phoenix.storage.get("names");
  if (names && typeof names === "object") for (const k of ["u", "g", "c", "dm"]) if (names[k]) cache[k] = names[k];
  const m = phoenix.storage.get("meta");
  if (m && typeof m === "object") meta = Object.assign(meta, m);
} catch (err) {
  phoenix.log.warn("Could not read saved names:", String(err));
}

function flush() {
  for (const k of dirty) {
    try {
      phoenix.storage.set("d:" + k, days[k]);
    } catch (err) {
      phoenix.log.warn("Could not save day " + k + ":", String(err));
    }
  }
  dirty.clear();
  try {
    if (namesDirty) phoenix.storage.set("names", cache);
    if (metaDirty) phoenix.storage.set("meta", meta);
    namesDirty = false;
    metaDirty = false;
  } catch (err) {
    phoenix.log.warn("Could not save names:", String(err));
  }
}

// ---- names -------------------------------------------------------------------------------

function setName(type, id, name) {
  if (!id || !name) return;
  if (cache[type][id] !== name) {
    cache[type][id] = name;
    namesDirty = true;
  }
}
function userName(u) {
  return u ? u.global_name || u.username || null : null;
}

const queue = [];
const queued = new Set();
let working = false;
let guildsLoaded = false;

function need(type, id) {
  if (!settings.lookups || !id || id === "dm") return;
  const key = type + ":" + id;
  if (cache[type][id] !== undefined || queued.has(key) || queue.length >= 400) return;
  queued.add(key);
  queue.push([type, id]);
  if (!working) work();
}

async function getJson(path) {
  const res = await phoenix.discord.get(path);
  if (res.status === 403 || res.status === 404) return { gone: true };
  if (!res.ok) throw new Error("status " + res.status);
  return { data: res.json() };
}

async function resolve(type, id) {
  if (type === "c") {
    const r = await getJson("/channels/" + id);
    if (r.gone) {
      cache.c[id] = null;
    } else {
      const ch = r.data;
      if (Array.isArray(ch.recipients) && ch.recipients.length) {
        cache.dm[id] = { t: ch.type, u: ch.recipients.map((x) => x.id) };
        for (const x of ch.recipients) setName("u", x.id, userName(x));
        setName("c", id, ch.name || ch.recipients.map(userName).filter(Boolean).join(", "));
      } else {
        cache.c[id] = ch.name || null;
      }
    }
  } else if (type === "u") {
    const r = await getJson("/users/" + id);
    cache.u[id] = r.gone ? null : userName(r.data);
  } else if (type === "g") {
    if (!guildsLoaded) {
      guildsLoaded = true;
      const r = await getJson("/users/@me/guilds");
      if (!r.gone && Array.isArray(r.data)) for (const g of r.data) setName("g", g.id, g.name);
    }
    if (cache.g[id] === undefined) cache.g[id] = null;
  }
  namesDirty = true;
}

async function work() {
  working = true;
  try {
    while (queue.length && alive) {
      const [type, id] = queue.shift();
      try {
        await resolve(type, id);
      } catch (err) {
        phoenix.log.warn("Name lookup failed for " + type + " " + id + ":", String(err));
      }
      await phoenix.sleep(250);
    }
  } finally {
    working = false;
  }
}

// ---- state -------------------------------------------------------------------------------

let alive = true;
let me = null;
let last = Date.now(); // last time time was accounted
let mine = null; // my voice state: { guild, channel, key, sm, sd, ms, ds, cam, str }
let sessStart = 0;
let activeGames = []; // names of games I am playing now
let artist = null; // Spotify artist I am listening to now
const members = new Map(); // "guild|dm:channel" -> Set of user ids in that voice channel
const where = new Map(); // "guild|dm:user" -> channel key they are in

async function loadMe() {
  try {
    const user = await phoenix.discord.me();
    if (user) {
      me = user.id;
      setName("u", me, userName(user));
    }
  } catch (err) {
    phoenix.log.warn("Could not read own user id:", String(err));
  }
}
if (typeof phoenix.onAccountSwitch === "function") {
  phoenix.onAccountSwitch((id) => {
    account();
    me = id;
    mine = null;
    activeGames = [];
    members.clear();
    where.clear();
  });
}
loadMe();

// Adds the time since the last call to the right buckets. Called before any change of state.
function account(now) {
  now = now || Date.now();
  const dt = Math.round(((now - last) / 1000) * 100) / 100;
  last = now;
  if (dt <= 0 || dt > 120) return; // a gap (sleep, standby), not time spent
  const mid = now - dt * 500;
  const inVoice = settings.voice && mine;
  const playing = settings.games && activeGames.length;
  const listening = settings.games && artist;
  if (!inVoice && !playing && !listening) return;

  const d = dayObj(dayKey(mid));
  const mates = [];
  if (mine) {
    const set = members.get(mine.key);
    if (set) for (const u of set) if (u !== me) mates.push(u);
  }

  if (inVoice) {
    const v = d.v;
    incT(v, "t", dt);
    incT(v.g, mine.guild || "dm", dt);
    incT(v.c, mine.channel, dt);
    incT(v.s, mine.ds || mine.sd ? "df" : mine.ms || mine.sm ? "mu" : "um", dt);
    if (mine.ms || mine.ds) incT(v.s, "sv", dt);
    if (mine.cam) incT(v, "cam", dt);
    if (mine.str) incT(v, "str", dt);
    const h = new Date(mid).getHours();
    v.h[h] = Math.round((v.h[h] + dt) * 100) / 100;
    for (const u of mates) {
      incT(v.w, u, dt);
      need("u", u);
    }
    need("c", mine.channel);
    if (mine.guild) need("g", mine.guild);
  }
  if (playing) {
    for (const g of activeGames) {
      const e = d.p[g] || (d.p[g] = [0, 0]);
      const i = inVoice ? 0 : 1;
      e[i] = Math.round((e[i] + dt) * 100) / 100;
      if (inVoice) {
        const w = d.pw[g] || (d.pw[g] = {});
        for (const u of mates) incT(w, u, dt);
      }
    }
  }
  if (listening) incT(d.mu, artist, dt);
}

// ---- messages ----------------------------------------------------------------------------

function onMessage(p) {
  if (!settings.messages || !p || !p.author || !me) return;
  const mineMsg = p.author.id === me;
  const guild = p.guild_id || null;
  const ref = p.referenced_message && p.referenced_message.author ? p.referenced_message.author : null;
  const mentionsMe = Array.isArray(p.mentions) && p.mentions.some((u) => u && u.id === me);

  // In servers only my own messages, replies to me and mentions of me matter.
  if (guild && !mineMsg && !(ref && ref.id === me) && !mentionsMe) return;

  const d = dayObj(dayKey(Date.now()));
  if (!meta.first) {
    meta.first = dayKey(Date.now());
    metaDirty = true;
  }
  if (!mineMsg) setName("u", p.author.id, userName(p.author));

  if (!guild) {
    const e = d.m.dm[p.channel_id] || (d.m.dm[p.channel_id] = [0, 0]);
    e[mineMsg ? 0 : 1]++;
    if (!mineMsg && p.channel_type === 1 && !cache.dm[p.channel_id]) {
      cache.dm[p.channel_id] = { t: 1, u: [p.author.id] };
      setName("c", p.channel_id, userName(p.author));
      namesDirty = true;
    }
    need("c", p.channel_id);
  } else if (mineMsg) {
    inc(d.m.gs, guild);
    inc(d.m.gc, p.channel_id);
    need("g", guild);
    need("c", p.channel_id);
  }

  if (mineMsg) {
    d.m.sent++;
    d.m.chars += typeof p.content === "string" ? p.content.length : 0;
    d.m.att += Array.isArray(p.attachments) ? p.attachments.length : 0;
    d.m.h[new Date().getHours()]++;
    if (ref && ref.id !== me) {
      inc(d.m.rp, ref.id);
      setName("u", ref.id, userName(ref));
    }
  } else {
    if (ref && ref.id === me) inc(d.m.rr, p.author.id);
    if (mentionsMe) d.m.men++;
  }
}

// ---- voice -------------------------------------------------------------------------------

function setVoice(guild, user, channel) {
  const scope = guild || "dm";
  const key = scope + ":" + user;
  const prev = where.get(key);
  if (prev) {
    const set = members.get(prev);
    if (set) {
      set.delete(user);
      if (!set.size) members.delete(prev);
    }
  }
  if (channel) {
    const ck = scope + ":" + channel;
    where.set(key, ck);
    let set = members.get(ck);
    if (!set) members.set(ck, (set = new Set()));
    set.add(user);
  } else {
    where.delete(key);
  }
}

function endSession(now) {
  if (!sessStart) return;
  const sec = Math.round((now - sessStart) / 1000);
  if (mine && sec > ((meta.longest && meta.longest.sec) || 0)) {
    meta.longest = { sec, g: mine.guild, c: mine.channel, t: sessStart };
    metaDirty = true;
  }
  sessStart = 0;
}

function onVoiceState(p) {
  if (!p || !p.user_id) return;
  account();
  const guild = p.guild_id || null;
  const u = p.member && p.member.user;
  if (u) setName("u", u.id, userName(u));
  setVoice(guild, p.user_id, p.channel_id || null);
  if (p.user_id !== me) return;

  const now = Date.now();
  if (!p.channel_id) {
    endSession(now);
    mine = null;
    return;
  }
  const key = (guild || "dm") + ":" + p.channel_id;
  if (!mine || mine.key !== key) {
    endSession(now);
    sessStart = now;
    if (settings.voice) {
      dayObj(dayKey(now)).v.n++;
      if (!meta.first) {
        meta.first = dayKey(now);
        metaDirty = true;
      }
    }
  }
  mine = {
    guild,
    channel: p.channel_id,
    key,
    sm: !!p.self_mute,
    sd: !!p.self_deaf,
    ms: !!p.mute,
    ds: !!p.deaf,
    cam: !!p.self_video,
    str: !!p.self_stream,
  };
}

function seedVoice(guild, s) {
  if (s && s.user_id) setVoice(guild || s.guild_id || null, s.user_id, s.channel_id || null);
}

function onBatch(p) {
  const list = Array.isArray(p) ? p : p && (p.voice_states || p.states || p.updates || p.events);
  if (Array.isArray(list)) {
    const g = !Array.isArray(p) && p ? p.guild_id : undefined;
    for (const s of list) onVoiceState(g && s && !s.guild_id ? Object.assign({}, s, { guild_id: g }) : s);
  } else if (p && p.user_id) {
    onVoiceState(p);
  }
}

function onGuild(p) {
  if (!p || !p.id) return;
  setName("g", p.id, p.name);
  if (Array.isArray(p.voice_states)) for (const s of p.voice_states) seedVoice(p.id, s);
}

function onEffect(p) {
  if (!settings.voice || !p || p.user_id !== me || !p.sound_id) return;
  dayObj(dayKey(Date.now())).v.snd++;
}

// ---- games and music ---------------------------------------------------------------------

const presenceSeen = {}; // event name -> how many times
const presenceShape = {}; // event name -> keys of the last payload

function setActivities(list) {
  account();
  const games = [];
  let art = null;
  for (const a of list) {
    if (!a || typeof a !== "object") continue;
    if (a.type === 0 && a.name) games.push(String(a.name));
    else if (a.type === 2 && a.name === "Spotify" && a.state) art = String(a.state).split(";")[0].trim();
  }
  activeGames = Array.from(new Set(games));
  artist = art;
}

function onPresence(name, p) {
  presenceSeen[name] = (presenceSeen[name] || 0) + 1;
  try {
    presenceShape[name] = Array.isArray(p) ? "array(" + p.length + ")" : Object.keys(p || {}).join(",");
  } catch (err) {
    // ignore
  }
  if (!me) return;
  let acts = null;
  if (Array.isArray(p)) {
    // a list of my sessions, one per device
    acts = [];
    for (const s of p) if (s && Array.isArray(s.activities)) acts.push(...s.activities);
  } else if (p && p.user && p.user.id === me && Array.isArray(p.activities)) {
    acts = p.activities;
  } else if (p && Array.isArray(p.sessions)) {
    acts = [];
    for (const s of p.sessions) if (s && Array.isArray(s.activities)) acts.push(...s.activities);
  }
  if (acts) setActivities(acts);
}

// ---- wiring ------------------------------------------------------------------------------

const listening = [];
function listen(name, fn) {
  let sig = null;
  try {
    sig = phoenix.gateway[name];
  } catch (err) {
    // ignore
  }
  if (!sig) return false;
  phoenix.on(sig, (p) => {
    try {
      fn(p);
    } catch (err) {
      phoenix.log.warn(name + " handler failed:", String(err));
    }
  });
  listening.push(name);
  return true;
}

listen("messageCreate", onMessage);
listen("voiceStateUpdate", onVoiceState);
listen("voiceStateUpdateBatch", onBatch);
listen("voiceChannelEffectSend", onEffect);
listen("guildCreate", onGuild);
listen("ready", (p) => {
  if (p && p.user && p.user.id) me = p.user.id;
});

const presenceNames = new Set(["presenceUpdate", "sessionsReplace", "presencesReplace"]);
try {
  for (const k in phoenix.gateway) if (/presence|session|activit/i.test(k)) presenceNames.add(k);
} catch (err) {
  // ignore
}
for (const n of presenceNames) listen(n, (p) => onPresence(n, p));

(async () => {
  while (alive) {
    try {
      await phoenix.sleep(30000);
    } catch (err) {
      return;
    }
    account();
    flush();
  }
})();

// ---- header buttons ----------------------------------------------------------------------

const DASHBOARD_URL = "https://youssefzedan1973-dot.github.io/discord-stats/DiscordStatsDashboard.html";
let headerBtns = [];

function openDashboard() {
  try {
    phoenix.ui.openUrl(DASHBOARD_URL);
    toast("Dashboard opened. Use the export button, then paste into it.");
  } catch (err) {
    phoenix.log.warn("Could not open the dashboard:", String(err));
    try {
      phoenix.ui.copy(DASHBOARD_URL);
      toast("Could not open the browser. Link copied: " + DASHBOARD_URL);
    } catch (e2) {
      toast("Could not open the dashboard");
    }
  }
}

function clearHeaderButtons() {
  for (const b of headerBtns) {
    try {
      b();
    } catch (err) {
      // ignore
    }
  }
  headerBtns = [];
}

function placeHeaderButtons() {
  clearHeaderButtons();
  if (typeof phoenix.ui.addHeaderButton !== "function") return;
  const defs = [
    [settings.headerDash, "res://" + (settings.dashIcon || "ic_mana_browser_link"), "Open stats dashboard", () => openDashboard()],
    [settings.headerExport, "res://" + (settings.exportIcon || "ic_mana_receipt"), "Copy stats export for the dashboard", () => exportData()],
  ];
  for (const [on, icon, label, run] of defs) {
    if (!on) continue;
    try {
      headerBtns.push(phoenix.ui.addHeaderButton({ icon, label, onPress: run }));
    } catch (err) {
      phoenix.log.warn("Could not add a header button:", String(err));
    }
  }
}
placeHeaderButtons();

phoenix.onUnload(() => {
  alive = false;
  clearHeaderButtons();
  account();
  endSession(Date.now());
  flush();
});

// ---- reading it back ---------------------------------------------------------------------

function allDayKeys() {
  const keys = [];
  try {
    for (const k of phoenix.storage.keys()) if (k.indexOf("d:") === 0) keys.push(k.slice(2));
  } catch (err) {
    // ignore
  }
  for (const k in days) if (keys.indexOf(k) < 0) keys.push(k);
  return keys.sort();
}

function totalFor(keys) {
  const out = emptyDay();
  for (const k of keys) merge(out, loadDay(k));
  return out;
}

function fmt(sec) {
  sec = Math.round(sec || 0);
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (h) return h + "h " + m + "m";
  if (m) return m + "m";
  return sec + "s";
}

function top(obj, n) {
  return Object.keys(obj)
    .map((k) => [k, Array.isArray(obj[k]) ? obj[k][0] + obj[k][1] : obj[k]])
    .filter((e) => e[1] > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, n);
}

function nm(type, id) {
  if (id === "dm") return "Calls and DMs";
  return cache[type][id] || type.toUpperCase() + " " + id;
}

function block(title, t) {
  const dmSent = Object.values(t.m.dm).reduce((s, e) => s + e[0], 0);
  const dmGot = Object.values(t.m.dm).reduce((s, e) => s + e[1], 0);
  const lines = [title];
  lines.push("  Messages sent: " + t.m.sent + " (DMs " + dmSent + ", servers " + (t.m.sent - dmSent) + "), received in DMs: " + dmGot);
  lines.push("  Voice: " + fmt(t.v.t) + " in " + t.v.n + " sessions, mic open " + fmt(t.v.s.um) + ", muted " + fmt(t.v.s.mu) + ", deafened " + fmt(t.v.s.df));
  const buddies = top(t.v.w, 3).map((e) => nm("u", e[0]) + " " + fmt(e[1]));
  if (buddies.length) lines.push("  Most voice time with: " + buddies.join(", "));
  const vs = top(t.v.g, 3).map((e) => nm("g", e[0]) + " " + fmt(e[1]));
  if (vs.length) lines.push("  Voice servers: " + vs.join(", "));
  const cs = top(t.m.gs, 3).map((e) => nm("g", e[0]) + " " + e[1]);
  if (cs.length) lines.push("  Chat servers: " + cs.join(", "));
  const gs = top(t.p, 3).map((e) => e[0] + " " + fmt(e[1]));
  if (gs.length) lines.push("  Games: " + gs.join(", "));
  return lines.join("\n");
}

async function showSummary() {
  account();
  flush();
  const keys = allDayKeys();
  const text = [
    block("Today", totalFor(keys.slice(-1).filter((k) => k === dayKey(Date.now())))),
    block("Last 7 days", totalFor(keys.filter((k) => k >= dayKey(Date.now() - 6 * 86400000)))),
    block("All time" + (meta.first ? " (since " + meta.first + ")" : ""), totalFor(keys)),
    meta.longest ? "Longest voice session: " + fmt(meta.longest.sec) + " in " + nm("c", meta.longest.c) : "",
    "",
    "For charts and per-person details, use Copy export for the dashboard.",
  ]
    .filter((s) => s !== "")
    .join("\n\n");
  try {
    const choice = await phoenix.ui.showSheet({ title: "Your Discord stats", text, options: ["Copy export for the dashboard"] });
    if (choice === 0) await exportData();
  } catch (err) {
    phoenix.log.warn("showSheet failed:", String(err));
    try {
      phoenix.ui.copy(text);
      toast("Summary copied");
    } catch (e2) {
      // ignore
    }
  }
}

function buildExport() {
  account();
  flush();
  const out = { app: "discord-stats", v: 1, exported: Date.now(), me: { id: me, name: me ? cache.u[me] || null : null }, days: {}, names: cache, meta };
  for (const k of allDayKeys()) out.days[k] = loadDay(k);
  return out;
}

async function exportData() {
  const start = Date.now();
  while ((queue.length || working) && Date.now() - start < 4000) await phoenix.sleep(100); // let names finish
  const data = buildExport();
  const json = JSON.stringify(data);
  try {
    phoenix.ui.copy(json);
    toast("Stats copied (" + Math.round(json.length / 1024) + " KB). Paste it into the dashboard.");
  } catch (err) {
    phoenix.log.warn("Could not copy the export:", String(err));
  }
}

async function resetAll() {
  let choice = -1;
  try {
    choice = await phoenix.ui.choose({
      title: "Delete all stats?",
      message: "This deletes every day of saved stats and cannot be undone.",
      options: ["Delete", "Cancel"],
    });
  } catch (err) {
    toast("Could not show a confirmation, nothing was deleted");
    return;
  }
  if (choice !== 0) return;
  try {
    for (const k of phoenix.storage.keys()) if (k.indexOf("d:") === 0 || k === "names" || k === "meta") phoenix.storage.delete(k);
  } catch (err) {
    phoenix.log.warn("Reset failed:", String(err));
  }
  for (const k in days) delete days[k];
  dirty.clear();
  for (const k of ["u", "g", "c", "dm"]) cache[k] = {};
  meta = { longest: null, first: null };
  toast("All stats deleted");
}

function showDebug() {
  account();
  const set = mine ? members.get(mine.key) : null;
  const lines = [
    "Listening to: " + (listening.join(", ") || "nothing"),
    "Me: " + (me || "unknown"),
    "In voice: " + (mine ? (mine.guild || "dm") + ":" + mine.channel + ", " + (set ? set.size - 1 : 0) + " others here" : "no (counting starts at your next voice change)"),
    "Games now: " + (activeGames.join(", ") || "none") + (artist ? ", listening to " + artist : ""),
    "Presence events seen: " + (Object.keys(presenceSeen).map((k) => k + " x" + presenceSeen[k] + " [" + presenceShape[k] + "]").join("; ") || "none yet (games can't be tracked until one arrives)"),
    "Days saved: " + allDayKeys().length + ", names known: " + Object.keys(cache.u).length + " users, " + Object.keys(cache.g).length + " servers, " + Object.keys(cache.c).length + " channels",
    "Name lookups waiting: " + queue.length,
  ];
  const text = lines.join("\n");
  phoenix.log.info(text);
  try {
    phoenix.ui.copy(text);
  } catch (err) {
    // ignore
  }
  phoenix.ui.notify({ title: "Stats debug (copied)", body: text, durationMs: 0 });
}
