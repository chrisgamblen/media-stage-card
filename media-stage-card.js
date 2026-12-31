/*
 * media-stage-card
 * One card for a TV + amplifier + streamer setup: what's on, amp volume and input,
 * TV inputs, channel shortcuts, streamer apps and a d-pad.
 * Uses only Home Assistant theme variables.
 */
const VERSION = "0.8.0";
// media_player feature bits
const F_PAUSE = 1, F_PREV = 16, F_NEXT = 32, F_ON = 128, F_OFF = 256, F_PLAY = 16384;
const supports = (st, bit) => ((st?.attributes?.supported_features || 0) & bit) !== 0;

const esc = (v) =>
  String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const lc = (v) => String(v ?? "").toLowerCase();
const isOn = (st) => !!st && !["off", "unavailable", "unknown", "standby"].includes(st.state);
const reduceMotion = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
// Android TV system screens: shown as a slim row with the home screen's logo.
const SYSTEM = [
  ["tvlauncher", "Home screen"], ["backdrop", "Screensaver"], ["vending", "Play Store"],
  ["tv.settings", "Settings"], ["katniss", "Assistant"], ["systemui", "Shield"], ["remote.service", "Shield"],
];
const isActive = (st) => !!st && ["playing", "paused", "buffering"].includes(st.state);
const fmtTime = (s) => {
  if (!isFinite(s) || s < 0) return "";
  s = Math.floor(s);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}` : `${m}:${String(sec).padStart(2, "0")}`;
};
const fmtClock = (d, hass) => {
  const tf = hass?.locale?.time_format;
  const opts = { hour: "2-digit", minute: "2-digit" };
  if (tf === "24") opts.hour12 = false;
  if (tf === "12") opts.hour12 = true;
  return d.toLocaleTimeString(hass?.locale?.language || [], opts);
};

/* Live position of a media_player, in seconds. */
function position(st) {
  const a = st?.attributes || {};
  if (a.media_position == null) return null;
  let p = Number(a.media_position);
  if (st.state === "playing" && a.media_position_updated_at) {
    p += (Date.now() - new Date(a.media_position_updated_at).getTime()) / 1000;
  }
  return a.media_duration ? Math.min(p, Number(a.media_duration)) : p;
}

class MediaStageCard extends HTMLElement {
  static getStubConfig() {
    return { tv: { entity: "media_player.tv" } };
  }

  setConfig(config) {
    if (!config?.tv?.entity && !config?.shield?.entity) throw new Error("tv.entity or shield.entity is required");
    this._config = {
      name: "Living room",
      inputs: [],
      channels: [],
      channel_columns: 4,
      app_columns: 5,
      ...config,
    };
    this._dpad = false;
    this._sig = null;
    this._slots = null;
    this._fbs = {};
    if (!this.shadowRoot) {
      this.attachShadow({ mode: "open" });
      this.shadowRoot.addEventListener("click", (e) => this._onClick(e));
      this.shadowRoot.addEventListener("input", (e) => this._onSlide(e, false));
      this.shadowRoot.addEventListener("change", (e) => this._onSlide(e, true));
      // Volume by touch or mouse: only a sideways drag that starts on the thumb changes it.
      this.shadowRoot.addEventListener("pointerdown", (e) => this._volDown(e));
      this.shadowRoot.addEventListener("pointermove", (e) => this._volMove(e));
      this.shadowRoot.addEventListener("pointerup", (e) => this._volUp(e, true));
      this.shadowRoot.addEventListener("pointercancel", (e) => this._volUp(e, false));
    }
    if (this._hass) this._render(true);
  }

  set hass(hass) {
    this._hass = hass;
    this._render(false);
  }

  getCardSize() {
    return 7;
  }

  connectedCallback() {
    this._timer = setInterval(() => this._tick(), 1000);
    (MediaStageCard._all ||= new Set()).add(this);
  }

  disconnectedCallback() {
    clearInterval(this._timer);
    MediaStageCard._all?.delete(this);
  }

  /* ---------- state ---------- */

  _st(id) {
    return id ? this._hass?.states[id] : undefined;
  }

  _model() {
    const c = this._config;
    // No `tv` block (a TV HA can't see): the card is a Shield card, and the Shield stands in for the TV.
    const tv = c.tv ? this._st(c.tv.entity) : undefined;
    const amp = c.amp ? this._st(c.amp.entity) : undefined;
    const music = c.music ? this._st(c.music.entity) : undefined;
    const shield = c.shield ? this._st(c.shield.entity) : undefined;
    const tvOn = c.tv ? isOn(tv) : isOn(shield);

    // Amp input: the entity's source attribute if it reports one, else a guess from the music zone.
    let ampSource = amp?.attributes?.source;
    let ampSourceAssumed = false;
    if (!ampSource && c.music?.amp_source) {
      ampSourceAssumed = true;
      ampSource = isActive(music) && music.state === "playing" && !tvOn ? c.music.amp_source : c.amp?.tv_source;
    }
    const onMusic = !!c.music && ampSource && lc(ampSource) === lc(c.music.amp_source);

    // Which TV input is live.
    let input = null;
    if (tvOn && c.tv) {
      input = c.inputs.find((i) => this._inputMatches(i, tv)) || null;
      const src = lc(tv.attributes.source);
      // Some TVs (Samsung's older models) never report their source: then an awake Shield means we're on it.
      if (!input && !src && !tv.attributes.media_channel && isOn(shield)) input = c.inputs.find((i) => i.panel === "shield") || null;
      if (!input && (tv.attributes.media_channel || tv.attributes.media_content_type === "channel" || !src)) {
        input = c.inputs.find((i) => i.tuner) || null;
      }
    }

    let mode = "off";
    if (onMusic && (isActive(music) || !tvOn)) mode = "music";
    else if (tvOn && (!c.tv || input?.panel === "shield")) mode = "shield";
    else if (tvOn && input?.tuner) mode = "tuner";
    else if (tvOn) mode = "input";

    // Shield: running app + whatever media entity is active.
    // shieldMedia: an entity with a title to show. shieldPlay: one that at least knows play/pause
    // (the ADB media-session sensor for Prime reports state but no title).
    let app = null, shieldMedia = null, shieldPlay = null;
    if (c.shield && isOn(shield)) {
      const a = shield.attributes;
      const hay = lc(`${a.app_id || ""} ${a.app_name || ""}`);
      app = (c.shield.apps || []).find((x) => x.match && hay.includes(lc(x.match))) || null;
      // System screens (home, settings, Play Store...) and apps the card doesn't know get a slim row.
      const sys = SYSTEM.find(([id]) => hay.includes(id));
      if (sys) {
        const home = (c.shield.apps || []).find((x) => x.match && lc(x.match).includes("launcher"));
        app = { name: sys[1], icon: home?.icon, system: true, ...(app && /launcher/.test(lc(app.match)) ? { name: app.name || sys[1] } : {}) };
      } else if (!app && (a.app_name || a.app_id)) {
        const id = String(a.app_id || a.app_name).split(".");
        const word = id.length > 2 ? id[1] : id[id.length - 1];
        app = { name: word.charAt(0).toUpperCase() + word.slice(1), system: true };
      }
      for (const id of c.shield.media || []) {
        const m = this._st(id);
        if (!isActive(m)) continue;
        // A source that names its app (the media-session sensor) only counts for that app.
        if (m.attributes.app_id && m.attributes.app_id !== a.app_id) continue;
        if (m.attributes.media_title) { shieldMedia = m; break; }
        shieldPlay = shieldPlay || m;
      }
      if (!shieldMedia && a.media_title) shieldMedia = shield;
      shieldPlay = shieldMedia || shieldPlay;
    }

    // Just a player (Plex on an iPad): no TV and no remote, so only offer what the player itself can do.
    const player = !c.tv && !c.shield?.remote;
    return { player, tv, tvOn, amp, ampOn: isOn(amp), ampSource, ampSourceAssumed, music, shield, shieldOn: isOn(shield), input, mode, app, shieldMedia, shieldPlay };
  }

  /* The Bravia selects "HDMI 3" but reports the CEC name ("SHIELD") once it's there,
     so an input matches its source, any `match` names, a source that starts with it
     ("HDMI 3 (eARC/ARC)"), or the HDMI port in media_content_id (extInput:cec?port=3). */
  _inputMatches(i, tv) {
    const a = tv.attributes;
    const src = lc(a.source);
    const names = [i.source, ...[].concat(i.match || [])].filter(Boolean).map(lc);
    if (!names.length) return false;
    if (src && names.some((n) => src === n || src.startsWith(`${n} `))) return true;
    const port = /port=(\d+)/.exec(a.media_content_id || "")?.[1];
    return !!port && names.some((n) => n === `hdmi ${port}`);
  }

  _signature(m) {
    // Position ticks are drawn by _tick, so they shouldn't force a full re-render (it would restart the marquee).
    const pick = (st) => {
      if (!st) return null;
      const { media_position, media_position_updated_at, ...rest } = st.attributes;
      return [st.state, JSON.stringify(rest)];
    };
    return JSON.stringify([
      pick(m.tv), pick(m.amp), pick(m.music), pick(m.shield), m.shieldPlay?.entity_id && pick(m.shieldPlay), this._dpad,
    ]);
  }

  /* ---------- render ---------- */

  _render(force) {
    if (!this._config || !this._hass || !this.shadowRoot) return;
    if (this._dragging) return;
    const m = this._model();
    const sig = this._signature(m);
    if (!force && sig === this._sig) return;
    this._sig = sig;
    this._m = m;
    const parts = [this._hero(m), this._ampRow(m), this._inputs(m), this._panel(m)];
    const root = this.shadowRoot;
    if (!this._slots) {
      root.innerHTML = `<style>${STYLE}</style><ha-card>${parts.map(() => `<div class="slot"></div>`).join("")}</ha-card>`;
      this._card = root.querySelector("ha-card");
      this._slots = [...root.querySelectorAll(".slot")].map((el) => ({ el, html: null }));
    }
    // Only the sections that changed are redrawn, so the rest of the card doesn't flicker or restart.
    const card = this._card;
    const from = this._slots.some((x) => x.html !== null) ? card.getBoundingClientRect().height : 0;
    let heroChanged = false;
    parts.forEach((html, n) => {
      const slot = this._slots[n];
      if (slot.html === html) return;
      slot.html = html;
      slot.el.innerHTML = html;
      if (n === 0) heroChanged = true;
    });
    this._resize(from);
    this._applyFb();
    this._tick();
    if (heroChanged && this._config.marquee !== false) requestAnimationFrame(() => this._marquee());
  }

  /* A card that grows or shrinks glides to its new height in 0.2s instead of jumping. */
  _resize(from) {
    const card = this._card;
    if (!from || !card.isConnected || reduceMotion()) return;
    card.style.height = "";
    const to = card.getBoundingClientRect().height;
    if (Math.abs(to - from) < 1) return;
    card.style.transition = "none";
    card.style.height = `${from}px`;
    card.getBoundingClientRect();
    card.style.transition = "height .2s cubic-bezier(.2,.8,.2,1)";
    card.style.height = `${to}px`;
    clearTimeout(this._resizeT);
    this._resizeT = setTimeout(() => {
      card.style.height = "";
      card.style.transition = "";
    }, 220);
  }

  /* Tap feedback: a button lights once Home Assistant accepts its command and fades out;
     a refused command flashes red. It stays lit until the device reports a change (max 5s). */
  _feedback(act, result) {
    if (!result || typeof result.then !== "function") return;
    result.then(
      () => this._flash(act, "ok", /^(key|prev|next|shield-home|channel|guide)/.test(act) ? 300 : 5000),
      () => this._flash(act, "err", 1600)
    );
  }

  _flash(act, kind, ms) {
    this._fbs[act] = { kind, until: Date.now() + ms, sig: this._sig };
    this._applyFb();
    setTimeout(() => this._applyFb(), ms + 20);
  }

  _applyFb() {
    const root = this.shadowRoot;
    if (!root) return;
    const now = Date.now();
    root.querySelectorAll(".fb-ok,.fb-err").forEach((el) => el.classList.remove("fb-ok", "fb-err"));
    for (const [act, f] of Object.entries(this._fbs)) {
      // A "working" light ends when the device reports a change; an error always runs its time.
      if (now >= f.until || (f.kind === "ok" && f.sig !== this._sig)) {
        delete this._fbs[act];
        continue;
      }
      root.querySelectorAll(`[data-act="${CSS.escape(act)}"]`).forEach((el) => el.classList.add(`fb-${f.kind}`));
    }
  }

  /* Titles that don't fit drift gently to the end, pause, and drift back. */
  _marquee() {
    this.shadowRoot.querySelectorAll(".hero .sum").forEach((el) => {
      const dist = el.firstElementChild.scrollHeight - el.clientHeight;
      el.classList.toggle("scroll", dist > 2);
      if (dist > 2) {
        el.style.setProperty("--sum-dist", `-${dist + 4}px`);
        el.style.setProperty("--sum-time", `${Math.max(12, 8 + dist / 4)}s`);
      }
    });
    this.shadowRoot.querySelectorAll(".hero .title").forEach((el) => {
      if (!el.firstElementChild?.classList.contains("mq")) el.innerHTML = `<span class="mq">${el.innerHTML}</span>`;
      const span = el.firstElementChild;
      const dist = span.scrollWidth - el.clientWidth;
      el.classList.toggle("scroll", dist > 2);
      if (dist > 2) {
        el.style.setProperty("--mq-dist", `-${dist + 8}px`);
        el.style.setProperty("--mq-time", `${Math.max(8, 6 + dist / 18)}s`);
      }
    });
  }

  _icon(icon, cls = "") {
    return `<ha-icon class="${cls}" icon="${esc(icon)}"></ha-icon>`;
  }

  _btn(act, icon, extra = "", label = "") {
    return `<button class="ibtn ${extra}" data-act="${act}" aria-label="${esc(label || act)}">${this._icon(icon)}</button>`;
  }

  _art(url, cls, fallbackIcon) {
    return url
      ? `<div class="${cls}" style="background-image:url('${esc(url)}')"></div>`
      : `<div class="${cls} ph">${this._icon(fallbackIcon)}</div>`;
  }

  /* App icons: single-colour (white) ones are tinted with the theme's text colour; colour icons are
     shown as they are. With fit set ([max width, height]), the logo is cropped to what's actually drawn,
     so its left edge lines up with the text above whatever padding the PNG has. */
  _logo(url, cls, fit) {
    const info = this._iconInfo(url);
    const prop = info.mono ? "--ico" : "background-image";
    let style = `${prop}:url('${esc(url)}')`;
    if (fit && info.box) {
      const [bx, by, bw, bh] = info.box;
      const ratio = (bw * info.aspect) / bh;
      const h = Math.min(fit[1], fit[0] / ratio), w = h * ratio;
      const pos = (o, sz) => (sz >= 1 ? 0 : (o / (1 - sz)) * 100);
      style += `;width:${w.toFixed(1)}px;height:${h.toFixed(1)}px;--isz:${(100 / bw).toFixed(2)}% ${(100 / bh).toFixed(2)}%;--ipos:${pos(bx, bw).toFixed(2)}% ${pos(by, bh).toFixed(2)}%`;
      cls += " fit";
    }
    return `<span class="${cls} ${info.mono ? "mask" : "img"}" style="${style}"></span>`;
  }

  _iconInfo(url) {
    const cache = (MediaStageCard._icons ||= {});
    if (cache[url]) return cache[url];
    cache[url] = { mono: false };
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      const info = { mono: false, aspect: img.naturalWidth / img.naturalHeight };
      try {
        const w = 80, h = Math.max(1, Math.round((80 * img.naturalHeight) / img.naturalWidth));
        const cv = document.createElement("canvas");
        cv.width = w; cv.height = h;
        const cx = cv.getContext("2d");
        cx.drawImage(img, 0, 0, w, h);
        const d = cx.getImageData(0, 0, w, h).data;
        let seen = 0, clear = 0, colour = 0, x0 = w, y0 = h, x1 = -1, y1 = -1;
        for (let i = 0; i < d.length; i += 4) {
          if (d[i + 3] < 128) { clear++; continue; }
          seen++;
          const px = (i / 4) % w, py = Math.floor(i / 4 / w);
          if (px < x0) x0 = px; if (px > x1) x1 = px; if (py < y0) y0 = py; if (py > y1) y1 = py;
          const mx = Math.max(d[i], d[i + 1], d[i + 2]), mn = Math.min(d[i], d[i + 1], d[i + 2]);
          if (mx - mn > 40 || mx < 160) colour++;
        }
        // White shapes on a transparent background: tint them.
        info.mono = seen > 0 && clear > 0 && colour / seen < 0.05;
        if (seen) {
          // One sample of slack each side, so anti-aliased edges aren't clipped.
          x0 = Math.max(0, x0 - 1); y0 = Math.max(0, y0 - 1); x1 = Math.min(w - 1, x1 + 1); y1 = Math.min(h - 1, y1 + 1);
          info.box = [x0 / w, y0 / h, (x1 - x0 + 1) / w, (y1 - y0 + 1) / h];
        }
      } catch (e) {
        // Another origin without CORS: show the image as it is.
      }
      cache[url] = info;
      MediaStageCard._all?.forEach((c) => c._render(true));
    };
    img.src = url;
    return cache[url];
  }

  _progress(st, showTimes = true) {
    const a = st?.attributes || {};
    if (!a.media_duration) return "";
    return `<div class="prog" data-prog="${esc(st.entity_id)}"><i></i></div>${
      showTimes ? `<div class="times"><span data-pos></span><span data-dur></span></div>` : ""
    }`;
  }

  /* Info can come from one entity and control from another: Plezy only reports what's
     playing, so its buttons go to the Shield (Android TV Remote sends media keys). */
  _transport(st, fallback) {
    const playing = st?.state === "playing";
    const pick = (bit) => (supports(st, bit) ? st.entity_id : fallback || st?.entity_id);
    const pp = supports(st, F_PAUSE) || supports(st, F_PLAY) ? st.entity_id : fallback || st?.entity_id;
    return `<div class="transport">
      ${this._btn(`prev:${pick(F_PREV)}`, "mdi:skip-previous", "", "Previous")}
      <button class="ibtn play" data-act="playpause:${esc(pp)}" aria-label="Play or pause">${this._icon(playing ? "mdi:pause" : "mdi:play")}</button>
      ${this._btn(`next:${pick(F_NEXT)}`, "mdi:skip-next", "", "Next")}
    </div>`;
  }

  /* A player on its own: only the buttons it supports, and none at all when it just reports what's on. */
  _playerTransport(st) {
    const btns = [
      supports(st, F_PREV) ? this._btn(`prev:${st.entity_id}`, "mdi:skip-previous", "", "Previous") : "",
      supports(st, F_PAUSE) || supports(st, F_PLAY)
        ? `<button class="ibtn play" data-act="playpause:${esc(st.entity_id)}" aria-label="Play or pause">${this._icon(st.state === "playing" ? "mdi:pause" : "mdi:play")}</button>` : "",
      supports(st, F_NEXT) ? this._btn(`next:${st.entity_id}`, "mdi:skip-next", "", "Next") : "",
    ].join("");
    return btns && `<div class="transport">${btns}</div>`;
  }

  _backdrop(url) {
    return url ? `<div class="backdrop" style="background-image:url('${esc(url)}')"></div>` : "";
  }

  _hero(m) {
    const c = this._config;
    let body = "", bg = "";
    const idle = `<div class="sub idle">Nothing playing</div>`;
    const paused = (st, rest) => (st?.state === "paused" ? `<span class="warn">Paused</span>${rest ? " · " : ""}` : "") + esc(rest);

    if (m.mode === "music") {
      const a = m.music.attributes;
      const pic = a.entity_picture;
      bg = this._backdrop(pic);
      body = `<div class="row gap14">${this._art(pic, "art", "mdi:music")}
        <div class="grow"><div class="title">${esc(a.media_title || c.music.name || "Music")}</div>
        <div class="sub">${paused(m.music, [a.media_artist, a.media_album_name].filter(Boolean).join(" · "))}</div></div></div>
        ${this._progress(m.music)}${this._transport(m.music)}`;
    } else if (m.mode === "tuner") {
      const a = m.tv.attributes;
      const ch = this._channel(a.media_channel);
      // The logo already says which channel, so the subtitle is just the times when there is one.
      const parts = ch?.logo ? [] : [a.media_channel];
      if (a.media_duration && a.media_position != null) {
        const start = new Date(Date.now() - position(m.tv) * 1000);
        const end = new Date(start.getTime() + a.media_duration * 1000);
        parts.push(`${fmtClock(start, this._hass)}–${fmtClock(end, this._hass)}`);
      }
      const sub = esc(parts.filter(Boolean).join(" · ") || a.media_channel || "");
      const logo = ch?.logo
        ? `<div class="art logo" style="background-image:url('${esc(ch.logo)}')"></div>`
        : `<div class="art ph">${this._icon("mdi:television-classic")}</div>`;
      // Tapping the programme opens the guide too; the Guide button sits with the inputs.
      const guide = "";
      body = `<div class="row gap14"><button class="row gap14 grow nowtap" data-act="guide" aria-label="Open guide">${logo}<div class="grow"><div class="title">${esc(a.media_title || a.media_channel || "Live TV")}</div>
        <div class="sub">${sub}</div></div></button>${guide}</div>${this._progress(m.tv, false)}`;
    } else if (m.mode === "shield") {
      const app = m.app;
      // Call the streamer whatever its input is called on the card ("Media"), unless shield.name says otherwise.
      const sname = c.shield?.name || m.input?.name || "Shield";
      const target = c.shield?.entity;
      const side = (inner) => m.player ? inner : `<div class="tbar">${this._btn("key:BACK", "mdi:arrow-u-left-top", "", "Back")}${inner}${this._btn("dpad", "mdi:remote", this._dpad ? "on" : "", "Remote")}</div>`;
      if (m.shieldMedia) {
        const a = m.shieldMedia.attributes;
        const pic = a.entity_picture;
        bg = this._backdrop(pic);
        const title = a.media_series_title || a.media_title || "";
        const ep = a.media_series_title
          ? [a.media_season != null ? `S${a.media_season}` : "", a.media_episode != null ? `E${a.media_episode}` : "", a.media_title].filter(Boolean).join(" · ")
          : [a.media_artist, a.media_album_name].filter(Boolean).join(" · ");
        // No artwork (SmartTube): use the app's own icon instead of an empty poster.
        const art = pic ? this._art(pic, "poster", "mdi:movie-open")
          : app?.icon ? `<div class="artbox">${this._logo(app.icon, "applogo", [72, 28])}</div>` : this._art(null, "art", "mdi:play-box-outline");
        // Beside a poster there's room for the summary; a long one drifts slowly up and back.
        const sum = pic && a.media_summary ? `<div class="sum"><div class="sumtxt">${esc(a.media_summary)}</div></div>` : "";
        const sub = ep || m.shieldPlay?.state === "paused" ? `<div class="sub">${paused(m.shieldPlay, ep)}</div>` : "";
        body = `<div class="row gap14 ${pic ? "top" : ""}">${art}
          <div class="grow pt4 ${sum ? "info" : ""}"><div class="title big">${esc(title)}</div>${sub}${sum}</div></div>
          ${this._progress(m.shieldMedia)}${side(m.player ? this._playerTransport(m.shieldMedia) : this._transport(m.shieldMedia, c.shield.entity))}`;
      } else if (m.player) {
        body = idle;
      } else if (m.shieldOn && app?.system) {
        // Home screen, settings and the like: there's nothing to play, so one slim row and the remote.
        const logo = app.icon ? this._logo(app.icon, "slimlogo", [80, 14]) : `<span class="slimico">${this._icon("mdi:android")}</span>`;
        body = `<div class="row between slimrow"><div class="row gap12 grow">${logo}<span class="title">${esc(app.name)}</span></div>${this._btn("dpad", "mdi:remote", this._dpad ? "on" : "", "Remote")}</div>`;
      } else if (m.shieldOn) {
        // Nothing reported beyond the app: its logo, then the controls.
        const playIcon = m.shieldPlay ? (m.shieldPlay.state === "playing" ? "mdi:pause" : "mdi:play") : "mdi:play-pause";
        const logo = app?.icon ? this._logo(app.icon, "hlogo", [100, 18]) : "";
        const state = m.shieldPlay?.state === "paused" ? `<div class="sub"><span class="warn">Paused</span></div>` : "";
        body = (logo || state ? `<div class="row gap10 hrow">${logo}${state}</div>` : "")
          + side(`<div class="transport"><button class="ibtn play" data-act="playpause:${esc(target)}" aria-label="Play or pause">${this._icon(playIcon)}</button></div>`);
      } else {
        body = `<div class="sub">${esc(sname)} is off</div>`;
      }
      if (this._dpad && m.shieldOn) body += this._dpadHtml();
    } else if (m.mode === "input") {
      const i = m.input;
      body = `<div class="row gap14"><div class="art ph">${this._icon(i?.icon || "mdi:video-input-hdmi")}</div>
        <div class="grow"><div class="title">${esc(i?.name || m.tv.attributes.source || "TV")}</div>
        <div class="sub">${esc(i?.source || m.tv.attributes.source || "")}</div></div></div>`;
    } else if (m.player) {
      body = idle;
    } else {
      body = `<div class="row gap14"><div class="art ph">${this._icon("mdi:television-off")}</div>
        <div class="grow"><div class="title">${c.tv ? "TV is off" : `${esc(c.shield.name || "Shield")} is off`}</div><div class="sub">${c.tv ? "Tap power or pick an input" : "Tap power to wake it"}</div></div></div>`;
    }
    const power = !m.player || supports(m.shield, F_ON) || supports(m.shield, F_OFF);
    const top = `<div class="row head ${power ? "" : "bare"}">
      <span class="name">${esc(c.name)}</span>
      ${power ? this._btn("tv-power", "mdi:power", m.tvOn ? "on" : "", c.tv ? "TV power" : "Power") : ""}
    </div>`;
    return `<div class="hero">${bg}${top}${body}</div>`;
  }

  _dpadHtml() {
    const b = (cmd, icon, cls = "") => `<button class="dbtn ${cls}" data-act="key:${cmd}" aria-label="${cmd}">${this._icon(icon)}</button>`;
    return `<div class="dpad">
      <span></span>${b("DPAD_UP", "mdi:chevron-up")}<span></span>
      ${b("DPAD_LEFT", "mdi:chevron-left")}${b("DPAD_CENTER", "mdi:circle-medium", "ok")}${b("DPAD_RIGHT", "mdi:chevron-right")}
      ${b("BACK", "mdi:arrow-u-left-top", "small")}${b("DPAD_DOWN", "mdi:chevron-down")}${b("HOME", "mdi:home", "small")}
    </div>`;
  }

  _ampRow(m) {
    const c = this._config;
    if (!c.amp) return "";
    const max = Number(c.amp.max_volume ?? 100);
    const vol = Math.round((m.amp?.attributes?.volume_level ?? 0) * 100);
    const muted = m.amp?.attributes?.is_volume_muted;
    const srcs = c.amp.sources || (m.amp?.attributes?.source_list || []).map((s) => ({ source: s, name: s }));
    const seg = srcs.length > 1
      ? `<span class="seg ${m.ampSourceAssumed ? "assumed" : ""}">${srcs
          .map((s) => `<button data-act="amp-src:${esc(s.source)}" class="${lc(s.source) === lc(m.ampSource) ? "sel" : ""}">${esc(s.name || s.source)}</button>`)
          .join("")}</span>`
      : "";
    return `<div class="sect amp ${m.ampOn ? "" : "dim"}">
      <div class="row between"><span class="name">${esc(c.amp.name || m.amp?.attributes?.friendly_name || "Amplifier")}</span>
        <span class="row amptools">${seg}${this._btn("amp-power", "mdi:power", m.ampOn ? "on" : "", "Amp power")}</span></div>
      <div class="vol">
        ${this._btn("amp-mute", muted ? "mdi:volume-off" : "mdi:volume-high", "mute", "Mute")}
        <span class="track">${[].concat(c.amp.marks || [])
          .filter((v) => v > 0 && v < max)
          .map((v) => `<i class="mark" style="--at:${v / max}"></i>`)
          .join("")}<input type="range" min="0" max="${max}" step="1" value="${Math.min(vol, max)}" data-vol data-act="vol" style="--p:${(Math.min(vol, max) / max) * 100}%" ${m.ampOn ? "" : "disabled"} aria-label="Volume"></span>
        <span class="volnum" data-volnum>${m.ampOn ? vol : "–"}</span>
      </div></div>`;
  }

  _inputs(m) {
    const c = this._config;
    if (!c.inputs.length) return "";
    // Guide sits with the inputs in every state, so you can see what's on from the Shield, a console or with the TV off.
    // An 18% info-blue fill, no outline: it opens something rather than being a source.
    const guide = c.tv && c.guide !== false
      ? `<button class="chip gd" data-act="guide" aria-label="Open guide">${this._icon("mdi:television-guide")}<span>Guide</span></button>` : "";
    return `<div class="sect"><div class="chips">${c.inputs
      .map((i, n) => `<button class="chip ${m.input === i ? "sel" : ""} ${m.tvOn ? "" : "soft"}" data-act="input:${n}">${this._icon(i.icon || "mdi:video-input-hdmi")}<span>${esc(i.name)}</span></button>`)
      .join("")}${guide}</div></div>`;
  }

  _panel(m) {
    const c = this._config;
    const shortcuts = c.channels.map((ch, n) => [ch, n]).filter(([ch]) => ch.show !== false);
    if (m.mode === "tuner" && shortcuts.length) {
      const cur = lc(m.tv.attributes.media_channel);
      return `<div class="sect">
        <div class="grid" style="grid-template-columns:repeat(${c.channel_columns},1fr)">${shortcuts
          .map(([ch, n]) => `<button class="tile ${lc(ch.id) === cur ? "cur" : ""}" data-act="channel:${n}" aria-label="${esc(ch.name || ch.id)}"
            style="${ch.logo ? `background-image:url('${esc(ch.logo)}')` : ""}">${ch.logo ? "" : esc(ch.name || ch.id)}</button>`)
          .join("")}</div></div>`;
    }
    if (m.mode === "shield" && c.shield?.apps?.some((a) => a.launch || a.tap_action)) {
      return `<div class="sect"><div class="lbl"><span>Apps</span></div>
        <div class="grid" style="grid-template-columns:repeat(${c.app_columns},1fr)">${c.shield.apps
          .map((a, n) => [a, n])
          .filter(([a]) => (a.launch || a.tap_action) && a.show !== false)
          .map(([a, n]) => `<button class="tile app ${m.app === a ? "cur" : ""}" data-act="app:${n}" aria-label="${esc(a.name)}">${a.icon ? this._logo(a.icon, "ico") : esc(a.name)}</button>`)
          .join("")}</div></div>`;
    }
    return "";
  }

  _channel(name) {
    const n = lc(name);
    return n ? this._config.channels.find((ch) => lc(ch.id) === n || lc(ch.name) === n) : undefined;
  }

  /* Progress bars and times move every second without a full render. */
  _tick() {
    const root = this.shadowRoot;
    if (!root || !this._hass) return;
    root.querySelectorAll("[data-prog]").forEach((el) => {
      const st = this._st(el.dataset.prog);
      const dur = Number(st?.attributes?.media_duration || 0);
      const pos = position(st) ?? 0;
      el.firstElementChild.style.transform = `scaleX(${dur ? Math.min(1, pos / dur) : 0})`;
      const times = el.nextElementSibling;
      if (times?.classList.contains("times")) {
        times.querySelector("[data-pos]").textContent = fmtTime(pos);
        times.querySelector("[data-dur]").textContent = fmtTime(dur);
      }
    });
  }

  /* ---------- actions ---------- */

  _call(domain, service, data) {
    return this._hass.callService(domain, service, data);
  }

  _action(cfg, entity) {
    // Runs a tap_action-style object: perform-action, more-info, navigate, url.
    if (!cfg) return;
    const act = cfg.action || "perform-action";
    if (act === "more-info") return this._moreInfo(cfg.entity || entity);
    if (act === "navigate") {
      history.pushState(null, "", cfg.navigation_path);
      return window.dispatchEvent(new Event("location-changed"));
    }
    if (act === "url") return window.open(cfg.url_path, "_blank");
    const svc = cfg.perform_action || cfg.service;
    if (!svc) return;
    const [d, s] = svc.split(".");
    return this._call(d, s, { ...(cfg.data || cfg.service_data || {}), ...(cfg.target || {}) });
  }

  _moreInfo(entityId) {
    this.dispatchEvent(new CustomEvent("hass-more-info", { bubbles: true, composed: true, detail: { entityId } }));
  }

  _onClick(e) {
    const el = e.target.closest("[data-act]");
    if (!el) return;
    this._feedback(el.dataset.act, this._do(el.dataset.act));
  }

  _do(full) {
    const c = this._config, m = this._m;
    const [act, ...rest] = full.split(":");
    const arg = rest.join(":");
    const toggle = (id, on) => this._call("media_player", on ? "turn_off" : "turn_on", { entity_id: id });
    switch (act) {
      case "tv-power":
        return toggle(c.tv?.entity || c.shield.entity, m.tvOn);
      case "amp-power":
        return toggle(c.amp.entity, m.ampOn);
      case "amp-mute":
        return this._call("media_player", "volume_mute", { entity_id: c.amp.entity, is_volume_muted: !m.amp?.attributes?.is_volume_muted });
      case "amp-src":
        return this._call("media_player", "select_source", { entity_id: c.amp.entity, source: arg });
      case "input": {
        const i = c.inputs[Number(arg)];
        if (!i) return;
        if (i.tap_action) return this._action(i.tap_action, c.tv.entity);
        if (i.source) return this._call("media_player", "select_source", { entity_id: c.tv.entity, source: i.source });
        return;
      }
      case "channel": {
        const ch = c.channels[Number(arg)];
        if (ch?.tap_action) return this._action(ch.tap_action, c.tv.entity);
        return this._call("media_player", "play_media", { entity_id: c.tv.entity, media_content_id: ch.id, media_content_type: "channel" });
      }
      case "guide":
        return c.guide_action ? this._action(c.guide_action, c.tv.entity) : this._moreInfo(c.tv.entity);
      case "app": {
        // Deep links ("plex://", "https://app.primevideo.com") are the reliable way to open apps on
        // Android TV Remote; bare package names often don't launch since a Play Store change.
        // An app can bring its own tap_action (e.g. an ADB command) for apps no link opens.
        const a = (c.shield.apps || [])[Number(arg)];
        if (!a) return;
        if (a.tap_action) return this._action(a.tap_action, c.shield.entity);
        // With an ADB media player as launch_entity, package names open via select_source.
        if (c.shield.launch_entity && !a.launch.includes("://")) {
          return this._call("media_player", "select_source", { entity_id: c.shield.launch_entity, source: a.launch });
        }
        const type = a.launch_type || (a.launch.includes("://") ? "url" : "app");
        return this._call("media_player", "play_media", { entity_id: c.shield.entity, media_content_id: a.launch, media_content_type: type });
      }
      case "shield-home":
        return this._call("remote", "send_command", { entity_id: c.shield.remote, command: "HOME" });
      case "key":
        return this._call("remote", "send_command", { entity_id: c.shield.remote, command: arg });
      case "dpad":
        this._dpad = !this._dpad;
        return this._render(true);
      case "playpause":
        return this._call("media_player", "media_play_pause", { entity_id: arg });
      case "prev":
        return this._call("media_player", "media_previous_track", { entity_id: arg });
      case "next":
        return this._call("media_player", "media_next_track", { entity_id: arg });
    }
  }

  /* Volume shows live while dragging and is only sent on release. */
  /* Guard against stray swipes: a tap on the track or a vertical scroll that starts on the slider
     does nothing. The thumb must be grabbed (44px target) and moved sideways before the volume follows. */
  _volDown(e) {
    const track = e.target.closest?.(".track");
    if (!track || e.button > 0) return;
    const el = track.querySelector("[data-vol]");
    if (!el || el.disabled) return;
    const r = el.getBoundingClientRect();
    const max = Number(el.max), v = Number(el.value);
    const thumbX = r.left + 7 + ((r.width - 14) * v) / max;
    const base = { el, id: e.pointerId, x: e.clientX, y: e.clientY, v, max, w: r.width - 14, locked: false, track };
    if (Math.abs(e.clientX - thumbX) <= 22) { this._vol = base; return; }
    // A clean tap on a marker jumps to that volume.
    const marks = [].concat(this._config.amp?.marks || []).filter((m) => m > 0 && m < max);
    const xOf = (m) => r.left + 7 + ((r.width - 14) * m) / max;
    const near = marks.map((m) => [m, Math.abs(e.clientX - xOf(m))]).filter(([, d]) => d <= 16).sort((a, b) => a[1] - b[1])[0];
    if (near) this._vol = { ...base, mark: near[0] };
  }

  _volMove(e) {
    const g = this._vol;
    if (!g || e.pointerId !== g.id) return;
    const dx = e.clientX - g.x, dy = e.clientY - g.y;
    if (g.mark != null) {
      if (Math.hypot(dx, dy) > 8) this._vol = null;   // moved: not a tap
      return;
    }
    if (!g.locked) {
      if (Math.abs(dy) > 8 && Math.abs(dy) > Math.abs(dx)) { this._vol = null; return; }   // a scroll
      if (Math.abs(dx) < 6) return;
      g.locked = true;
      try { g.track.setPointerCapture(e.pointerId); } catch (err) {}
    }
    e.preventDefault();
    const val = Math.round(Math.max(0, Math.min(g.max, g.v + (dx / g.w) * g.max)));
    g.el.value = val;
    this._onSlide({ target: g.el }, false);
  }

  _volUp(e, commit) {
    const g = this._vol;
    if (!g || e.pointerId !== g.id) return;
    this._vol = null;
    if (g.mark != null) {
      if (!commit) return;
      g.el.value = g.mark;
      this._onSlide({ target: g.el }, true);
      return;
    }
    if (!g.locked) return;
    if (commit) this._onSlide({ target: g.el }, true);
    else {
      g.el.value = g.v;
      this._onSlide({ target: g.el }, false);
      this._dragging = false;
    }
  }

  _onSlide(e, commit) {
    const el = e.target;
    if (!el.matches("[data-vol]")) return;
    const max = Number(el.max);
    // `pretty: true`: only even numbers or multiples of 5 (33 goes to 32, 35 stays), shown while dragging too.
    if (this._config.amp?.pretty) {
      const v = Number(el.value);
      if (v % 2 && v % 5) el.value = v - 1;
    }
    el.style.setProperty("--p", `${(el.value / max) * 100}%`);
    this.shadowRoot.querySelector("[data-volnum]").textContent = el.value;
    this._dragging = !commit;
    if (commit) {
      this._call("media_player", "volume_set", { entity_id: this._config.amp.entity, volume_level: Number(el.value) / 100 })
        ?.catch?.(() => this._flash("vol", "err", 1600));
    }
  }
}

const STYLE = `
:host{display:block}
ha-card{overflow:hidden;position:relative;color:var(--primary-text-color);
  --btn:color-mix(in srgb,var(--primary-text-color) 5%,transparent);--btn-line:var(--divider-color);
  --sel-fill:color-mix(in srgb,var(--primary-color) 12%,transparent);--sel-line:color-mix(in srgb,var(--primary-color) 55%,transparent)}
