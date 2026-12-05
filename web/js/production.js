// Signal Room session; API is supplied by the K08 integration, not by this module.
export function productionAnsicht({ api = null, document: doc = globalThis.document } = {}) {
  const controller = new AbortController();
  const el = doc.createElement("section");
  el.className = "production-session";
  let destroyed = false, busy = false, run = null, exchange = null, ready = false;
  const node = (tag, text, parent = el) => {
    const item = doc.createElement(tag);
    if (text) item.textContent = text;
    parent.append(item);
    return item;
  };
  node("h2", "Song erstellen");
  const prepared = typeof api?.capabilities === "function";
  const discovery = typeof api?.discover === "function" ? node("div") : null;
  let original = null;
  if (discovery) discovery.className = "production-discovery";
  const prompt = node("textarea");
  prompt.placeholder = prepared ? 'z. B. wie „Friction Detected“' : "Wie soll dein Song klingen?";
  prompt.setAttribute("aria-label", prepared ? "Katalogreferenz" : "Songbeschreibung");
  const advanced = prepared ? node("details") : null;
  if (advanced) node("summary", "Produktionsdatei laden", advanced);
  const label = prepared ? node("label", "Vorbereitete Produktionsdatei (JSON)", advanced) : null;
  const file = prepared ? node("input", "", label) : null;
  if (file) {
    file.type = "file";
    file.accept = ".json,application/json";
    file.setAttribute("aria-describedby", "production-file-help");
    const help = node("small", "Vollsong: brief, plan, preview_brief und preview_plan. Preview: brief und plan.", advanced);
    help.id = "production-file-help";
  }
  let pilotTitle = null;
  const status = node("p", "Produktion: nicht verfügbar");
  status.setAttribute("role", "status");
  const error = node("p", "");
  error.setAttribute("role", "alert");
  const actions = node("div");
  actions.className = "production-actions";
  const preview = discovery ? node("button", "Preview erstellen", actions) : null;
  const create = node("button", "Song erstellen", actions);
  const resultTitle = node("h3");
  resultTitle.hidden = true;
  const audio = node("audio");
  audio.controls = true;
  audio.preload = "none";
  audio.autoplay = false;
  const revision = node("textarea");
  revision.placeholder = "Was möchtest du verbessern?";
  revision.setAttribute("aria-label", "Verbesserungswunsch");
  const improve = node("button", "Verbessern");
  const like = node("button", "Gefällt mir");
  const save = node("button", "In Katalog übernehmen");
  const open = node("button", "In Ableton öffnen");
  const returned = node("button", "Ableton-Fassung übernehmen");
  const details = node("details");
  node("summary", "Details", details);
  const mode = node("select", "", details);
  mode.setAttribute("aria-label", "Produktionsumfang");
  for (const name of ["full", "preview"]) {
    const option = node("option", name === "full" ? "Vollsong" : "Preview", mode);
    option.value = name;
  }
  mode.value = "full";
  mode.hidden = Boolean(discovery);
  const info = node("pre", "", details);
  const check = node("button", "Ableton-Eingang prüfen", details);

  const available = api && ["mock", "real"].includes(api.mode) && typeof api.create === "function";
  const method = name => available && typeof api[name] === "function";
  let selected = null, selectedStyle = null, selectedPrompt = "", updateDiscovery = null;
  function sync() {
    create.disabled = !available || busy || (prepared && !pilotTitle && !file.files?.length &&
      !prompt.value?.trim());
    if (preview) preview.disabled = create.disabled;
    audio.hidden = !run;
    revision.hidden = improve.hidden = !run || !method("revise") || Boolean(run.references?.title);
    like.hidden = !run || !method("like");
    save.hidden = !run || !method("save");
    improve.disabled = busy || !method("revise");
    like.disabled = busy || !method("like");
    save.disabled = busy || !method("save") || api.mode !== "real";
    open.hidden = !run || !method("exportAbleton");
    open.disabled = busy;
    returned.hidden = !run || !ready || !method("importAbleton");
    returned.disabled = busy;
    check.hidden = !exchange || !method("checkReturn");
    check.disabled = busy;
  }
  status.textContent = prepared ? "Produktionskonfiguration wird geprüft …" :
    available ? "Produktion: " + (api.mode === "mock" ? "Mock – Testbetrieb" : "Real") : "Produktion: nicht verfügbar";
  function stop() {
    audio.pause();
    audio.removeAttribute("src");
    audio.load();
  }
  function setRun(next) {
    if (!next || next.status !== "succeeded" || next.validated !== true ||
        typeof next.run_id !== "string" || typeof next.audio_url !== "string" ||
        !next.audio_url.startsWith("/") || next.audio_url.startsWith("//")) {
      throw new Error("Kein validiertes abspielbares Ergebnis");
    }
    stop();
    run = next;
    exchange = null;
    ready = false;
    audio.src = run.audio_url;
    resultTitle.hidden = !run.references?.title;
    resultTitle.textContent = run.references?.title ?
      `${run.references.variant || "Variation"} zu ${run.references.title}` : "";
    info.textContent = JSON.stringify({ references: run.references ?? null,
      report: run.report ?? null, backend: run.backend ?? null,
      blind_pairs: run.blind_pairs ?? null }, null, 2);
  }
  async function action(fn, accept) {
    if (busy || destroyed) return;
    busy = true;
    error.textContent = "";
    sync();
    try {
      const result = await fn(controller.signal);
      if (!destroyed) accept(result);
    } catch (e) {
      if (!destroyed) error.textContent = e?.message || "Aktion fehlgeschlagen";
    } finally {
      busy = false;
      if (!destroyed) sync();
    }
  }
  const start = scope => action(async signal => {
    const selectedFile = file?.files?.[0];
    let data = { prompt: prompt.value };
    if (selected && prompt.value === selectedPrompt) {
      data.reference_path = selected.path;
      if (selectedStyle) data.variant = selectedStyle;
    }
    if (selectedFile) {
      try {
        data = JSON.parse(await selectedFile.text());
      } catch {
        throw new Error("Die Produktionsdatei muss gültiges JSON enthalten.");
      }
      if (!data || typeof data !== "object" || Array.isArray(data) ||
          !["brief", "preview_brief"].some(key => Object.hasOwn(data, key))) {
        throw new Error("Die Produktionsdatei braucht einen Brief und den passenden Songplan.");
      }
    }
    if (signal.aborted) return;
    return api.create({ ...data, mode: scope }, signal);
  }, setRun);
  create.onclick = () => start(discovery ? "full" : mode.value);
  if (preview) preview.onclick = () => start("preview");
  improve.onclick = () => action(signal => api.revise(run.run_id, revision.value, signal), setRun);
  like.onclick = () => action(signal => api.like(run.run_id, signal), () => { status.textContent += " · Gefällt mir erfasst"; });
  save.onclick = () => action(signal => api.save(run.run_id, signal), () => { status.textContent += " · Übernommen"; });
  open.onclick = () => action(signal => api.exportAbleton(run.run_id, signal), result => {
    if (!result || result.validated !== true || !result.export_id) throw new Error("Ableton-Export nicht validiert");
    if (result.mode === "set" && result.project_file?.endsWith(".als")) {
      status.textContent = "Ableton-Set: " + result.project_file;
    } else if (result.mode === "import_bundle") {
      status.textContent = "Ableton-Importpaket (kein gespeichertes Set): " + (result.instructions || "WAV/MIDI ab 1.1.1 importieren");
    } else if (result.mode === "live_editable" && result.project_file == null) {
      status.textContent = "Live-Set editierbar, nicht als ALS gespeichert";
    } else throw new Error("Kein bestätigtes Set oder Importpaket");
    exchange = result;
    ready = false;
  });
  check.onclick = () => action(signal => api.checkReturn(exchange.export_id, signal), result => {
    ready = result?.validated === true && result.export_id === exchange.export_id;
    if (!ready) throw new Error("Noch kein validierter Ableton-Eingang");
  });
  returned.onclick = () => action(signal => api.importAbleton(exchange.export_id, signal), setRun);
  if (file) {
    file.onchange = () => {
      if (file.files?.length && selected) {
        selected = selectedStyle = null;
        prompt.value = "";
        updateDiscovery?.();
      }
      sync();
    };
    prompt.oninput = () => {
      if (prompt.value !== selectedPrompt) {
        selected = selectedStyle = null;
        updateDiscovery?.();
      }
      sync();
    };
    api.capabilities(controller.signal).then(result => {
      if (destroyed) return;
      pilotTitle = result.pilot_title;
      status.textContent = pilotTitle ? "Vorbereiteter Song: " + pilotTitle : "";
      sync();
    }).catch(e => {
      if (!destroyed) status.textContent = e.message || "Produktionskonfiguration nicht erreichbar.";
    });
  }
  if (discovery) {
    const favoritesTitle = node("h3", "Deine Lieblingssongs", discovery);
    const favorites = node("div", "", discovery);
    favorites.className = "production-favorites";
    const ideaHeader = node("div", "", discovery);
    ideaHeader.className = "production-idea-header";
    node("h3", "Songideen", ideaHeader);
    const shuffle = node("button", "Andere Ideen", ideaHeader);
    shuffle.hidden = true;
    const ideas = node("div", "", discovery);
    ideas.className = "production-ideas";
    const current = node("p", "", discovery);
    current.setAttribute("role", "status");
    original = node("audio", "", discovery);
    original.controls = true;
    original.preload = "none";
    original.setAttribute("aria-label", "Referenz anhören");
    original.hidden = true;
    api.discover(controller.signal).then(({ favorites: liked, rated, styles }) => {
      if (destroyed) return;
      const pool = [...liked, ...rated];
      const visible = liked.length ? liked : rated;
      favoritesTitle.textContent = liked.length ? "Deine Lieblingssongs" : "Gut bewertete Songs";
      favoritesTitle.hidden = !visible.length;
      ideaHeader.hidden = !pool.length;
      let offset = 0;
      const cards = [];
      function choose(song, style = null) {
        if (selected?.path !== song.path) {
          original.pause();
          original.src = "/api/audio?pfad=" + encodeURIComponent(song.path);
        }
        selected = song;
        selectedStyle = style;
        selectedPrompt = `wie „${song.title}“`;
        prompt.value = selectedPrompt;
        file.value = "";
        updateDiscovery();
        sync();
      }
      visible.forEach(song => {
        const card = node("button", "", favorites);
        card.className = "production-favorite";
        if (song.cover) {
          const cover = node("img", "", card);
          cover.src = "/api/bild?pfad=" + encodeURIComponent(song.cover);
          cover.alt = "";
          cover.loading = "lazy";
        }
        node("strong", song.title, card);
        node("small", song.release, card);
        cards.push([song, card]);
        card.onclick = () => { offset = 0; choose(song); };
      });
      updateDiscovery = () => {
        ideas.replaceChildren();
        for (const [song, card] of cards) {
          card.setAttribute("aria-pressed", String(song.path === selected?.path));
        }
        original.hidden = !selected;
        if (!selected) {
          original.pause();
          original.removeAttribute("src");
          original.load();
        }
        current.textContent = selected ?
          `${selected.title} · ${selectedStyle ? styles[selectedStyle].label : "Originaltempo"}` : "";
        if (!pool.length) return;
        const used = new Set();
        const candidates = [...pool.slice(offset), ...pool.slice(0, offset)];
        const diverse = candidates.filter(song => {
          if (used.has(song.release)) return false;
          used.add(song.release);
          return true;
        });
        const suggestions = selected && !offset ? Array(4).fill(selected) :
          [...new Set([...diverse, ...candidates])].concat(Array(3).fill(candidates[0])).slice(0, 4);
        const shown = new Set();
        suggestions.forEach(song => {
          const key = song.styles.find(style => !shown.has(style));
          if (!key) return;
          shown.add(key);
          const card = node("button", "", ideas);
          card.setAttribute("aria-pressed", String(selected?.path === song.path && selectedStyle === key));
          node("strong", styles[key].label, card);
          node("small", song.title, card);
          node("span", styles[key].description, card);
          card.onclick = () => { offset = 0; choose(song, key); };
        });
      };
      shuffle.hidden = pool.length < 2;
      shuffle.onclick = () => { offset = (offset + Math.min(4, pool.length - 1)) % pool.length || 1; updateDiscovery(); };
      updateDiscovery();
    }).catch(() => {
      if (!destroyed) discovery.hidden = true;
    });
  }
  sync();
  return { el, destroy() {
    if (destroyed) return;
    destroyed = true;
    controller.abort();
    if (file) file.onchange = null;
    prompt.oninput = null;
    for (const item of [create, preview, improve, like, save, open, check, returned]) {
      if (item) item.onclick = null;
    }
    if (original) {
      original.pause();
      original.removeAttribute("src");
      original.load();
    }
    stop();
    run = exchange = null;
  } };
}
