window.addEventListener("error", function (ev) {
    var el = document.getElementById("n9-lsw-status");
    if (el) el.textContent = "Widget error: " + ev.message;
  });
  (function () {
    // Optional: URL of a CORS-enabled schedule.json from hfcc_to_json.py. It overrides the embedded data.
    const DATA_URL = "https://cdn.jsdelivr.net/gh/ranjitdarnal3-vnkt/Shortwave@main/schedule.json";
    const REFRESH_MS = 30000;

    const BANDS = [
      { id: "120m", min: 2300, max: 2500 },
      { id: "90m", min: 3200, max: 3400 },
      { id: "75m", min: 3900, max: 4050 },
      { id: "60m", min: 4700, max: 5100 },
      { id: "49m", min: 5800, max: 6300 },
      { id: "41m", min: 7200, max: 7600 },
      { id: "31m", min: 9300, max: 9995 },
      { id: "25m", min: 11500, max: 12200 },
      { id: "22m", min: 13500, max: 13900 },
      { id: "19m", min: 15000, max: 15900 },
      { id: "16m", min: 17400, max: 17995 },
      { id: "15m", min: 18800, max: 19100 },
      { id: "13m", min: 21450, max: 21995 },
      { id: "11m", min: 25500, max: 26200 }
    ];

    // Embedded HFCC schedule (written by hfcc_to_json.py). Replace by re-running the script each season.
    const EMBEDDED = null;
    let SCHEDULE = [];
    let UPDATED = "";
    const MAX_CARDS = 250;

    const $ = (id) => document.getElementById(id);
    const utcEl = $("n9-lsw-utc");
    const localEl = $("n9-lsw-local");
    const bandSelect = $("n9-lsw-band");
    const textEl = $("n9-lsw-text");
    const searchBtn = $("n9-lsw-search-btn");
    const onlyLiveEl = $("n9-lsw-only-live");
    const statusEl = $("n9-lsw-status");
    const listEl = $("n9-lsw-list");

    const DAY_MIN = 1440;
    const TIME_OPTS = { hour: "2-digit", minute: "2-digit", hourCycle: "h23" };

    function esc(v) {
      return String(v == null ? "" : v).replace(/[&<>"']/g, (c) => (
        { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
      ));
    }

    function pad(n) { return String(n).padStart(2, "0"); }

    function updateClocks() {
      const now = new Date();
      utcEl.textContent = now.toLocaleTimeString("en-GB", { timeZone: "UTC", hour12: false });
      localEl.textContent = now.toLocaleTimeString([], { ...TIME_OPTS, second: "2-digit" });
    }

    function getBandId(freq) {
      const m = BANDS.find((b) => freq >= b.min && freq <= b.max);
      return m ? m.id : "SW";
    }

    function toMinutes(hhmm) {
      const s = String(hhmm || "0000").padStart(4, "0");
      return (parseInt(s.slice(0, 2), 10) || 0) * 60 + (parseInt(s.slice(2, 4), 10) || 0);
    }

    // Returns [startMin, endMin]; end may exceed 1440 for overnight slots.
    function span(e) {
      const start = toMinutes(e.start);
      let end = toMinutes(e.stop);
      if (end <= start) end += DAY_MIN; // "0000" after evening start, or overnight
      return [start, end];
    }

    // day = { num: 1=Sun ... 7=Sat, ymd: "yymmdd" } for a UTC day.
    function runsOn(e, day) {
      if (e.days && !String(e.days).includes(String(day.num))) return false;
      if (e.fdate && day.ymd < e.fdate) return false; // not started yet
      if (e.tdate && day.ymd > e.tdate) return false; // season entry expired
      return true;
    }

    function utcDay(date, offsetDays) {
      const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + (offsetDays || 0)));
      const ymd = String(d.getUTCFullYear()).slice(2) + pad(d.getUTCMonth() + 1) + pad(d.getUTCDate());
      return { num: d.getUTCDay() + 1, ymd };
    }

    // Returns minutes remaining if live, otherwise null.
    function liveRemaining(e, now) {
      const cur = now.getUTCHours() * 60 + now.getUTCMinutes();
      const [s, end] = span(e);
      // Slot started today
      if (runsOn(e, utcDay(now, 0)) && cur >= s && cur < end) return end - cur;
      // Slot started yesterday and runs past midnight
      if (end > DAY_MIN && runsOn(e, utcDay(now, -1)) && cur + DAY_MIN < end) return end - (cur + DAY_MIN);
      return null;
    }

    // Minutes until next start (within 24h), otherwise null.
    function minutesUntilStart(e, now) {
      const cur = now.getUTCHours() * 60 + now.getUTCMinutes();
      const s = toMinutes(e.start);
      for (let d = 0; d <= 1; d++) {
        if (!runsOn(e, utcDay(now, d))) continue;
        const diff = s + d * DAY_MIN - cur;
        if (diff > 0) return diff;
      }
      return null;
    }

    function fmtDuration(min) {
      const h = Math.floor(min / 60), m = min % 60;
      return h ? `${h}h ${pad(m)}m` : `${m}m`;
    }

    function utcToLocal(hhmm) {
      const mins = toMinutes(hhmm);
      const now = new Date();
      const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 0, mins));
      const text = d.toLocaleTimeString([], TIME_OPTS);
      const localDay = new Date(d.getFullYear(), d.getMonth(), d.getDate());
      const utcDay = new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
      const shift = Math.round((localDay - utcDay) / 86400000);
      const tag = shift > 0 ? " +1d" : shift < 0 ? " \u22121d" : "";
      return text + tag;
    }

    function fmtUtcRange(start, stop) {
      const s = String(start).padStart(4, "0"), t = String(stop).padStart(4, "0");
      return `${s.slice(0, 2)}:${s.slice(2)}\u2013${t.slice(0, 2)}:${t.slice(2)} UTC`;
    }

    function runSearch() {
      if (!SCHEDULE.length) return; // keep the loading/error message
      const now = new Date();
      const band = bandSelect.value;
      const onlyLive = onlyLiveEl.checked;
      const q = textEl.value.trim().toLowerCase();

      const rows = SCHEDULE
        .map((e) => ({
          ...e,
          band: getBandId(e.freq),
          remaining: liveRemaining(e, now),
          until: null
        }))
        .map((e) => { e.live = e.remaining !== null; if (!e.live) e.until = minutesUntilStart(e, now); return e; })
        .filter((e) => band === "all" || e.band === band)
        .filter((e) => !onlyLive || e.live)
        .filter((e) => !q || String(e.freq).startsWith(q) || [e.station, e.lang, e.tx, e.zones].some((v) => v && String(v).toLowerCase().includes(q)))
        .sort((a, b) =>
          (b.live - a.live) ||
          (a.live ? 0 : (a.until ?? Infinity) - (b.until ?? Infinity)) ||
          a.freq - b.freq
        );

      const bandLabel = band === "all" ? "all bands" : `${band} band`;
      statusEl.textContent =
        `${rows.length} broadcast${rows.length === 1 ? "" : "s"} on ${bandLabel}` +
        `${onlyLive ? " live right now" : ""}${q ? ` matching \u201c${textEl.value.trim()}\u201d` : ""}.`;

      const total = rows.length;
      if (total > MAX_CARDS) rows.length = MAX_CARDS;

      if (!total) {
        listEl.innerHTML = `<div class="n9-lsw-empty">No matching broadcasts. ${
          onlyLive ? 'Uncheck <strong>Live now only</strong> to see the full schedule.' : "Try another band or search term."
        }</div>`;
        return;
      }

      const capNote = total > MAX_CARDS
        ? `<div class="n9-lsw-empty">Showing the first ${MAX_CARDS} of ${total}. Pick a band or type a station, language or frequency to narrow it down.</div>` : "";

      listEl.innerHTML = rows.map((e) => {
        let extra = "";
        if (e.live) extra = `<div class="n9-lsw-left">${fmtDuration(e.remaining)} left</div>`;
        else if (e.until != null) extra = `<div class="n9-lsw-next">starts in ${fmtDuration(e.until)}</div>`;

        return `
        <div class="n9-lsw-card${e.live ? " is-live" : ""}">
          <div>
            <div class="n9-lsw-freq">${esc(e.freq)} kHz</div>
            <span class="n9-lsw-band-tag">${esc(e.band)}</span>
          </div>
          <div>
            <div class="n9-lsw-station">${esc(e.station)}${e.live ? '<span class="n9-live-pill">LIVE</span>' : ""}</div>
            <div class="n9-lsw-meta">${esc(e.lang)} \u2022 TX: ${esc(e.tx || "N/A")}${e.kw ? " \u2022 " + esc(e.kw) + " kW" : ""}${e.zones ? " \u2022 Zone " + esc(e.zones) : ""}</div>
          </div>
          <div class="n9-lsw-time">
            <div class="n9-lsw-local">${e.start === "0000" && (e.stop === "2400" || e.stop === "0000") ? "All day" : esc(utcToLocal(e.start)) + "\u2013" + esc(utcToLocal(e.stop)) + " Local"}</div>
            <div class="n9-lsw-utc-range">${esc(fmtUtcRange(e.start, e.stop))}</div>
            ${extra}
          </div>
        </div>`;
      }).join("") + capNote;
    }

    // Accepts the compact format from hfcc_to_json.py, or a plain array of row objects.
    function normalize(data) {
      if (data && Array.isArray(data.rows) && data.tables) {
        const t = data.tables;
        UPDATED = data.updated || UPDATED;
        return data.rows
          .map((r) => ({
            freq: r[0], start: r[1], stop: r[2], days: r[3], fdate: r[4], tdate: r[5],
            kw: r[6], zones: r[7], tx: t.sites[r[8]] || "", station: t.stations[r[9]] || "Unknown", lang: t.langs[r[10]] || ""
          }))
          .filter((r) => r.freq > 0 && /^\d{4}$/.test(r.start) && /^\d{4}$/.test(r.stop));
      }
      if (!Array.isArray(data)) return [];
      return data
        .map((r) => ({
          freq: Number(r.freq),
          station: r.station || "Unknown",
          lang: r.lang || "",
          tx: r.tx || r.target || "",
          kw: r.kw || 0,
          zones: r.zones || "",
          start: String(r.start || "").padStart(4, "0"),
          stop: String(r.stop || "").padStart(4, "0"),
          days: String(r.days || "1234567"),
          fdate: r.fdate || "",
          tdate: r.tdate || ""
        }))
        .filter((r) => r.freq > 0 && /^\d{4}$/.test(r.start) && /^\d{4}$/.test(r.stop));
    }

    function setSource() {
      if (UPDATED) $("n9-lsw-source").textContent = "HFCC B26 \u2022 " + UPDATED;
    }

    searchBtn.addEventListener("click", runSearch);
    bandSelect.addEventListener("change", runSearch);
    onlyLiveEl.addEventListener("change", runSearch);
    textEl.addEventListener("input", runSearch);
    textEl.addEventListener("keydown", (ev) => { if (ev.key === "Enter") runSearch(); });

    if (EMBEDDED) { SCHEDULE = normalize(EMBEDDED); setSource(); }

    if (DATA_URL && !/^PASTE_/.test(DATA_URL)) {
      fetch(DATA_URL)
        .then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); })
        .then((data) => {
          const clean = normalize(data);
          if (clean.length) { SCHEDULE = clean; setSource(); }
        })
        .catch(() => {
          if (!SCHEDULE.length) statusEl.textContent = "Could not load the schedule file. Check DATA_URL.";
        })
        .finally(runSearch);
    }

    updateClocks();
    if (!SCHEDULE.length && !(DATA_URL && !/^PASTE_/.test(DATA_URL))) statusEl.textContent = "No schedule data loaded.";
    runSearch();
    setInterval(updateClocks, 1000);
    setInterval(runSearch, REFRESH_MS); // keep LIVE badges and countdowns current
  })();