.slot{display:contents}
ha-icon{--mdc-icon-size:15px;width:15px;height:15px;display:inline-flex}
button{font:inherit;color:inherit;background:none;border:0;padding:0;cursor:pointer;-webkit-tap-highlight-color:transparent;position:relative}
/* Tap feedback: an overlay that lights in 0.08s and fades over 0.4s (opacity only). */
button::before{content:"";position:absolute;inset:0;border-radius:inherit;background:var(--sel-fill);box-shadow:inset 0 0 0 1px var(--sel-line);opacity:0;transition:opacity .4s;pointer-events:none}
button.fb-ok::before{opacity:1;transition-duration:.08s}
button.fb-err::before{opacity:1;transition-duration:.08s;background:color-mix(in srgb,var(--error-color) 14%,transparent);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--error-color) 60%,transparent)}
.row{display:flex;align-items:center;gap:10px}
.between,.head{justify-content:space-between}
.head{margin:-6px -6px 8px 0}
.head.bare{margin:0 0 8px}
.head.bare:has(+.idle){margin-bottom:2px}
.gap6{gap:6px}.gap10{gap:10px}.gap14{gap:14px}.grow{flex:1;min-width:0}.top{align-items:flex-start}.pt4{padding-top:4px}
.name{font-size:var(--card-primary-font-size,14px);font-weight:500}
.warn{color:var(--warning-color)}
/* Quiet icon buttons: no fill or outline, primary when on, 34px with a 44px tap area. */
.ibtn{width:34px;height:34px;border-radius:50%;display:grid;place-items:center;color:var(--secondary-text-color);flex:none}
.ibtn ha-icon{--mdc-icon-size:20px;width:20px;height:20px}
.ibtn::after{content:"";position:absolute;inset:-5px}
.ibtn.on{color:var(--primary-color)}
.ibtn.play{width:40px;height:40px;background:var(--sel-fill);box-shadow:inset 0 0 0 1px var(--sel-line);color:var(--primary-text-color)}
.hero{position:relative;padding:12px 14px;overflow:hidden}
.hero>*{position:relative}
.backdrop{position:absolute!important;inset:-20%;background-size:cover;background-position:center;opacity:.25;filter:blur(24px) saturate(1.4);pointer-events:none}
.art{width:52px;height:52px;border-radius:10px;flex:none;background-size:cover;background-position:center}
.art.logo{background-size:contain;background-repeat:no-repeat;background-color:transparent;border-radius:0}
.poster{width:52px;height:78px;border-radius:8px;flex:none;background-size:cover;background-position:center;box-shadow:0 6px 18px rgba(0,0,0,.35)}
.ph{display:grid;place-items:center;background:var(--btn);color:var(--secondary-text-color)}
.ph ha-icon{--mdc-icon-size:22px;width:22px;height:22px}
.mask{display:block;color:var(--primary-text-color);background:currentColor;-webkit-mask:var(--ico) center/contain no-repeat;mask:var(--ico) center/contain no-repeat}
.img{display:block;background-size:contain;background-repeat:no-repeat;background-position:center}
.fit{flex:none;-webkit-mask-size:var(--isz);mask-size:var(--isz);-webkit-mask-position:var(--ipos);mask-position:var(--ipos);background-size:var(--isz);background-position:var(--ipos)}
.mask.fit{background-size:auto;background-position:0 0}
.artbox{width:72px;min-height:40px;flex:none;display:flex;align-items:center}
.applogo:not(.fit){width:72px;height:40px}
.hrow{margin:2px 0 8px;min-height:24px}
.hlogo:not(.fit){width:110px;height:30px}
.slimrow{margin-top:-2px}
.slimlogo:not(.fit){width:72px;height:20px}
.gap12{gap:12px}
/* The screen's name leads; the logo is context, in the supporting-text grey. */
.slimlogo.mask{color:var(--secondary-text-color)}
.slimlogo.img{opacity:.7}
.slimico{color:var(--secondary-text-color);display:inline-flex}
.title{font-size:var(--card-primary-font-size,14px);line-height:var(--card-primary-line-height,20px);font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.title .mq{display:inline-block}
.info{display:flex;flex-direction:column;height:74px}
.sum{flex:1;min-height:0;overflow:hidden;margin-top:4px;font-size:var(--card-secondary-font-size,12px);line-height:16px;color:var(--secondary-text-color)}
.sum.scroll{-webkit-mask-image:linear-gradient(180deg,#000 calc(100% - 14px),transparent);mask-image:linear-gradient(180deg,#000 calc(100% - 14px),transparent)}
.sum.scroll .sumtxt{animation:sumd var(--sum-time,14s) ease-in-out infinite}
@keyframes sumd{0%,18%{transform:translateY(0)}50%,68%{transform:translateY(var(--sum-dist))}100%{transform:translateY(0)}}
@media (prefers-reduced-motion:reduce){.sum.scroll .sumtxt{animation:none}}
.title.scroll{text-overflow:clip;-webkit-mask-image:linear-gradient(90deg,transparent 0,#000 6px,#000 calc(100% - 16px),transparent);mask-image:linear-gradient(90deg,transparent 0,#000 6px,#000 calc(100% - 16px),transparent)}
.title.scroll .mq{animation:mq var(--mq-time,10s) ease-in-out infinite;padding-left:6px}
@keyframes mq{0%,20%{transform:translateX(0)}50%,70%{transform:translateX(var(--mq-dist))}100%{transform:translateX(0)}}
@media (prefers-reduced-motion:reduce){.title.scroll .mq{animation:none}.title.scroll{text-overflow:ellipsis}}
.sub{font-size:var(--card-secondary-font-size,12px);line-height:var(--card-secondary-line-height,18px);color:var(--secondary-text-color);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.amptools{gap:18px}
.nowtap{text-align:left;min-width:0}
/* Buttons: 34px, 10px corners, a light tint mixed from the text colour and a faint outline. */
.guide{flex:none;display:inline-flex;align-items:center;gap:6px;height:34px;padding:0 12px 0 10px;border-radius:10px;font-size:var(--card-secondary-font-size,12px);font-weight:500;color:var(--primary-text-color);background:var(--btn);border:1px solid var(--btn-line);box-sizing:border-box}
.prog{height:2px;border-radius:2px;background:var(--divider-color);overflow:hidden;margin-top:10px}
.prog i{display:block;height:100%;width:100%;background:var(--primary-color);border-radius:2px;transform-origin:left;transform:scaleX(0);transition:transform 1s linear}
.times{display:flex;justify-content:space-between;font-size:var(--card-secondary-font-size,12px);line-height:1;color:var(--secondary-text-color);margin-top:5px;font-variant-numeric:tabular-nums}
.transport{display:flex;justify-content:center;align-items:center;gap:12px}
.hero>.transport{margin-top:4px}
.tbar{display:flex;justify-content:space-between;align-items:center;margin-top:4px}
.sect{padding:12px 14px;border-top:1px solid var(--divider-color)}
.sect.amp{padding:6px 10px 8px 14px}
.sect.amp .vol{margin-left:-8px;padding-right:4px}
.sect.dim .vol,.sect.dim .seg{opacity:.4}
.sect.soft,.chip.soft{opacity:.4}
.chip.gd{background:color-mix(in srgb,var(--info-color,#6ca4ff) 18%,transparent);border-color:transparent}
/* TV/Roon stays a pill selector. */
.seg{display:flex;flex:none;border-radius:99px;background:var(--btn);box-shadow:inset 0 0 0 1px var(--btn-line);padding:2px;font-size:var(--card-secondary-font-size,12px)}
.seg button{border:1px solid transparent;padding:3px 10px;border-radius:99px;color:var(--secondary-text-color)}
.seg button.sel{background:var(--sel-fill);border-color:var(--sel-line);color:var(--primary-text-color)}
.seg.assumed button.sel{background:none}
.vol{display:flex;align-items:center;gap:6px}
.volnum{font-size:var(--card-primary-font-size,14px);font-weight:500;min-width:22px;text-align:right;font-variant-numeric:tabular-nums}
.track{flex:1;position:relative;display:flex;align-items:center;height:34px;touch-action:pan-y;cursor:pointer}
/* Faint markers for favourite volumes, under the slider so the thumb covers them. */
.mark{position:absolute;top:50%;width:1px;height:12px;margin-top:-6px;left:calc(7px + (100% - 14px) * var(--at));background:color-mix(in srgb,var(--primary-text-color) 30%,transparent);pointer-events:none}
input[type=range]{pointer-events:none;position:relative;flex:1;-webkit-appearance:none;appearance:none;height:3px;border-radius:2px;margin:0;cursor:pointer;
  background:linear-gradient(to right,var(--primary-color) var(--p),var(--divider-color) var(--p))}
input[type=range]::-webkit-slider-thumb{-webkit-appearance:none;width:14px;height:14px;border-radius:50%;background:var(--primary-color);border:0;
  box-shadow:0 0 0 4px color-mix(in srgb,var(--primary-color) 22%,transparent)}
input[type=range]::-moz-range-thumb{width:14px;height:14px;border-radius:50%;background:var(--primary-color);border:0;box-shadow:0 0 0 4px color-mix(in srgb,var(--primary-color) 22%,transparent)}
input[type=range]:disabled{cursor:default}
.chips{display:flex;gap:8px}
.chip{flex:1;display:flex;align-items:center;justify-content:center;gap:6px;height:34px;padding:0 6px;border-radius:10px;background:var(--btn);border:1px solid var(--btn-line);box-sizing:border-box;font-size:var(--card-secondary-font-size,12px);color:var(--primary-text-color)}
/* Buttons and tiles keep the text colour when selected: the tint and outline show it. Only quiet icon buttons turn primary. */
.sel,.chip.sel{color:var(--primary-text-color);border-color:var(--sel-line);background:var(--sel-fill)}
.lbl{font-size:var(--card-secondary-font-size,12px);line-height:16px;text-transform:uppercase;letter-spacing:.08em;color:var(--secondary-text-color);margin-bottom:8px;display:flex;justify-content:space-between;align-items:center}
.grid{display:grid;gap:8px}
/* Tiles: 12px corners. */
.tile{height:var(--tile-h,44px);border-radius:12px;padding:6px;box-sizing:border-box;background-color:var(--btn);border:1px solid var(--btn-line);background-size:contain;background-repeat:no-repeat;background-origin:content-box;background-position:center;font-size:var(--card-secondary-font-size,12px);font-weight:600;overflow:hidden}
.tile.app{padding:5px 6px}
.tile .ico{width:100%;height:100%}
.tile.cur{border-color:var(--sel-line);background-color:var(--sel-fill)}
.dpad{display:grid;grid-template-columns:repeat(3,48px);gap:8px;justify-content:center;margin-top:10px}
.dbtn{height:34px;border-radius:10px;background:var(--btn);border:1px solid var(--btn-line);box-sizing:border-box;display:grid;place-items:center;color:var(--primary-text-color)}
.dbtn ha-icon{--mdc-icon-size:18px;width:18px;height:18px}
.dbtn.ok{background:var(--sel-fill);border-color:var(--sel-line)}
.dbtn.small{color:var(--secondary-text-color)}
.sect.amp .ibtn.mute{color:var(--secondary-text-color)}
`;

customElements.define("media-stage-card", MediaStageCard);
window.customCards = window.customCards || [];
window.customCards.push({ type: "media-stage-card", name: "Media Stage Card", description: "TV, amp and streamer in one card" });
console.info(`%c MEDIA-STAGE-CARD %c ${VERSION} `, "background:#23daec;color:#0b1430;font-weight:700", "");
