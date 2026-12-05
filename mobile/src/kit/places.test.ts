import { expect, test } from "@jest/globals";

import { findPlaces, places } from "./places";

const ids = (query: string) => findPlaces(query).map((place) => place.id);

test("place search matches prefixes in names and alternate names", () => {
  expect(ids("new")).toEqual(expect.arrayContaining(["us/new-york", "new-zealand"]));
  expect(ids("uk")).toContain("united-kingdom");
  expect(ids("Brooklyn")).toContain("us/new-york");
});

test("place search ignores capitalization and extra whitespace", () => {
  expect(ids("  NEW   YORK  ")).toEqual(ids("new york"));
  expect(ids("NEW YORK")).toContain("us/new-york");
});

test("every search word must match the same place", () => {
  const results = ids("new york");
  expect(results).toContain("us/new-york");
  expect(results).not.toContain("new-zealand");
});

test("an empty search returns every place", () => {
  expect(findPlaces("")).toHaveLength(places.length);
  expect(findPlaces("   ")).toHaveLength(places.length);
});
