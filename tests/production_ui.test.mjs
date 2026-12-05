import assert from "node:assert/strict";
import { test } from "node:test";
import { productionAnsicht } from "../web/js/production.js";

class Element {
  constructor(tag) { this.tag = tag; this.children = []; this.pauses = 0; }
  append(item) { this.children.push(item); }
  replaceChildren() { this.children = []; }
  setAttribute() {}
  removeAttribute(name) { delete this[name]; }
  pause() { this.pauses++; }
  load() {}
}
const document = { createElement: tag => new Element(tag) };
const flatten = el => [el, ...el.children.flatMap(flatten)];
const button = (session, label) => flatten(session.el).find(n => n.tag === "button" && n.textContent === label);
const audio = session => flatten(session.el).find(n => n.tag === "audio");
const run = {status: "succeeded", validated: true, run_id: "mock", audio_url: "/mock.wav"};

test("mount is inert, standard path without Live", async () => {
  let calls = 0;
  const session = productionAnsicht({ document, api: {mode:"mock", create: async () => {calls++; return run;}} });
  assert.equal(calls, 0);
  assert.equal(audio(session).autoplay, false);
  await button(session, "Song erstellen").onclick();
  assert.equal(calls, 1);
  assert.equal(audio(session).src, "/mock.wav");
  assert.equal(button(session, "In Ableton öffnen").hidden, true);
  session.destroy();
  assert.equal(audio(session).src, undefined);
});

test("production starts with a prepared file when no pilot is configured", async () => {
  const requests = [];
  const session = productionAnsicht({ document, api: {
    mode: "real", capabilities: async () => ({ pilot_title: null }),
    create: async data => { requests.push(data); return run; },
  } });
  const create = button(session, "Song erstellen");
  const file = flatten(session.el).find(n => n.type === "file");
  await Promise.resolve();
  assert.equal(create.disabled, true);
  file.files = [{ text: async () => '{"brief":{},"plan":{},"preview_brief":{},"preview_plan":{}}' }];
  file.onchange();
  assert.equal(create.disabled, false);
  await create.onclick();
  assert.deepEqual(requests, [{ brief: {}, plan: {}, preview_brief: {}, preview_plan: {}, mode: "full" }]);
  assert.equal(audio(session).src, "/mock.wav");
  session.destroy();
});

test("catalog reference starts production without a pilot or file", async () => {
  let request;
  const session = productionAnsicht({ document, api: {
    mode: "real", capabilities: async () => ({ pilot_title: null }),
    create: async data => { request = data; return run; },
  } });
  const create = button(session, "Song erstellen");
  const input = flatten(session.el).find(n => n.tag === "textarea");
  input.value = 'wie „Friction Detected“';
  input.oninput();
  assert.equal(create.disabled, false);
  await create.onclick();
  assert.deepEqual(request, { prompt: input.value, mode: "full" });
  session.destroy();
});

test("a suggested song type starts a preview with the chosen catalog version", async () => {
  let request;
  const favorite = { title: "Friction Detected", release: "Maintenance", path: "Alben/song.mp3",
    styles: ["funk", "club"] };
  const session = productionAnsicht({ document, api: {
    mode: "real", capabilities: async () => ({ pilot_title: null }),
    discover: async () => ({ favorites: [favorite], rated: [], styles: {
      funk: { label: "Bass-Funk", description: "Versetzte Kick" },
      club: { label: "Club-Edit", description: "Durchgehende Kick" },
    } }),
    create: async data => { request = data; return run; },
  } });
  await Promise.resolve();
  const idea = flatten(session.el).find(n => n.tag === "button" &&
    n.children.some(child => child.textContent === "Bass-Funk"));
  idea.onclick();
  await button(session, "Preview erstellen").onclick();
  assert.deepEqual(request, { prompt: "wie „Friction Detected“", reference_path: favorite.path,
    variant: "funk", mode: "preview" });
  session.destroy();
});

test("late response ignored on destroy", async () => {
  let resolve, signal;
  const session = productionAnsicht({document, api:{mode:"mock", create: (_, s) => {signal=s; return new Promise(r => {resolve=r;});}}});
  const pending = button(session,"Song erstellen").onclick();
  session.destroy();
  assert.equal(signal.aborted, true);
  resolve(run);
  await pending;
  assert.equal(audio(session).src, undefined);
});

test("optional bundle and validated return", async () => {
  let valid = false;
  const session = productionAnsicht({document, api:{
    mode:"mock", create:async()=>run, exportAbleton:async()=>({validated:true, mode:"import_bundle",export_id:"e"}),
    checkReturn:async()=>({validated:valid,export_id:"e"}),
    importAbleton:async()=>({...run,run_id:"returned",audio_url:"/return.wav"})
  }});
  await button(session,"Song erstellen").onclick();
  await button(session,"In Ableton öffnen").onclick();
  await button(session,"Ableton-Eingang prüfen").onclick();
  assert.equal(button(session,"Ableton-Fassung übernehmen").hidden,true);
  valid = true;
  await button(session,"Ableton-Eingang prüfen").onclick();
  assert.equal(button(session,"Ableton-Fassung übernehmen").hidden,false);
  await button(session,"Ableton-Fassung übernehmen").onclick();
  assert.equal(audio(session).src,"/return.wav");
  session.destroy();
});
