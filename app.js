/* ==========================================================================
   NYC Rat Sightings Dashboard
   Static dashboard: Leaflet + Leaflet.heat + Chart.js + PapaParse + Lucide.
   All data is loaded from the output/ folder at runtime, so the folder must be
   served over HTTP (e.g. VS Code Live Server); file:// URLs will not work.

   Everything is driven by one set of filters:
     place  = New York City | a borough | a neighborhood (NTA)
     year   = all years | 2010-2017
     month  = all months | Jan-Dec
   The KPIs, the three charts, the map and the heatmap all follow these filters.
   ========================================================================== */

(function () {
  "use strict";

  /* ------------------------------------------------------------------
     Configuration
     ------------------------------------------------------------------ */

  const DATA_DIR = "output/";

  // CARTO basemaps (Positron / Dark Matter) now require an API key, which is free
  // for non-commercial use: request one at https://carto.com/basemaps/apikey and
  // paste it here. Without a key, CARTO tiles show an "API key required" watermark,
  // so the dashboard falls back to Esri's keyless Light Gray / Dark Gray Canvas.
  const CARTO_API_KEY = "";

  const YEARS = [2010, 2011, 2012, 2013, 2014, 2015, 2016, 2017];
  const PARTIAL_YEAR = 2017;        // Jan-Sep only
  const LAST_PARTIAL_MONTH = 9;     // September
  const FULL_YEARS = YEARS.filter((y) => y !== PARTIAL_YEAR);
  const BOROUGHS = ["Bronx", "Brooklyn", "Manhattan", "Queens", "Staten Island"];
  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  const SEASON = ["Winter", "Winter", "Spring", "Spring", "Spring", "Summer", "Summer", "Summer", "Fall", "Fall", "Fall", "Winter"];
  const PLAY_INTERVAL_MS = 1000;
  const THEME_KEY = "nyc-rats-theme";

  // Fixed NYC palette (same in both themes)
  const NYC = {
    liberty: "#4F9D8F",
    libertyDeep: "#2E6B62",
    libertyLight: "#CFE7E1",
    taxi: "#F7B500",
    red: "#EE352E",
    orange: "#FF6319",
    blue: "#0039A6",
    green: "#00933C",
    purple: "#B933AD",
    brownstone: "#8C5A3C",
    ink: "#16181D",
  };

  // Theme-dependent map and chart colors
  const THEMES = {
    light: {
      ink: "#16181D",
      muted: "#6B6F76",
      card: "#FFFFFF",
      grid: "rgba(22, 24, 29, 0.07)",
      axis: "rgba(22, 24, 29, 0.18)",
      // #FFF6D6 -> taxi -> subway orange -> subway red -> #8E1B17
      density: ["#FFF6D6", "#FCE08F", "#F7B500", "#FF6319", "#EE352E", "#BC241F", "#8E1B17"],
      // liberty-deep (decrease) -> #F6F4EF (no change) -> subway red (increase)
      change: ["#2E6B62", "#6FA196", "#B7D3CC", "#F6F4EF", "#F8D2C5", "#F5A491", "#F27560", "#EE352E", "#A8201B"],
      stroke: "#FFFFFF",
      naFill: "#E4E2DC",
      naStroke: "#C9C6BE",
      heatOutline: "rgba(22, 24, 29, 0.28)",
      boroughs: { Manhattan: NYC.blue, Brooklyn: NYC.orange, Bronx: NYC.green, Queens: NYC.purple, "Staten Island": NYC.brownstone },
    },
    dark: {
      ink: "#F2F0EA",
      muted: "#9AA0A8",
      card: "#1A1D23",
      grid: "rgba(255, 255, 255, 0.06)",
      axis: "rgba(255, 255, 255, 0.16)",
      // #3A2E0A -> taxi -> subway orange -> subway red -> #FF8A80 (low values dark, not white)
      density: ["#3A2E0A", "#7D5F08", "#F7B500", "#FF6319", "#EE352E", "#F7584F", "#FF8A80"],
      // liberty (decrease) -> #2A2D33 (no change) -> subway red (increase)
      change: ["#4F9D8F", "#3D7369", "#33504D", "#2A2D33", "#4D2F2F", "#7A322E", "#AE342E", "#EE352E", "#FF6B60"],
      stroke: "#0F1115",
      naFill: "#2A2D33",
      naStroke: "#3A3E46",
      heatOutline: "rgba(255, 255, 255, 0.22)",
      // Manhattan's A/C/E blue is lifted slightly so the line stays visible on dark cards
      boroughs: { Manhattan: "#3D6FD9", Brooklyn: NYC.orange, Bronx: NYC.green, Queens: NYC.purple, "Staten Island": "#A8714F" },
    },
  };

  // Density class breaks (upper bounds, exclusive). Identical for every single year so
  // years are comparable. "All years" shows cumulative density and has its own breaks.
  // With a month filter the values are roughly a tenth, so the breaks are scaled by 0.1.
  const BREAKS_YEAR = [5, 10, 25, 50, 75, 100];
  const BREAKS_ALL = [50, 100, 200, 400, 600, 800];
  const MONTH_BREAK_FACTOR = 0.1;

  const CHANGE_BREAKS = [-50, -20, -5, 5, 20, 50, 100, 200];
  const CHANGE_LABELS = ["< −50%", "−50 to −20%", "−20 to −5%", "−5 to +5%", "+5 to +20%", "+20 to +50%", "+50 to +100%", "+100 to +200%", "≥ +200%"];

  const HEAT_OPTIONS = {
    radius: 9,
    blur: 13,
    maxZoom: 14,
    minOpacity: 0.04,
    // transparent -> taxi -> subway orange -> subway red
    gradient: { 0.2: "#F7B500", 0.6: "#FF6319", 1.0: "#EE352E" },
  };
  // Fixed intensity ceilings so single years are comparable; "All years" holds ~8 years
  // of points; a single month holds roughly 1/8 of a year.
  const HEAT_MAX_YEAR = 6;
  const HEAT_MAX_ALL = 36;
  const HEAT_MONTH_FACTOR = 1 / 7;

  const fmt = new Intl.NumberFormat("en-US");
  const fmt1 = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1, minimumFractionDigits: 1 });
  const fmtMax1 = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

  /* ------------------------------------------------------------------
     State
     ------------------------------------------------------------------ */

  const state = {
    theme: document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light",
    mode: "density",   // "density" | "heatmap" | "change"
    year: "all",       // "all" | 2010..2017
    month: null,       // null | 1..12
    borough: null,     // null | borough name
    nta: null,         // null | nta2020 code
    playing: false,
    playTimer: null,
    kpiTargets: {},
  };

  const data = {
    geo: null,
    ntas: [],            // feature properties, index = NTA index
    ntaIndex: {},        // nta2020 -> index
    ntaYearly: {},       // nta2020 -> { name, boro, type, years: { year: { count, density } } }
    yearlyCity: {},      // year -> count            (summary_yearly.csv)
    boroughYearly: {},   // year -> { borough: count } (summary_borough_yearly.csv)
    cityMonth: [],       // [yearIdx][monthIdx] -> count (summary_monthly.csv)
    seasonal: [],        // summary_seasonal.csv rows
    heat: null,          // raw rat_heat.json rows
    heatNta: null,       // Int16Array: NTA index for each heat point (-1 = outside)
    cube: null,          // Int32Array: [nta][year][month] counts estimated from point locations
    boroCube: {},        // borough -> Int32Array [year][month]
  };

  let map, geoLayer, heatLayer, legendControl, basemapGroup, hoverLayer, selectLayer, hoverTip;
  let hoveredFeature = null;
  let userMoved = false;
  const charts = {};
  const T = () => THEMES[state.theme];

  /* ------------------------------------------------------------------
     DOM references
     ------------------------------------------------------------------ */

  const $ = (id) => document.getElementById(id);
  const el = {
    themeToggle: $("theme-toggle"),
    fBorough: $("f-borough"),
    fNta: $("f-nta"),
    fYear: $("f-year"),
    fMonth: $("f-month"),
    fReset: $("f-reset"),
    filterLive: $("filter-live"),
    timeline: $("timeline"),
    stations: $("stations"),
    allBtn: $("all-years-btn"),
    playBtn: $("play-btn"),
    yearLive: $("year-live"),
    chart1Sub: $("chart1-sub"),
    chart2Sub: $("chart2-sub"),
    chart3Title: $("chart3-title"),
    resetBtn: $("reset-nta-btn"),
    resetLabel: $("reset-nta-label"),
    chart3Hint: $("chart3-hint"),
    chart3HintText: $("chart3-hint-text"),
  };

  /* ------------------------------------------------------------------
     Small helpers
     ------------------------------------------------------------------ */

  function renderIcons() {
    if (window.lucide && typeof window.lucide.createIcons === "function") {
      window.lucide.createIcons({ attrs: { "aria-hidden": "true", focusable: "false" } });
    }
  }

  function debounce(fn, ms) {
    let t;
    return (...args) => {
      clearTimeout(t);
      t = setTimeout(() => fn(...args), ms);
    };
  }

  function escapeHTML(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  function hexToRgba(hex, a) {
    const n = parseInt(hex.slice(1), 16);
    return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
  }

  const sum = (arr) => arr.reduce((s, v) => s + (v || 0), 0);
  const isTrue = (v) => v === true || String(v).toLowerCase() === "true";
  const isResidential = (type) => String(type) === "0";
  const pct = (a, b) => (a > 0 ? ((b - a) / a) * 100 : null);
  const signedPct = (v) => (v === null || !Number.isFinite(v) ? "-" : `${v >= 0 ? "+" : "−"}${fmt1.format(Math.abs(v))}%`);
  const yearIdx = (y) => YEARS.indexOf(y);
  const monthMissing = (year, month) => year === PARTIAL_YEAR && month > LAST_PARTIAL_MONTH;

  /* ------------------------------------------------------------------
     Data loading
     ------------------------------------------------------------------ */

  async function fetchOk(name) {
    const res = await fetch(DATA_DIR + name);
    if (!res.ok) throw new Error(`Could not load ${name} (HTTP ${res.status})`);
    return res;
  }

  async function fetchCSV(name) {
    const text = await (await fetchOk(name)).text();
    return Papa.parse(text.trim(), { header: true, dynamicTyping: true, skipEmptyLines: true }).data;
  }

  const fetchJSON = async (name) => (await fetchOk(name)).json();

  async function loadData() {
    const [geo, ntaYearly, yearly, monthly, seasonal, boroughYearly, heat] = await Promise.all([
      fetchJSON("nta_rats.geojson"),
      fetchCSV("nta_yearly.csv"),
      fetchCSV("summary_yearly.csv"),
      fetchCSV("summary_monthly.csv"),
      fetchCSV("summary_seasonal.csv"),
      fetchCSV("summary_borough_yearly.csv"),
      fetchJSON("rat_heat.json"),
    ]);

    data.geo = geo;
    data.ntas = geo.features.map((f) => f.properties);
    data.ntas.forEach((p, i) => (data.ntaIndex[p.nta2020] = i));

    yearly.forEach((r) => (data.yearlyCity[r.year] = r.report_count));
    boroughYearly.forEach((r) => {
      data.boroughYearly[r.year] = {};
      BOROUGHS.forEach((b) => (data.boroughYearly[r.year][b] = Number(r[b]) || 0));
    });
    data.cityMonth = YEARS.map(() => new Array(12).fill(0));
    monthly.forEach((r) => {
      const [y, m] = String(r.year_month).split("-").map(Number);
      const yi = yearIdx(y);
      if (yi >= 0 && m >= 1 && m <= 12) data.cityMonth[yi][m - 1] = Number(r.report_count) || 0;
    });
    data.seasonal = seasonal.sort((a, b) => a.month - b.month);

    ntaYearly.forEach((r) => {
      const id = String(r.nta2020);
      if (!data.ntaYearly[id]) data.ntaYearly[id] = { name: r.ntaname, boro: r.boroname, type: String(r.ntatype), years: {} };
      data.ntaYearly[id].years[r.year] = { count: Number(r.report_count) || 0, density: Number(r.density_per_km2) || 0 };
    });

    // Heat points as [lat, lon, year, month]
    const f = heat.fields;
    const iLat = f.indexOf("lat"), iLon = f.indexOf("lon"), iYear = f.indexOf("year"), iMonth = f.indexOf("month");
    data.heat = heat.data.map((p) => [p[iLat], p[iLon], p[iYear], p[iMonth]]);

    assignPointsToNeighborhoods();
  }

  /*
   * Monthly figures per borough / neighborhood are not in the data files, so each heat
   * point is assigned to its NTA polygon (grid-indexed point-in-polygon, ~0.1 s).
   * Heat coordinates are rounded to 4 decimals, so these monthly figures are estimates
   * (within ~3% of the QGIS counts). Yearly figures always come from the CSV files.
   */
  function assignPointsToNeighborhoods() {
    const feats = data.geo.features.map((feat, i) => {
      const g = feat.geometry;
      const polys = g.type === "Polygon" ? [g.coordinates] : g.coordinates;
      let minX = 180, minY = 90, maxX = -180, maxY = -90;
      const rings = [];
      polys.forEach((poly) => poly.forEach((ring) => {
        const flat = new Float64Array(ring.length * 2);
        ring.forEach(([x, y], k) => {
          flat[2 * k] = x; flat[2 * k + 1] = y;
          if (x < minX) minX = x; if (x > maxX) maxX = x;
          if (y < minY) minY = y; if (y > maxY) maxY = y;
        });
        rings.push(flat);
      }));
      return { i, rings, bbox: [minX, minY, maxX, maxY] };
    });

    let gx0 = 180, gy0 = 90, gx1 = -180, gy1 = -90;
    feats.forEach((ft) => {
      gx0 = Math.min(gx0, ft.bbox[0]); gy0 = Math.min(gy0, ft.bbox[1]);
      gx1 = Math.max(gx1, ft.bbox[2]); gy1 = Math.max(gy1, ft.bbox[3]);
    });
    const N = 64, cw = (gx1 - gx0) / N, ch = (gy1 - gy0) / N;
    const grid = Array.from({ length: N * N }, () => []);
    feats.forEach((ft) => {
      const c0 = Math.max(0, Math.floor((ft.bbox[0] - gx0) / cw)), c1 = Math.min(N - 1, Math.floor((ft.bbox[2] - gx0) / cw));
      const r0 = Math.max(0, Math.floor((ft.bbox[1] - gy0) / ch)), r1 = Math.min(N - 1, Math.floor((ft.bbox[3] - gy0) / ch));
      for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) grid[r * N + c].push(ft);
    });

    const inside = (ft, x, y) => {
      if (x < ft.bbox[0] || x > ft.bbox[2] || y < ft.bbox[1] || y > ft.bbox[3]) return false;
      let ins = false;
      for (const r of ft.rings) {
        const n = r.length / 2;
        for (let a = 0, b = n - 1; a < n; b = a++) {
          const ya = r[2 * a + 1], yb = r[2 * b + 1];
          if ((ya > y) !== (yb > y)) {
            const xa = r[2 * a], xb = r[2 * b];
            if (x < ((xb - xa) * (y - ya)) / (yb - ya) + xa) ins = !ins;
          }
        }
      }
      return ins;
    };

    const nNta = feats.length;
    data.heatNta = new Int16Array(data.heat.length).fill(-1);
    data.cube = new Int32Array(nNta * YEARS.length * 12);
    BOROUGHS.forEach((b) => (data.boroCube[b] = new Int32Array(YEARS.length * 12)));

    data.heat.forEach(([lat, lon, year, month], k) => {
      const c = Math.floor((lon - gx0) / cw), r = Math.floor((lat - gy0) / ch);
      if (c < 0 || c >= N || r < 0 || r >= N) return;
      const cell = grid[r * N + c];
      for (let j = 0; j < cell.length; j++) {
        if (inside(cell[j], lon, lat)) {
          const i = cell[j].i;
          data.heatNta[k] = i;
          const yi = yearIdx(year);
          if (yi >= 0 && month >= 1 && month <= 12) {
            data.cube[(i * YEARS.length + yi) * 12 + month - 1]++;
            const boro = data.boroCube[data.ntas[i].boroname];
            if (boro) boro[yi * 12 + month - 1]++;
          }
          break;
        }
      }
    });
  }

  /* ------------------------------------------------------------------
     Data access: everything is computed for a "place" scope
     ------------------------------------------------------------------ */

  function scope() {
    if (state.nta) return { type: "nta", id: state.nta };
    if (state.borough) return { type: "borough", boro: state.borough };
    return { type: "city" };
  }

  function scopeName(sc = scope()) {
    if (sc.type === "nta") return data.ntas[data.ntaIndex[sc.id]].ntaname;
    if (sc.type === "borough") return sc.boro;
    return "New York City";
  }

  // Monthly figures for boroughs / neighborhoods are estimated from point locations
  const isEstimate = (sc) => sc.type !== "city";

  // Reports in one month of one year (index-based)
  function monthValue(sc, yi, m) {
    if (sc.type === "city") return data.cityMonth[yi][m - 1];
    if (sc.type === "borough") return data.boroCube[sc.boro][yi * 12 + m - 1];
    return data.cube[(data.ntaIndex[sc.id] * YEARS.length + yi) * 12 + m - 1];
  }

  // Reports per year (optionally for one month only). null where there is no data.
  function yearlySeries(sc, month) {
    if (month) return YEARS.map((y, yi) => (monthMissing(y, month) ? null : monthValue(sc, yi, month)));
    if (sc.type === "city") return YEARS.map((y) => data.yearlyCity[y] || 0);
    if (sc.type === "borough") return YEARS.map((y) => (data.boroughYearly[y] ? data.boroughYearly[y][sc.boro] : 0));
    const rec = data.ntaYearly[sc.id];
    return YEARS.map((y) => (rec && rec.years[y] ? rec.years[y].count : 0));
  }

  // Reports per calendar month: for one year, or the average over the full years 2010-2016
  function monthlySeries(sc, year) {
    if (year !== "all") {
      const yi = yearIdx(year);
      return MONTHS.map((_, k) => (monthMissing(year, k + 1) ? null : monthValue(sc, yi, k + 1)));
    }
    // City-wide seasonal averages come straight from summary_seasonal.csv
    if (sc.type === "city" && data.seasonal.length === 12) return data.seasonal.map((r) => Number(r.avg_per_year));
    return MONTHS.map((_, k) => sum(FULL_YEARS.map((y) => monthValue(sc, yearIdx(y), k + 1))) / FULL_YEARS.length);
  }

  function totalFor(sc, year, month) {
    const series = yearlySeries(sc, month);
    return year === "all" ? sum(series) : series[yearIdx(year)] || 0;
  }

  // Reports in a neighborhood for the current year / month filters (for the map)
  function ntaCount(p) {
    if (state.year === "all" && !state.month) return p.rat_count;
    return totalFor({ type: "nta", id: p.nta2020 }, state.year, state.month);
  }

  function ntaChange(p) {
    if (!state.month) return p.change_pct;
    const s = yearlySeries({ type: "nta", id: p.nta2020 }, state.month);
    return pct(s[yearIdx(2010)], s[yearIdx(2016)]);
  }

  function densityBreaks() {
    const base = state.year === "all" ? BREAKS_ALL : BREAKS_YEAR;
    return state.month ? base.map((b) => b * MONTH_BREAK_FACTOR) : base;
  }

  // Human-readable description of the active filters, e.g. "Brooklyn · 2014 · July"
  function contextLabel(includePlace = true) {
    const parts = [];
    if (includePlace) parts.push(scopeName());
    parts.push(state.year === "all" ? "2010-2017" : state.year === PARTIAL_YEAR ? "2017 (Jan-Sep)" : String(state.year));
    if (state.month) parts.push(MONTHS_LONG[state.month - 1]);
    return parts.join(" · ");
  }

  /* ------------------------------------------------------------------
     KPIs (all computed from the data for the active filters)
     ------------------------------------------------------------------ */

  function animateNumber(node, to, format) {
    const from = Number(node.dataset.value);
    node.dataset.value = String(to);
    if (!Number.isFinite(from) || reducedMotion.matches || from === to) {
      node.textContent = format(to);
      return;
    }
    const start = performance.now(), dur = 380;
    const step = (now) => {
      const t = Math.min(1, (now - start) / dur);
      const e = 1 - Math.pow(1 - t, 3);
      node.textContent = format(from + (to - from) * e);
      if (t < 1 && node.dataset.value === String(to)) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  function setText(id, text) {
    const node = $(id);
    if (node) node.textContent = text;
  }

  function renderKPIs() {
    const sc = scope();
    const { year, month } = state;
    const est = isEstimate(sc) && (month || false);
    const targets = {};

    // 1. Reports for the active filters
    const total = totalFor(sc, year, month);
    setText("kpi-total-label", sc.type === "city" && year === "all" && !month ? "Total reports" : "Reports");
    animateNumber($("kpi-total"), total, (v) => (est ? "≈ " : "") + fmt.format(Math.round(v)));
    setText("kpi-total-sub", sc.type === "city" && year === "all" && !month ? "Jan 2010 - Sep 2017" : contextLabel());

    // 2. Change: 2010 → 2016 (all years), or year over year for a selected year
    let a, b, label, sub;
    if (year === "all" || year === 2010) {
      const s = yearlySeries(sc, month);
      a = s[yearIdx(2010)]; b = s[yearIdx(2016)];
      label = "Change 2010 → 2016";
    } else if (year === PARTIAL_YEAR) {
      // Compare like with like: Jan-Sep 2016 vs Jan-Sep 2017
      const months = month ? (month <= LAST_PARTIAL_MONTH ? [month] : []) : [1, 2, 3, 4, 5, 6, 7, 8, 9];
      a = months.length ? sum(months.map((m) => monthValue(sc, yearIdx(2016), m))) : null;
      b = months.length ? sum(months.map((m) => monthValue(sc, yearIdx(2017), m))) : null;
      label = month ? "Change 2016 → 2017" : "Change 2016 → 2017 (Jan-Sep)";
    } else {
      const s = yearlySeries(sc, month);
      a = s[yearIdx(year - 1)]; b = s[yearIdx(year)];
      label = `Change ${year - 1} → ${year}`;
    }
    const change = a === null || b === null ? null : pct(a, b);
    setText("kpi-change-label", label + (month ? ` · ${MONTHS[month - 1]}` : ""));
    animateNumber($("kpi-change"), change === null ? NaN : change, (v) => (Number.isFinite(v) ? signedPct(v) : "-"));
    // Short place name ("NYC") so the caption fits inside the card
    const place = sc.type === "city" ? "NYC" : scopeName();
    sub = a === null || b === null ? "No data for this period" : `${fmt.format(a)} → ${fmt.format(b)} reports · ${place}`;
    setText("kpi-change-sub", sub);
    $("kpi-change-card").title = "Show the change map";

    // 3. Peak year (full years) for the place (and month)
    const ys = yearlySeries(sc, month);
    let peakY = FULL_YEARS[0];
    FULL_YEARS.forEach((y) => { if ((ys[yearIdx(y)] || 0) > (ys[yearIdx(peakY)] || 0)) peakY = y; });
    setText("kpi-peak-year", String(peakY));
    let peakSub = `${est ? "≈ " : ""}${fmt.format(ys[yearIdx(peakY)] || 0)} reports`;
    if (year !== "all") {
      if (year === PARTIAL_YEAR) peakSub = "2017 is partial (Jan-Sep)";
      else {
        const rank = FULL_YEARS.slice().sort((p, q) => (ys[yearIdx(q)] || 0) - (ys[yearIdx(p)] || 0)).indexOf(year) + 1;
        peakSub = `${year} ranks #${rank} of ${FULL_YEARS.length} years`;
      }
    }
    setText("kpi-peak-year-sub", peakSub);
    targets.year = peakY;
    $("kpi-peak-year-card").title = `Show ${peakY} on the map`;

    // 4. Peak month for the place and year
    const ms = monthlySeries(sc, year);
    let peakM = 0;
    ms.forEach((v, k) => { if ((v || 0) > (ms[peakM] || 0)) peakM = k; });
    setText("kpi-peak-month", MONTHS_LONG[peakM]);
    setText("kpi-peak-month-hint", year === "all" ? "seasonal avg." : `in ${year}`);
    const approx = isEstimate(sc) ? "≈ " : "";
    let monthSub = year === "all"
      ? `${approx}${fmt.format(Math.round(ms[peakM] || 0))} reports on average`
      : `${approx}${fmt.format(ms[peakM] || 0)} reports`;
    if (month) {
      const share = sum(ms) > 0 ? ((ms[month - 1] || 0) / sum(ms)) * 100 : 0;
      monthSub = `${MONTHS[month - 1]} = ${fmt1.format(share)}% of the year`;
    }
    setText("kpi-peak-month-sub", monthSub);
    targets.month = peakM + 1;
    $("kpi-peak-month-card").title = `Filter to ${MONTHS_LONG[peakM]}`;

    // 5. Top neighborhood in the place, or the rank of the selected neighborhood
    const ranked = data.ntas
      .filter((p) => isResidential(p.ntatype))
      .map((p) => ({ p, count: ntaCount(p) }))
      .sort((p, q) => q.count - p.count);

    if (sc.type === "nta") {
      const p = data.ntas[data.ntaIndex[sc.id]];
      setText("kpi-top-label", "Rank in NYC");
      setText("kpi-top-hint", "by report count");
      if (!isResidential(p.ntatype)) {
        setText("kpi-top-nta", "-");
        setText("kpi-top-nta-sub", "Non-residential area (not ranked)");
      } else {
        const rank = ranked.findIndex((r) => r.p.nta2020 === sc.id) + 1;
        const byDensity = ranked.slice().sort((p1, q1) => q1.count / q1.p.area_km2 - p1.count / p1.p.area_km2);
        const dRank = byDensity.findIndex((r) => r.p.nta2020 === sc.id) + 1;
        setText("kpi-top-nta", `#${rank} of ${ranked.length}`);
        setText("kpi-top-nta-sub", `#${dRank} by density · ${fmt1.format(ntaCount(p) / p.area_km2)} / km²`);
      }
      $("kpi-top-nta").title = "";
      targets.nta = null;
      $("kpi-top-card").title = "Zoom to this neighborhood";
    } else {
      const pool = sc.type === "borough" ? ranked.filter((r) => r.p.boroname === sc.boro) : ranked;
      const top = pool[0];
      setText("kpi-top-label", sc.type === "borough" ? `Top in ${sc.boro}` : "Top neighborhood");
      setText("kpi-top-hint", "report count");
      setText("kpi-top-nta", top ? top.p.ntaname : "-");
      $("kpi-top-nta").title = top ? `${top.p.ntaname}, ${top.p.boroname}` : "";
      setText("kpi-top-nta-sub", top ? `${top.p.boroname} · ${est ? "≈ " : ""}${fmt.format(top.count)} reports` : "No reports");
      targets.nta = top ? top.p.nta2020 : null;
      $("kpi-top-card").title = top ? `Select ${top.p.ntaname} on the map` : "";
    }

    state.kpiTargets = targets;
  }

  /* ------------------------------------------------------------------
     Map
     ------------------------------------------------------------------ */

  function classColor(value, breaks, scale) {
    for (let i = 0; i < breaks.length; i++) if (value < breaks[i]) return scale[i];
    return scale[scale.length - 1];
  }

  // The map is filtered by borough; a selected neighborhood is highlighted, not isolated
  const inBorough = (p) => !state.borough || p.boroname === state.borough;

  function featureStyle(feature) {
    const p = feature.properties;
    const t = T();
    const dim = !inBorough(p);
    const style = { weight: 0.7, color: t.stroke, opacity: dim ? 0.4 : 1, fillOpacity: 0.88 };

    if (!isResidential(p.ntatype)) {
      Object.assign(style, { fillColor: t.naFill, color: t.naStroke, weight: 0.8, fillOpacity: state.mode === "heatmap" ? 0.3 : 0.75 });
    } else if (state.mode === "heatmap") {
      Object.assign(style, { fillOpacity: 0, color: t.heatOutline, weight: 0.6 });
    } else if (state.mode === "change") {
      const c = ntaChange(p);
      style.fillColor = c === null || c === undefined || Number.isNaN(c) ? t.naFill : classColor(c, CHANGE_BREAKS, t.change);
    } else {
      style.fillColor = classColor(ntaCount(p) / p.area_km2, densityBreaks(), t.density);
    }

    if (dim) style.fillOpacity *= state.theme === "dark" ? 0.1 : 0.18;
    return style;
  }

  function tooltipHTML(p) {
    const boroColor = T().boroughs[p.boroname] || T().muted;
    const row = (label, value) => `<div class="tt__row"><span>${label}</span><span>${value}</span></div>`;
    const est = state.month ? "≈ " : "";
    let html =
      `<div class="tt__name">${escapeHTML(p.ntaname)}</div>` +
      `<div class="tt__boro"><i style="background:${boroColor}"></i>${escapeHTML(p.boroname)}</div>`;

    if (state.mode === "change") {
      const s = yearlySeries({ type: "nta", id: p.nta2020 }, state.month);
      const tag = state.month ? ` (${MONTHS[state.month - 1]})` : "";
      html +=
        row(`Reports 2010${tag}`, est + fmt.format(state.month ? s[yearIdx(2010)] : p.count_2010 || 0)) +
        row(`Reports 2016${tag}`, est + fmt.format(state.month ? s[yearIdx(2016)] : p.count_2016 || 0)) +
        row("Change", signedPct(ntaChange(p)));
    } else {
      const count = ntaCount(p);
      html +=
        row(`Reports (${escapeHTML(contextLabel(false))})`, est + fmt.format(count)) +
        row("Density", `${est}${fmt1.format(count / p.area_km2)} / km²`);
    }
    if (!isResidential(p.ntatype)) html += `<div class="tt__note">Non-residential area (park, airport, cemetery, etc.) - not rated</div>`;
    html += `<div class="tt__hint">${state.nta === p.nta2020 ? "Click again to deselect" : "Click to filter the dashboard"}</div>`;
    return html;
  }

  function initMap() {
    map = L.map("map", { zoomSnap: 0.25, minZoom: 9, maxZoom: 16 });

    // Panes: labels (Esri fallback) and the outline overlays sit above the polygons and
    // never take pointer events, so hovering is never disturbed by re-ordering layers.
    [["labels", 450], ["selectPane", 460], ["hoverPane", 470]].forEach(([name, z]) => {
      map.createPane(name);
      map.getPane(name).style.zIndex = z;
      map.getPane(name).style.pointerEvents = "none";
    });

    basemapGroup = L.layerGroup().addTo(map);
    setBasemap();

    geoLayer = L.geoJSON(data.geo, { style: featureStyle }).addTo(map);
    hoverLayer = L.layerGroup().addTo(map);
    selectLayer = L.layerGroup().addTo(map);

    // One shared tooltip that follows the cursor
    hoverTip = L.tooltip({ direction: "top", offset: [0, -16], className: "nta-tooltip", opacity: 1 });

    const featureOf = (e) => (e.propagatedFrom || e.layer).feature;
    geoLayer.on("mouseover", (e) => {
      hoveredFeature = featureOf(e);
      drawHover();
      hoverTip.setLatLng(e.latlng).setContent(tooltipHTML(hoveredFeature.properties));
      if (!map.hasLayer(hoverTip)) hoverTip.addTo(map);
      const node = hoverTip.getElement();
      if (node) node.style.setProperty("--tt-accent", T().boroughs[hoveredFeature.properties.boroname] || NYC.liberty);
    });
    geoLayer.on("mousemove", (e) => hoverTip.setLatLng(e.latlng));
    geoLayer.on("mouseout", () => {
      hoveredFeature = null;
      hoverLayer.clearLayers();
      hoverTip.remove();
    });
    geoLayer.on("click", (e) => selectNta(featureOf(e).properties.nta2020));

    fitToNYC(false);

    // Keep the map sized to its grid cell; until the user pans/zooms, keep NYC fitted.
    const mapEl = $("map");
    ["mousedown", "wheel", "touchstart", "keydown"].forEach((ev) =>
      mapEl.addEventListener(ev, () => (userMoved = true), { passive: true })
    );
    new ResizeObserver(debounce(() => (userMoved ? map.invalidateSize() : fitToScope(false)), 80)).observe(mapEl);

    legendControl = L.control({ position: "bottomright" });
    legendControl.onAdd = () => {
      const div = L.DomUtil.create("div", "map-legend");
      L.DomEvent.disableClickPropagation(div);
      return div;
    };
    legendControl.addTo(map);
  }

  function drawHover() {
    hoverLayer.clearLayers();
    if (!hoveredFeature) return;
    L.geoJSON(hoveredFeature, {
      pane: "hoverPane",
      interactive: false,
      style: { color: T().ink, weight: 2, fill: false, opacity: 1 }, // hover = ink 2px
    }).addTo(hoverLayer);
  }

  function drawSelection() {
    selectLayer.clearLayers();
    if (!state.nta) return;
    const feat = data.geo.features[data.ntaIndex[state.nta]];
    // Dark halo under a taxi-yellow 3px outline keeps the selection visible on any fill
    L.geoJSON(feat, { pane: "selectPane", interactive: false, style: { color: NYC.ink, weight: 6, opacity: 0.55, fill: false } }).addTo(selectLayer);
    L.geoJSON(feat, { pane: "selectPane", interactive: false, style: { color: NYC.taxi, weight: 3, opacity: 1, fill: false } }).addTo(selectLayer);
  }

  function setBasemap() {
    basemapGroup.clearLayers();
    const dark = state.theme === "dark";
    const osm = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

    if (CARTO_API_KEY) {
      // CartoDB Positron (light) / Dark Matter (dark)
      const style = dark ? "dark_all" : "light_all";
      L.tileLayer(`https://basemaps.cartocdn.com/rastertiles/${style}/{z}/{x}/{y}{r}.png?key=${encodeURIComponent(CARTO_API_KEY)}`, {
        attribution: `${osm} &copy; <a href="https://carto.com/attributions">CARTO</a>`,
        maxZoom: 20,
      }).addTo(basemapGroup);
      return;
    }

    // Keyless fallback: Esri Light Gray / Dark Gray Canvas (base + labels)
    const esri = "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/";
    const name = dark ? "World_Dark_Gray" : "World_Light_Gray";
    const attribution = 'Tiles &copy; <a href="https://www.esri.com/">Esri</a> - Esri, HERE, Garmin, &copy; OpenStreetMap contributors';
    L.tileLayer(`${esri}${name}_Base/MapServer/tile/{z}/{y}/{x}`, { attribution, maxZoom: 16 }).addTo(basemapGroup);
    L.tileLayer(`${esri}${name}_Reference/MapServer/tile/{z}/{y}/{x}`, { pane: "labels", maxZoom: 16, opacity: 0.75 }).addTo(basemapGroup);
  }

  function fitToNYC(animate) {
    map.invalidateSize();
    map.fitBounds(geoLayer.getBounds(), { padding: [10, 10], animate: !!animate && !reducedMotion.matches });
  }

  // Zoom to the selected borough, or back to the whole city
  function fitToScope(animate) {
    if (!state.borough) return fitToNYC(animate);
    const b = L.latLngBounds([]);
    geoLayer.eachLayer((l) => { if (l.feature.properties.boroname === state.borough) b.extend(l.getBounds()); });
    map.invalidateSize();
    if (animate && !reducedMotion.matches) map.flyToBounds(b, { padding: [16, 16], duration: 0.6 });
    else map.fitBounds(b, { padding: [16, 16], animate: false });
  }

  function heatPoints() {
    const { year, month, borough } = state;
    const out = [];
    for (let k = 0; k < data.heat.length; k++) {
      const p = data.heat[k];
      if (year !== "all" && p[2] !== year) continue;
      if (month && p[3] !== month) continue;
      if (borough) {
        const i = data.heatNta[k];
        if (i < 0 || data.ntas[i].boroname !== borough) continue;
      }
      out.push([p[0], p[1], 1]);
    }
    return out;
  }

  function updateHeat() {
    const pts = heatPoints();
    const max = (state.year === "all" ? HEAT_MAX_ALL : HEAT_MAX_YEAR) * (state.month ? HEAT_MONTH_FACTOR : 1);
    if (!heatLayer) heatLayer = L.heatLayer([], Object.assign({ max }, HEAT_OPTIONS));
    // Leaflet.heat 0.2.0 crashes if setOptions / setLatLngs run while the layer is not
    // on the map (it reads map._animating), so always add the layer first.
    if (!map.hasLayer(heatLayer)) heatLayer.addTo(map);
    heatLayer.setOptions({ max });
    heatLayer.setLatLngs(pts);
    return pts.length;
  }

  let heatCount = 0;

  function updateMap() {
    // Restyle the polygons first so the map always reflects the active mode
    geoLayer.setStyle(featureStyle);
    try {
      if (state.mode === "heatmap") heatCount = updateHeat();
      else if (heatLayer && map.hasLayer(heatLayer)) map.removeLayer(heatLayer);
    } catch (err) {
      console.error("Heatmap update failed", err);
    }
    drawSelection();
    drawHover();
    renderLegend();
    if (hoveredFeature && map.hasLayer(hoverTip)) hoverTip.setContent(tooltipHTML(hoveredFeature.properties));
  }

  function renderLegend() {
    const t = T();
    const div = legendControl.getContainer();
    const row = (color, label) => {
      const sw = color
        ? `<span class="map-legend__swatch" style="background:${color}"></span>`
        : `<span class="map-legend__swatch" style="background:${t.naFill};border-color:${t.naStroke}"></span>`;
      return `<div class="map-legend__row">${sw}<span>${label}</span></div>`;
    };
    const naRow = `<div class="map-legend__sep"></div>${row(null, "Parks, airports, cemeteries")}`;
    const filterTag = [state.borough, state.month ? MONTHS_LONG[state.month - 1] : null].filter(Boolean).join(" · ");
    const filterHTML = filterTag ? `<div class="map-legend__filter">${escapeHTML(filterTag)}</div>` : "";
    let html = "";

    if (state.mode === "density") {
      const breaks = densityBreaks();
      const n = t.density.length;
      const f = (v) => fmtMax1.format(v);
      html += `<div class="map-legend__title">Reports per km²</div>`;
      html += `<div class="map-legend__sub">${escapeHTML(contextLabel(false))}${state.month ? " · ≈" : ""}</div>${filterHTML}`;
      for (let i = n - 1; i >= 0; i--) {
        let label;
        if (i === 0) label = `< ${f(breaks[0])}`;
        else if (i === n - 1) label = `≥ ${f(breaks[i - 1])}`;
        else label = `${f(breaks[i - 1])} - ${f(breaks[i])}`;
        html += row(t.density[i], label);
      }
      html += naRow;
    } else if (state.mode === "heatmap") {
      html += `<div class="map-legend__title">Report intensity</div>`;
      html += `<div class="map-legend__sub">Kernel density · ${escapeHTML(contextLabel(false))}</div>${filterHTML}`;
      html += `<div class="map-legend__gradient" style="background:linear-gradient(to right, rgba(247,181,0,0), #F7B500, #FF6319, #EE352E)"></div>`;
      html += `<div class="map-legend__scale"><span>Low</span><span>High</span></div>`;
      html += `<div class="map-legend__sub" style="margin:4px 0 0">${fmt.format(heatCount)} reports shown</div>`;
    } else {
      html += `<div class="map-legend__title">Change in reports</div>`;
      html += `<div class="map-legend__sub">2010 → 2016${state.month ? " · ≈" : ""}</div>${filterHTML}`;
      for (let i = t.change.length - 1; i >= 0; i--) html += row(t.change[i], CHANGE_LABELS[i]);
      html += naRow;
    }
    div.innerHTML = html;
  }

  /* ------------------------------------------------------------------
     Charts
     ------------------------------------------------------------------ */

  function hatchPattern(stripe, bg) {
    const c = document.createElement("canvas");
    c.width = c.height = 8;
    const ctx = c.getContext("2d");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, 8, 8);
    ctx.strokeStyle = stripe;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, 8); ctx.lineTo(8, 0);
    ctx.moveTo(-2, 2); ctx.lineTo(2, -2);
    ctx.moveTo(6, 10); ctx.lineTo(10, 6);
    ctx.stroke();
    return ctx.createPattern(c, "repeat");
  }

  const compactTick = (v) => (v >= 1000 ? `${fmtMax1.format(v / 1000)}k` : fmt.format(v));

  function applyChartDefaults() {
    const t = T();
    Chart.defaults.font.family = '"Figtree", system-ui, sans-serif';
    Chart.defaults.font.size = window.innerHeight < 850 ? 11 : 12;
    Chart.defaults.font.weight = 500;
    Chart.defaults.color = t.muted;
    Chart.defaults.maintainAspectRatio = false;
    Chart.defaults.responsive = true;
    // Only change the duration: replacing the whole default animation object drops the
    // color/number interpolators Chart.js needs and breaks animated updates.
    Chart.defaults.animation.duration = reducedMotion.matches ? 0 : 350;
    Chart.defaults.plugins.legend.labels.boxWidth = 9;
    Chart.defaults.plugins.legend.labels.boxHeight = 9;
  }

  function tooltipTheme() {
    const dark = state.theme === "dark";
    return {
      backgroundColor: dark ? "#F2F0EA" : "#16181D",
      titleColor: dark ? "#16181D" : "#FFFFFF",
      bodyColor: dark ? "#16181D" : "#FFFFFF",
      footerColor: dark ? "#3A3E46" : "#C9CCD2",
      padding: 9,
      cornerRadius: 8,
      boxPadding: 4,
      titleFont: { weight: 700 },
      footerFont: { weight: 500, size: 10.5 },
    };
  }

  function baseScales(yTitle) {
    const t = T();
    return {
      x: { grid: { display: false }, border: { color: t.axis }, ticks: { color: t.muted } },
      y: {
        beginAtZero: true,
        grid: { color: t.grid, drawTicks: false },
        border: { display: false },
        ticks: { color: t.muted, callback: compactTick, maxTicksLimit: 4, padding: 6 },
        title: { display: true, text: yTitle, color: t.muted, font: { size: 10.5, weight: 600 } },
      },
    };
  }

  // Dashed line for segments that end in the partial year
  const partialSegment = { borderDash: (ctx) => (YEARS[ctx.p1DataIndex] === PARTIAL_YEAR ? [5, 4] : undefined) };

  // Shades the selected year on the line chart
  const yearBandPlugin = {
    id: "yearBand",
    beforeDatasetsDraw(chart) {
      if (state.year === "all") return;
      const i = yearIdx(state.year);
      const x = chart.scales.x, area = chart.chartArea;
      const step = x.getPixelForValue(1) - x.getPixelForValue(0);
      const cx = x.getPixelForValue(i);
      const ctx = chart.ctx;
      ctx.save();
      ctx.fillStyle = hexToRgba(NYC.taxi, state.theme === "dark" ? 0.16 : 0.22);
      ctx.fillRect(cx - step / 2, area.top, step, area.bottom - area.top);
      ctx.restore();
    },
  };

  const pointerOnHover = (evt, elements) => {
    evt.native.target.style.cursor = elements.length ? "pointer" : "default";
  };

  /* --- Chart 1: yearly trend (click a bar to pick / clear the year) --- */

  function yearlyStyle(values) {
    const t = T();
    const hatch = hatchPattern(NYC.liberty, t.card);
    const hatchActive = hatchPattern(NYC.ink, NYC.taxi);
    const anySelected = state.year !== "all";
    return {
      data: values,
      backgroundColor: YEARS.map((y) => {
        const active = state.year === y;
        if (y === PARTIAL_YEAR) return active ? hatchActive : hatch;
        if (active) return NYC.taxi;
        return anySelected ? hexToRgba(NYC.liberty, 0.55) : NYC.liberty;
      }),
      borderColor: YEARS.map((y) => (state.year === y ? t.ink : y === PARTIAL_YEAR ? NYC.liberty : "transparent")),
      borderWidth: YEARS.map((y) => (state.year === y || y === PARTIAL_YEAR ? 1.5 : 0)),
    };
  }

  function initYearlyChart() {
    charts.yearly = new Chart($("chart-yearly"), {
      type: "bar",
      data: {
        labels: YEARS.map((y) => (y === PARTIAL_YEAR ? `${y}*` : String(y))),
        datasets: [{ label: "Reports", borderRadius: 5, borderSkipped: false, maxBarThickness: 46, data: [] }],
      },
      options: {
        scales: baseScales("Reports"),
        plugins: {
          legend: { display: false },
          tooltip: Object.assign(tooltipTheme(), {
            callbacks: {
              title: (items) => {
                const y = YEARS[items[0].dataIndex];
                return `${y === PARTIAL_YEAR ? `${y} (Jan-Sep only)` : y}${state.month ? ` · ${MONTHS_LONG[state.month - 1]}` : ""}`;
              },
              label: (item) => ` ${isEstimate(scope()) && state.month ? "≈ " : ""}${fmt.format(item.raw ?? 0)} reports`,
              afterLabel: (item) => {
                const i = item.dataIndex;
                if (i === 0 || YEARS[i] === PARTIAL_YEAR) return "";
                const vals = item.dataset.data;
                return ` ${signedPct(pct(vals[i - 1], vals[i]))} vs ${YEARS[i - 1]}`;
              },
              footer: (items) => (state.year === YEARS[items[0].dataIndex] ? "Click to show all years" : "Click to filter to this year"),
            },
          }),
        },
        onClick: (evt, elements) => {
          if (!elements.length) return;
          const y = YEARS[elements[0].index];
          stopPlay();
          setYear(state.year === y ? "all" : y);
        },
        onHover: pointerOnHover,
      },
    });
  }

  /* --- Chart 2: seasonal pattern (click a bar to pick / clear the month) --- */

  function seasonalStyle(values) {
    const t = T();
    return {
      data: values,
      backgroundColor: MONTHS.map((_, k) => {
        const m = k + 1;
        const base = SEASON[k] === "Summer" ? NYC.orange : NYC.liberty;
        if (state.month === m) return NYC.taxi;
        return state.month ? hexToRgba(base, 0.45) : base;
      }),
      borderColor: MONTHS.map((_, k) => (state.month === k + 1 ? t.ink : "transparent")),
      borderWidth: MONTHS.map((_, k) => (state.month === k + 1 ? 1.5 : 0)),
    };
  }

  function initSeasonalChart() {
    charts.seasonal = new Chart($("chart-seasonal"), {
      type: "bar",
      data: {
        labels: MONTHS,
        datasets: [{ label: "Reports", borderRadius: 5, borderSkipped: false, maxBarThickness: 34, data: [] }],
      },
      options: {
        scales: baseScales("Avg. reports"),
        plugins: {
          legend: { display: false },
          tooltip: Object.assign(tooltipTheme(), {
            callbacks: {
              title: (items) => `${MONTHS_LONG[items[0].dataIndex]} · ${SEASON[items[0].dataIndex]}`,
              label: (item) => {
                if (item.raw === null) return " No data (2017 ends in September)";
                const approx = isEstimate(scope()) ? "≈ " : "";
                return state.year === "all"
                  ? ` ${approx}${fmt.format(Math.round(item.raw))} reports on average (2010-2016)`
                  : ` ${approx}${fmt.format(item.raw)} reports in ${state.year}`;
              },
              footer: (items) => (state.month === items[0].dataIndex + 1 ? "Click to show all months" : "Click to filter to this month"),
            },
          }),
        },
        onClick: (evt, elements) => {
          if (!elements.length) return;
          const m = elements[0].index + 1;
          setMonth(state.month === m ? null : m);
        },
        onHover: pointerOnHover,
      },
    });
  }

  /* --- Chart 3: boroughs (click a line / legend entry) or the selected neighborhood --- */

  function boroughDatasets() {
    const colors = T().boroughs;
    const totals = {};
    BOROUGHS.forEach((b) => (totals[b] = sum(yearlySeries({ type: "borough", boro: b }, null))));
    return BOROUGHS.slice()
      .sort((a, b) => totals[b] - totals[a]) // legend reads largest first
      .map((b) => {
        const focus = !state.borough || state.borough === b;
        const color = colors[b];
        return {
          label: b,
          data: yearlySeries({ type: "borough", boro: b }, state.month),
          borderColor: focus ? color : hexToRgba(color, 0.25),
          backgroundColor: focus ? color : hexToRgba(color, 0.25),
          borderWidth: state.borough === b ? 3.5 : focus ? 2.25 : 1.5,
          pointRadius: YEARS.map((y) => (state.year === y && focus ? 5 : focus ? 2.5 : 0)),
          pointHoverRadius: 6,
          pointHitRadius: 10,
          tension: 0.25,
          segment: partialSegment,
          order: state.borough === b ? 0 : 1,
        };
      });
  }

  function ntaDataset() {
    const p = data.ntas[data.ntaIndex[state.nta]];
    const color = T().boroughs[p.boroname] || NYC.liberty;
    const counts = yearlySeries({ type: "nta", id: state.nta }, state.month);
    return {
      label: p.ntaname,
      data: counts,
      _area: p.area_km2,
      borderColor: color,
      backgroundColor: hexToRgba(color, 0.14),
      fill: true,
      borderWidth: 2.75,
      pointRadius: YEARS.map((y) => (state.year === y ? 6 : 3.5)),
      pointHoverRadius: 7,
      pointHitRadius: 12,
      pointBackgroundColor: YEARS.map((y) => (state.year === y ? NYC.taxi : color)),
      pointBorderColor: YEARS.map((y) => (state.year === y ? T().ink : T().card)),
      pointBorderWidth: 1.5,
      tension: 0.25,
      segment: partialSegment,
    };
  }

  function initNtaChart() {
    charts.nta = new Chart($("chart-nta"), {
      type: "line",
      data: { labels: YEARS.map((y) => (y === PARTIAL_YEAR ? `${y}*` : String(y))), datasets: [] },
      plugins: [yearBandPlugin],
      options: {
        interaction: { mode: "index", intersect: false },
        scales: baseScales("Reports"),
        plugins: {
          legend: {
            position: "right",
            labels: { usePointStyle: true, pointStyle: "circle", padding: 9, color: T().ink, font: { size: 11, weight: 600 } },
            // Clicking a legend entry filters the dashboard to that borough
            onClick: (evt, item) => setBorough(state.borough === item.text ? null : item.text),
            onHover: (evt) => (evt.native.target.style.cursor = "pointer"),
            onLeave: (evt) => (evt.native.target.style.cursor = "default"),
          },
          tooltip: Object.assign(tooltipTheme(), {
            itemSort: (a, b) => (b.raw || 0) - (a.raw || 0),
            filter: (item) => item.raw !== null,
            callbacks: {
              title: (items) => {
                const y = YEARS[items[0].dataIndex];
                return `${y === PARTIAL_YEAR ? `${y} (Jan-Sep only)` : y}${state.month ? ` · ${MONTHS_LONG[state.month - 1]}` : ""}`;
              },
              label: (item) => {
                const ds = item.dataset;
                const approx = state.month ? "≈ " : "";
                if (ds._area) return ` ${approx}${fmt.format(item.raw ?? 0)} reports · ${fmt1.format((item.raw || 0) / ds._area)} / km²`;
                return ` ${ds.label}: ${approx}${fmt.format(item.raw ?? 0)}`;
              },
              footer: () => (state.nta ? "Click a point to filter to that year" : "Click a line to filter to that borough"),
            },
          }),
        },
        onClick: (evt) => {
          const chart = charts.nta;
          if (state.nta) {
            const hit = chart.getElementsAtEventForMode(evt, "nearest", { intersect: false, axis: "x" }, false)[0];
            if (hit) {
              stopPlay();
              const y = YEARS[hit.index];
              setYear(state.year === y ? "all" : y);
            }
            return;
          }
          const hit = chart.getElementsAtEventForMode(evt, "nearest", { intersect: true }, false)[0]
            || chart.getElementsAtEventForMode(evt, "nearest", { intersect: false, axis: "xy" }, false)[0];
          if (hit) {
            const b = chart.data.datasets[hit.datasetIndex].label;
            setBorough(state.borough === b ? null : b);
          }
        },
        onHover: (evt) => (evt.native.target.style.cursor = "pointer"),
      },
    });
  }

  function updateCharts(mode) {
    const sc = scope();

    // Chart 1
    Object.assign(charts.yearly.data.datasets[0], yearlyStyle(yearlySeries(sc, state.month)));
    el.chart1Sub.textContent = `${scopeName(sc)}${state.month ? ` · ${MONTHS[state.month - 1]} only` : ""}${isEstimate(sc) && state.month ? " · ≈" : ""}`;
    el.chart1Sub.title = el.chart1Sub.textContent;
    charts.yearly.options.scales.y.title.text = state.month ? `${MONTHS[state.month - 1]} reports` : "Reports";
    charts.yearly.update(mode);

    // Chart 2
    const ms = monthlySeries(sc, state.year);
    Object.assign(charts.seasonal.data.datasets[0], seasonalStyle(ms));
    const when = state.year === "all" ? "avg. / month 2010-16" : `per month, ${state.year}${state.year === PARTIAL_YEAR ? " (Jan-Sep)" : ""}`;
    el.chart2Sub.textContent = `${when} · ${scopeName(sc)}${isEstimate(sc) ? " ≈" : ""}`;
    el.chart2Sub.title = isEstimate(sc) ? "Monthly figures for boroughs and neighborhoods are estimated from report locations" : "";
    charts.seasonal.options.scales.y.title.text = state.year === "all" ? "Avg. reports" : "Reports";
    const avgOf = (season) => {
      const vals = ms.filter((v, k) => SEASON[k] === season && v !== null);
      return vals.length ? sum(vals) / vals.length : 0;
    };
    const winter = avgOf("Winter");
    setText("season-badge-text", winter > 0 ? `Summer ≈ ${fmt1.format(avgOf("Summer") / winter)}× winter` : "Summer vs winter: n/a");
    charts.seasonal.update(mode);

    // Chart 3
    const chart = charts.nta;
    if (!state.nta) {
      chart.data.datasets = boroughDatasets();
      chart.options.plugins.legend.display = true;
      el.chart3Title.textContent = state.borough ? `${state.borough} vs other boroughs` : "Reports by borough";
      el.chart3Title.title = "";
      chart.canvas.setAttribute("aria-label", "Line chart of yearly reports per borough");
      el.resetBtn.hidden = !state.borough;
      el.resetLabel.textContent = "All boroughs";
      el.chart3Hint.hidden = !!state.borough;
      el.chart3HintText.textContent = "Click a borough line";
    } else {
      const p = data.ntas[data.ntaIndex[state.nta]];
      chart.data.datasets = [ntaDataset()];
      chart.options.plugins.legend.display = false;
      el.chart3Title.textContent = `${p.ntaname}, ${p.boroname}`;
      el.chart3Title.title = `${p.ntaname}, ${p.boroname}: yearly reports`;
      chart.canvas.setAttribute("aria-label", `Line chart of yearly reports in ${p.ntaname}, ${p.boroname}`);
      el.resetBtn.hidden = false;
      el.resetLabel.textContent = state.borough ? `Back to ${state.borough}` : "Show boroughs";
      el.chart3Hint.hidden = true;
    }
    chart.options.scales.y.title.text = state.month ? `${MONTHS[state.month - 1]} reports` : "Reports";
    chart.update(mode);
  }

  // Re-color every chart for the active theme
  function restyleCharts() {
    applyChartDefaults();
    Object.values(charts).forEach((chart) => {
      const yTitle = chart.options.scales.y.title.text;
      chart.options.scales = baseScales(yTitle);
      Object.assign(chart.options.plugins.tooltip, tooltipTheme());
    });
    charts.nta.options.plugins.legend.labels.color = T().ink;
    updateCharts("none");
  }

  /* ------------------------------------------------------------------
     Filter dropdowns in the header
     ------------------------------------------------------------------ */

  // Fill the static dropdowns once (borough, year, month)
  function buildFilterOptions() {
    const opt = (value, label) => `<option value="${escapeHTML(value)}">${escapeHTML(label)}</option>`;
    el.fBorough.innerHTML = opt("", "All boroughs") + BOROUGHS.map((b) => opt(b, b)).join("");
    el.fYear.innerHTML = opt("all", "All years") + YEARS.map((y) => opt(y, y === PARTIAL_YEAR ? `${y} (Jan-Sep)` : String(y))).join("");
    el.fMonth.innerHTML = opt("", "All months") + MONTHS_LONG.map((m, k) => opt(k + 1, m)).join("");
  }

  // Neighborhood list: only the chosen borough, otherwise grouped by borough
  let ntaOptionsFor = null;
  function buildNtaOptions() {
    const key = state.borough || "*";
    if (ntaOptionsFor === key) return;
    ntaOptionsFor = key;
    const opt = (p) => {
      const tag = isResidential(p.ntatype) ? "" : " (park / non-residential)";
      return `<option value="${escapeHTML(p.nta2020)}">${escapeHTML(p.ntaname + tag)}</option>`;
    };
    const byName = (p, q) => p.ntaname.localeCompare(q.ntaname);
    let html = `<option value="">All neighborhoods</option>`;
    if (state.borough) {
      html += data.ntas.filter((p) => p.boroname === state.borough).sort(byName).map(opt).join("");
    } else {
      BOROUGHS.forEach((b) => {
        html += `<optgroup label="${escapeHTML(b)}">${data.ntas.filter((p) => p.boroname === b).sort(byName).map(opt).join("")}</optgroup>`;
      });
    }
    el.fNta.innerHTML = html;
  }

  // Sync the dropdowns with the current filters
  function renderFilters() {
    buildNtaOptions();
    el.fBorough.value = state.borough || "";
    el.fNta.value = state.nta || "";
    el.fYear.value = String(state.year);
    el.fMonth.value = state.month ? String(state.month) : "";

    $("dd-borough").classList.toggle("is-set", !!state.borough);
    $("dd-nta").classList.toggle("is-set", !!state.nta);
    $("dd-year").classList.toggle("is-set", state.year !== "all");
    $("dd-month").classList.toggle("is-set", !!state.month);

    // Show the full value on hover when the text is truncated
    [el.fBorough, el.fNta, el.fYear, el.fMonth].forEach((s) => {
      const o = s.options[s.selectedIndex];
      s.title = o ? o.text : "";
    });

    el.fReset.hidden = !(state.borough || state.nta || state.year !== "all" || state.month);
    el.filterLive.textContent = `Showing ${contextLabel()}`;
  }

  function bindFilters() {
    buildFilterOptions();
    el.fBorough.addEventListener("change", () => setBorough(el.fBorough.value || null));
    el.fNta.addEventListener("change", () => {
      const id = el.fNta.value;
      if (!id) return setPlace(state.borough, null);
      const boro = data.ntas[data.ntaIndex[id]].boroname;
      setPlace(state.borough && state.borough !== boro ? null : state.borough, id);
    });
    el.fYear.addEventListener("change", () => {
      stopPlay();
      setYear(el.fYear.value === "all" ? "all" : Number(el.fYear.value));
    });
    el.fMonth.addEventListener("change", () => setMonth(el.fMonth.value ? Number(el.fMonth.value) : null));
    el.fReset.addEventListener("click", resetAll);
  }

  /* ------------------------------------------------------------------
     Year control (subway line)
     ------------------------------------------------------------------ */

  function buildStations() {
    el.stations.innerHTML = YEARS.map((y) => {
      const partial = y === PARTIAL_YEAR;
      const label = partial ? `${y}*` : String(y);
      const aria = partial ? `Show ${y} (January to September only)` : `Show ${y}`;
      return `<button type="button" class="station${partial ? " station--partial" : ""}" data-year="${y}" aria-pressed="false" aria-label="${aria}" title="${partial ? "2017 covers Jan-Sep only" : y}">
          <span class="station__zone"><span class="station__dot"></span></span>
          <span class="station__label">${label}</span>
        </button>`;
    }).join("");

    el.stations.querySelectorAll(".station").forEach((btn) =>
      btn.addEventListener("click", () => {
        stopPlay();
        setYear(Number(btn.dataset.year));
      })
    );

    // Arrow keys move along the line
    el.stations.addEventListener("keydown", (e) => {
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
      e.preventDefault();
      stopPlay();
      const first = YEARS[0], last = YEARS[YEARS.length - 1];
      const cur = state.year === "all" ? (e.key === "ArrowLeft" ? last + 1 : first - 1) : state.year;
      let next = cur;
      if (e.key === "ArrowLeft") next = Math.max(first, cur - 1);
      if (e.key === "ArrowRight") next = Math.min(last, cur + 1);
      if (e.key === "Home") next = first;
      if (e.key === "End") next = last;
      setYear(next);
      const btn = el.stations.querySelector(`[data-year="${next}"]`);
      if (btn) btn.focus();
    });
  }

  function updateYearUI() {
    const isAll = state.year === "all";
    el.stations.classList.toggle("all-lit", isAll);
    el.stations.querySelectorAll(".station").forEach((btn) => {
      const active = Number(btn.dataset.year) === state.year;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-pressed", String(active));
    });
    el.allBtn.classList.toggle("is-active", isAll);
    el.allBtn.setAttribute("aria-pressed", String(isAll));
    el.yearLive.textContent = isAll ? "Showing all years, 2010 to 2017" : `Showing ${state.year}`;
  }

  /* ------------------------------------------------------------------
     Filter setters - every change refreshes the whole dashboard
     ------------------------------------------------------------------ */

  function refresh(opts = {}) {
    updateYearUI();
    updateMap();
    updateCharts(opts.chartMode);
    renderKPIs();
    renderFilters();
    if (opts.zoom) {
      userMoved = false;
      fitToScope(true);
    }
  }

  function setYear(year) {
    state.year = year;
    refresh();
  }

  function setMonth(month) {
    state.month = month;
    refresh();
  }

  function setPlace(borough, nta) {
    const zoom = borough !== state.borough;
    state.borough = borough;
    state.nta = nta;
    refresh({ zoom });
  }

  function setBorough(borough) {
    const keepNta = state.nta && borough && data.ntas[data.ntaIndex[state.nta]].boroname === borough;
    setPlace(borough, keepNta ? state.nta : null);
  }

  // Clicking a neighborhood selects it; clicking it again goes back up one level
  function selectNta(id) {
    if (state.nta === id) return setPlace(state.borough, null);
    const boro = data.ntas[data.ntaIndex[id]].boroname;
    const borough = state.borough && state.borough !== boro ? null : state.borough;
    setPlace(borough, id);
  }

  function resetAll() {
    stopPlay();
    state.year = "all";
    state.month = null;
    setPlace(null, null);
  }

  function setMode(mode) {
    state.mode = mode;
    document.querySelectorAll(".segmented__btn").forEach((b) => {
      const active = b.dataset.mode === mode;
      b.classList.toggle("is-active", active);
      b.setAttribute("aria-pressed", String(active));
    });
    // The change map is fixed to 2010 -> 2016, so the timeline is disabled there
    const changeMode = mode === "change";
    el.timeline.classList.toggle("is-disabled", changeMode);
    el.timeline.querySelectorAll("button").forEach((b) => (b.disabled = changeMode));
    if (changeMode) stopPlay();
    updateMap();
  }

  function startPlay() {
    if (state.mode === "change") setMode("density");
    const last = YEARS[YEARS.length - 1];
    const first = state.year === "all" || state.year >= last ? YEARS[0] : state.year + 1;
    state.playing = true;
    el.playBtn.classList.add("is-playing");
    el.playBtn.setAttribute("aria-label", "Pause year animation");
    el.playBtn.title = "Pause year animation";
    setYear(first);
    state.playTimer = setInterval(() => {
      if (state.year >= last) return stopPlay();
      setYear(state.year + 1);
    }, PLAY_INTERVAL_MS);
  }

  function stopPlay() {
    state.playing = false;
    clearInterval(state.playTimer);
    state.playTimer = null;
    el.playBtn.classList.remove("is-playing");
    el.playBtn.setAttribute("aria-label", "Play year animation");
    el.playBtn.title = "Play year animation";
  }

  /* ------------------------------------------------------------------
     Theme (light "Subway Tile" / dark "Subway at Night")
     ------------------------------------------------------------------ */

  function storedTheme() {
    try {
      const v = localStorage.getItem(THEME_KEY);
      return v === "light" || v === "dark" ? v : null;
    } catch (e) {
      return null;
    }
  }

  function updateThemeToggle() {
    const label = `Switch to ${state.theme === "dark" ? "light" : "dark"} mode`;
    el.themeToggle.setAttribute("aria-label", label);
    el.themeToggle.title = label;
  }

  function applyTheme(theme, persist) {
    state.theme = theme;
    document.documentElement.setAttribute("data-theme", theme);
    if (persist) {
      try { localStorage.setItem(THEME_KEY, theme); } catch (e) { /* storage unavailable */ }
    }
    updateThemeToggle();
    if (!map) return; // data not loaded yet
    setBasemap();
    updateMap();
    restyleCharts();
    renderFilters();
  }

  function bindTheme() {
    updateThemeToggle();
    el.themeToggle.addEventListener("click", () => applyTheme(state.theme === "dark" ? "light" : "dark", true));
    // Follow the system setting until the user makes an explicit choice
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = (e) => { if (!storedTheme()) applyTheme(e.matches ? "dark" : "light", false); };
    if (mq.addEventListener) mq.addEventListener("change", onChange);
    else if (mq.addListener) mq.addListener(onChange);
  }

  /* ------------------------------------------------------------------
     Controls & boot
     ------------------------------------------------------------------ */

  function bindControls() {
    document.querySelectorAll(".segmented__btn").forEach((b) => b.addEventListener("click", () => setMode(b.dataset.mode)));
    el.allBtn.addEventListener("click", () => { stopPlay(); setYear("all"); });
    el.playBtn.addEventListener("click", () => (state.playing ? stopPlay() : startPlay()));
    bindFilters();
    el.resetBtn.addEventListener("click", () => {
      if (state.nta) setPlace(state.borough, null);
      else setPlace(null, null);
    });

    // Clickable KPI cards
    $("kpi-change-card").addEventListener("click", () => setMode("change"));
    $("kpi-peak-year-card").addEventListener("click", () => {
      if (state.kpiTargets.year) { stopPlay(); setYear(state.kpiTargets.year); }
    });
    $("kpi-peak-month-card").addEventListener("click", () => {
      if (state.kpiTargets.month) setMonth(state.kpiTargets.month);
    });
    $("kpi-top-card").addEventListener("click", () => {
      if (state.kpiTargets.nta) return selectNta(state.kpiTargets.nta);
      if (state.nta) {
        userMoved = true;
        const layer = geoLayer.getLayers().find((l) => l.feature.properties.nta2020 === state.nta);
        if (layer) map.flyToBounds(layer.getBounds(), { padding: [60, 60], maxZoom: 14, duration: reducedMotion.matches ? 0 : 0.6 });
      }
    });

    // Escape steps back: neighborhood -> borough -> city
    document.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      if (document.querySelector("dialog[open]")) return; // Esc only closes the pop-up
      if (state.nta) setPlace(state.borough, null);
      else if (state.borough) setPlace(null, null);
    });
  }

  function showStatus(message, isError) {
    const box = $("map-status");
    $("map-status-text").textContent = message;
    box.classList.toggle("is-error", !!isError);
    box.classList.remove("is-hidden");
  }

  // "About" pop-up with the credits: opens from the info button; closes with the
  // close button, Esc (native <dialog> behavior) or a click on the blurred backdrop.
  function bindAbout() {
    const dlg = $("about-dialog");
    const openBtn = $("info-btn");
    if (!dlg || !openBtn) return;
    openBtn.addEventListener("click", () => {
      if (typeof dlg.showModal === "function") dlg.showModal();
      else dlg.setAttribute("open", "");
    });
    $("about-close").addEventListener("click", () => dlg.close());
    // A click whose target is the <dialog> itself landed on the backdrop
    dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); });
    dlg.addEventListener("close", () => openBtn.focus());
  }

  async function init() {
    renderIcons();
    bindTheme();
    bindAbout();
    const params = new URLSearchParams(location.search);
    const th = params.get("theme");
    if (th === "light" || th === "dark") applyTheme(th, false);

    if (location.protocol === "file:") {
      showStatus("This dashboard loads data with fetch(), so it must be served over HTTP. Open the project folder in VS Code and start Live Server.", true);
      return;
    }
    try {
      await loadData();
    } catch (err) {
      console.error(err);
      showStatus(`Data could not be loaded: ${err.message}. Make sure the output/ folder is next to index.html and the site is served (e.g. VS Code Live Server).`, true);
      return;
    }

    applyChartDefaults();
    buildStations();
    initMap();
    initYearlyChart();
    initSeasonalChart();
    initNtaChart();
    bindControls();

    // Optional deep link, e.g. ?mode=heatmap&year=2016&month=7&borough=Brooklyn&nta=BK0301&theme=dark
    const y = Number(params.get("year"));
    if (YEARS.includes(y)) state.year = y;
    const mo = Number(params.get("month"));
    if (mo >= 1 && mo <= 12) state.month = mo;
    const b = params.get("borough");
    if (BOROUGHS.includes(b)) state.borough = b;
    const n = params.get("nta");
    if (n && data.ntaIndex[n] !== undefined) state.nta = n;
    const m = params.get("mode");
    if (["density", "heatmap", "change"].includes(m)) state.mode = m;

    setMode(state.mode);
    refresh({ chartMode: "none" });
    $("map-status").classList.add("is-hidden");
    requestAnimationFrame(() => fitToScope(false));
  }

  init();
})();
