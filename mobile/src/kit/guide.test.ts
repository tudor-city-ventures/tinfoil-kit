import { expect, test } from "@jest/globals";

import { catalog, MODEL } from "./catalog";
import {
  bytesToGet,
  ESSENTIALS,
  INFO,
  listOf,
  MAP,
  mapBytes,
  owed,
  PACKS,
  packPart,
  planned,
  switchOne,
  switchPack,
  tick,
  ticked,
  packBooks,
  RECOMMENDED,
  sizeOf,
  TOPICS,
  topicsOf,
  essentials,
} from "./guide";
import { place } from "./places";

const gb = (ids: string[]) => ids.reduce((n, id) => n + sizeOf(id), 0) / 1e9;

test("every download has its page: topics, what it is, why, what's inside and what it answers", () => {
  const topics = new Set(TOPICS.map((t) => t.id));
  for (const id of [MAP, MODEL.id, ...catalog.map((b) => b.id)]) {
    const i = INFO[id];
    expect([id, !!i]).toEqual([id, true]);
    expect(i.topics.length).toBeGreaterThan(0);
    for (const t of i.topics) expect(topics.has(t)).toBe(true);
    expect(new Set(i.topics).size).toBe(i.topics.length);
    for (const text of [i.about, i.why, i.by, ...i.inside, ...i.asks]) expect(text.trim()).toBe(text);
    expect(i.about.length).toBeGreaterThan(10);
    expect(i.why.length).toBeGreaterThan(10);
    expect(i.inside.length).toBeGreaterThanOrEqual(3);
    expect(i.asks.length).toBeGreaterThanOrEqual(1);
    for (const ask of i.asks) expect(ask.endsWith("?")).toBe(true);
  }
  // and nothing the catalog doesn't have
  for (const id of Object.keys(INFO))
    expect([id, id === MAP || id === MODEL.id || catalog.some((b) => b.id === id)]).toEqual([id, true]);
});

test("every topic has downloads for it", () => {
  for (const t of TOPICS) expect([t.id, listOf({ topic: t.id, sort: "recommended" }).length > 0]).toEqual([t.id, true]);
});

test("the essentials and the packs: each book in one place, the essentials in none of the packs", () => {
  const all = [...ESSENTIALS, ...PACKS.flatMap((p) => p.books)];
  expect(new Set(all).size).toBe(all.length);
  for (const id of all) expect([id, catalog.some((b) => b.id === id)]).toEqual([id, true]);
  expect(essentials().map((b) => b.id)).toEqual(ESSENTIALS);
  for (const p of PACKS) expect(packBooks(p).length).toBe(p.books.length);
});

test("about the sizes Travis was told: 3.2 GB of essentials, and each pack", () => {
  const told = { medicine: 3.4, survival: 10.4, food: 5.2, repair: 12.7, wikipedia: 3, school: 12.8 };
  expect(PACKS.map((p) => p.id).sort()).toEqual(Object.keys(told).sort());
  // the weekly refresh moves each book's size a little
  const share = [gb(ESSENTIALS) / 3.2, ...PACKS.map((p) => gb(p.books) / told[p.id as keyof typeof told])];
  for (const x of share) expect(Math.abs(x - 1)).toBeLessThan(0.15);
});

test("the full list: every book once, by topic, by words, smallest first or by name", () => {
  expect([...RECOMMENDED].sort()).toEqual(catalog.map((b) => b.id).sort());
  expect(RECOMMENDED.slice(0, ESSENTIALS.length)).toEqual(ESSENTIALS);
  const water = listOf({ topic: "water", sort: "recommended" });
  expect(water).toContain("zimgit-water_en");
  for (const id of water) expect(topicsOf(id)).toContain("water");
  expect(listOf({ words: "radio antennas", sort: "recommended" })).toEqual(["ham.stackexchange.com_en_all"]);
  const small = listOf({ sort: "smallest" });
  for (let i = 1; i < small.length; i++) expect(sizeOf(small[i])).toBeGreaterThanOrEqual(sizeOf(small[i - 1]));
  expect(listOf({ sort: "name" })[0]).toBe("ham.stackexchange.com_en_all"); // Amateur radio Q&A
  expect(listOf({ topic: "medical", words: "nothing like this", sort: "name" })).toEqual([]);
});

test("a map's size, before its download works it out", () => {
  const alabama = mapBytes(place("us/alabama")!); // measured: 669 MB, and its road data 146 MB
  expect(alabama).toBeGreaterThan(0.45e9);
  expect(alabama).toBeLessThan(0.9e9);
  expect(mapBytes(place("italy")!)).toBeGreaterThan(3.5e9); // measured: 4.9 GB
});

test("the plan: the essentials, then each pack that's on, less what's left out, and only what the phone lacks", () => {
  const food = PACKS.find((p) => p.id === "food")!;
  const none = { off: [], packs: [], left: [], picked: {} };
  expect(planned(none)).toEqual(ESSENTIALS);
  // an essential switched off stays out till it's switched on again
  const noKnots = switchOne(none, "zimgit-knots_en", false);
  expect(planned(noKnots)).toEqual(ESSENTIALS.filter((id) => id !== "zimgit-knots_en"));
  expect(switchOne(noKnots, "zimgit-knots_en", true)).toEqual(none);
  const on = switchPack(none, food, true);
  expect(planned(on)).toEqual([...ESSENTIALS, ...food.books]);
  // the first book unticked comes out; ticked again, it's back
  const less = tick(on, food, food.books[0]);
  expect(ticked(less, food, food.books[0])).toBe(false);
  expect(planned(less)).toEqual([...ESSENTIALS, ...food.books.slice(1)]);
  expect(tick(less, food, food.books[0])).toEqual(on);
  // the last unticked switches the pack off, and the first ticked in a pack that's off takes that book alone
  const off = food.books.reduce((p, id) => tick(p, food, id), on);
  expect(off.packs).toEqual([]);
  expect(off.left).toEqual([]);
  const one = tick(none, food, food.books[2]);
  expect(planned(one)).toEqual([...ESSENTIALS, food.books[2]]);
  // a book on the phone, or on its way, adds nothing; a size picked on its page counts in its place
  const wiki = PACKS.find((p) => p.id === "wikipedia")!;
  const w = switchPack(none, wiki, true);
  expect(packPart(wiki, w, {}).bytes).toBe(2.7e9 + 273e6);
  expect(packPart(wiki, w, { wikipedia_en_all_maxi: {} }).bytes).toBe(273e6);
  expect(packPart(wiki, { ...w, picked: { wikipedia_en_all_maxi: "wikipedia_en_all_nopic" } }, {}).bytes).toBe(
    52.7e9 + 273e6,
  );
  expect(bytesToGet(ESSENTIALS, Object.fromEntries(ESSENTIALS.map((id) => [id, {}])))).toBe(0);
});

test("the room the downloads under way still need", () => {
  expect(
    owed({
      a: { status: "downloading", received: 4, total: 10 },
      b: { status: "ready", received: 10, total: 10 },
      c: { status: "failed", received: 0, total: 10 },
      "zimgit-water_en": { status: "queued", received: 0, total: 0 },
    } as never),
  ).toBe(6 + catalog.find((b) => b.id === "zimgit-water_en")!.bytes!);
});
