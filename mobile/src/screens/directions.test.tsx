import { beforeEach, expect, jest, test } from "@jest/globals";
import { act, render, screen, userEvent, waitFor } from "@testing-library/react-native";
import type { ReactNode, Ref } from "react";

import type { Found, LonLat, PhoneFix, Route, RouteMode } from "../../modules/kit-files";
import { place } from "@/kit/places";
import { getTrip, setTrip } from "@/kit/roads";
import { store } from "@/kit/store";

import { MapSearch } from "./directions";
import { MapPlaces, MapScreen } from "./map";

type Options = {
  title?: string;
  headerSearchBarOptions?: { onChangeText(e: { nativeEvent: { text: string } }): void };
};
let mockOptions: Options = {};
let mockParams: { for?: string } = {};
type MockFix = { coords: { longitude: number; latitude: number } };
const mockListeners = new Set<(at: MockFix) => void>();
type MockCamera = {
  trackUserLocation?: string;
  zoom?: number;
  pitch?: number;
  onTrackUserLocationChange?(e: { nativeEvent: { trackUserLocation: string | null } }): void;
};
let mockCamera: MockCamera = {};
const mockPush = jest.fn();
const mockBack = jest.fn();
const mockFly = jest.fn();
const mockFit = jest.fn();
const mockSpeak = jest.fn(async (_words: string) => true);
const mockPrint = jest.fn(async (_html: string, _name: string) => {});
const mockStopSpeaking = jest.fn();
// The phone's GPS while following: what it was started with, its notification's words since, and whether it stopped
type MockFollowing = { mode: string; notes: string[][]; got(f: PhoneFix): void; ended(): void; stopped: boolean };
let mockFollowing: MockFollowing | undefined;
const mockSearch = jest.fn<(file: string, words: string, near?: LonLat, limit?: number) => Promise<Found[]>>();
const mockNearest = jest.fn<(file: string, kind: string, near: LonLat, limit?: number) => Promise<Found[]>>();
const mockRoute =
  jest.fn<
    (file: string, from: LonLat, to: LonLat, mode: RouteMode, heading?: number) => Promise<Route | { error: string }>
  >();

jest.mock("expo-network", () => ({
  ...jest.requireActual<object>("expo-network"),
  useNetworkState: () => ({ isInternetReachable: true }),
}));
jest.mock("expo-router", () => ({
  router: { push: (to: string) => mockPush(to), back: () => mockBack() },
  Stack: { Screen: ({ options }: { options: Options }) => ((mockOptions = options), null) },
  useLocalSearchParams: () => mockParams,
}));
jest.mock("@/kit/maps", () => ({ ...jest.requireActual<object>("@/kit/maps"), newestDay: async () => "20261127" }));
// roads.c's answers, as the test sets them
jest.mock("../../modules/kit-files", () => ({
  ...jest.requireActual<object>("../../modules/kit-files"),
  roadsSearch: (...a: Parameters<typeof mockSearch>) => mockSearch(...a),
  roadsNearest: (...a: Parameters<typeof mockNearest>) => mockNearest(...a),
  roadsRoute: (...a: Parameters<typeof mockRoute>) => mockRoute(...a),
  roadsBuilding: () => 0.42,
  speak: (words: string) => mockSpeak(words),
  stopSpeaking: () => mockStopSpeaking(),
  canPrint: () => true,
  printHTML: (html: string, name: string) => mockPrint(html, name),
  followGPS: (mode: string, title: string, text: string, got: (f: PhoneFix) => void, ended: () => void) => {
    const f: MockFollowing = { mode, notes: [[title, text]], got, ended, stopped: false };
    mockFollowing = f;
    return { note: (t: string, x: string) => void f.notes.push([t, x]), stop: () => void (f.stopped = true) };
  },
}));
// The map as a plain view, its sources as words, the camera as where it was sent
jest.mock("@maplibre/maplibre-react-native", () => {
  const { createElement, Fragment, useImperativeHandle } = jest.requireActual<typeof import("react")>("react");
  const { Text } = jest.requireActual<typeof import("react-native")>("react-native");
  return {
    Map: (p: { testID: string; children?: ReactNode }) =>
      createElement(Fragment, null, createElement(Text, { testID: p.testID }, "map"), p.children),
    Camera: ({ ref, ...props }: MockCamera & { ref: Ref<unknown> }) => (
      useImperativeHandle(ref, () => ({ flyTo: mockFly, fitBounds: mockFit })),
      (mockCamera = props),
      null
    ),
    NativeUserLocation: () => createElement(Text, null, "(you)"),
    GeoJSONSource: ({ id }: { id: string }) => createElement(Text, null, `(${id})`),
    Layer: () => null,
    LocationManager: {
      requestPermissions: async () => true,
      addListener: (f: (at: MockFix) => void) => void mockListeners.add(f),
      removeListener: (f: (at: MockFix) => void) => void mockListeners.delete(f),
    },
  };
});
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual<{ default: object }>("react-native-safe-area-context/jest/mock").default,
);

const home = place("us/alabama")!.home;
const at = (dx: number, dy: number): LonLat => [home.lon + dx * 0.002, home.lat + dy * 0.002];
const found = (f: Partial<Found>): Found => ({
  kind: "poi",
  name: "",
  cat: "",
  place: "",
  house: "",
  street: "",
  city: "Huntsville",
  postcode: "",
  lat: home.lat,
  lon: home.lon,
  dist: null,
  ...f,
});
const hospital = found({ name: "Huntsville Hospital", cat: "amenity=hospital", lat: at(1, 2)[1], lon: at(1, 2)[0] });
const step = (s: Partial<Route["steps"][number]>): Route["steps"][number] => ({
  type: "turn",
  mod: "",
  name: "",
  ref: "",
  dest: "",
  destRef: "",
  exit: "",
  cls: "residential",
  dist: 0,
  time: 0,
  at: 0,
  ...s,
});
const route: Route = {
  mode: "car",
  dist: 1931,
  time: 250,
  from: at(0, 0),
  to: at(1, 2),
  points: [at(0, 0), at(0, 2), at(1, 2)],
  steps: [
    step({ type: "depart", bearing: 0, name: "Madison Street", dist: 450 }),
    step({ type: "turn", mod: "right", name: "Gallatin Street", dist: 200, at: 1 }),
    step({ type: "arrive", mod: "left", at: 2 }),
  ],
};
// A fix from the phone: to MapLibre's listeners, and to following along, while it is
const fix = (lonlat: LonLat) =>
  act(() => {
    [...mockListeners].forEach((l) => l({ coords: { longitude: lonlat[0], latitude: lonlat[1] } }));
    if (!mockFollowing?.stopped)
      mockFollowing?.got({ lon: lonlat[0], lat: lonlat[1], accuracy: 5, heading: -1, speed: -1 });
  });

beforeEach(async () => {
  await act(async () => {
    store.forgetRoads();
    store.forgetMap();
    store.mapReady("us/alabama", "us-alabama-20261127.pmtiles");
    setTrip({ mode: "car" });
    store.setQuiet(false);
  });
  mockParams = {};
  mockFollowing = undefined;
});

test("the map on the phone without directions offers them, then shows their download until they're ready", async () => {
  const user = userEvent.setup();
  await render(<MapPlaces />);
  expect(screen.getByText("Directions and search")).toBeOnTheScreen();
  expect(screen.getByText(/They take about \d+ MB on your phone\.$/)).toBeOnTheScreen();
  await user.press(screen.getByText("Get directions"));
  expect(store.get().roadsDownload).toEqual({ place: "us/alabama", status: "queued", received: 0, total: 0 });
  expect(screen.queryByText("Directions and search")).toBeNull(); // the map's download card in its place
  expect(screen.getByText("Waiting to download")).toBeOnTheScreen();

  await act(() => store.updateRoads({ status: "downloading", received: 4e7, total: 1.46e8 }));
  expect(screen.getByText("Downloading directions")).toBeOnTheScreen();
  expect(screen.getByText("40 MB of 146 MB")).toBeOnTheScreen();
  expect(screen.getByRole("progressbar")).toHaveAccessibilityValue({ now: 27 });
  await act(() => store.updateRoads({ status: "preparing" }));
  expect(await screen.findByText("Preparing · 42%", {}, { timeout: 3000 })).toBeOnTheScreen();
  expect(screen.getByText("Preparing directions")).toBeOnTheScreen();
  await act(() => store.updateRoads({ status: "failed", error: "Not enough free space to prepare it" }));
  await user.press(screen.getByText("Stopped: Not enough free space to prepare it. Tap to try again."));
  expect(store.get().roadsDownload).toEqual({ place: "us/alabama", status: "queued", received: 0, total: 0 });
  await user.press(screen.getByText("Stop"));
  expect(store.get().roadsDownload).toBeUndefined();

  // Over the map too, in one band, which opens the places with the whole of it; search waits for them, and says so
  await act(() => store.getRoads("us/alabama"));
  await act(() => store.updateRoads({ status: "downloading", received: 4e7, total: 1.46e8 }));
  await render(<MapScreen />);
  await user.press(screen.getByRole("button", { name: "Downloading directions, 27%" }));
  expect(mockPush).toHaveBeenLastCalledWith("/map/places");
  await user.press(screen.getByTestId("map-search"));
  expect(mockPush).not.toHaveBeenCalledWith("/map/search");
  expect(screen.getByText("Search and directions work once they're ready.")).toBeOnTheScreen();
  // Stopping a new place's map stops its directions
  await act(() => store.getMap("us/rhode-island"));
  expect(store.get().roadsDownload?.place).toBe("us/rhode-island");
  expect(screen.getByRole("button", { name: "Downloading the map" })).toBeOnTheScreen();
  await act(() => store.stopMap());
  expect(store.get().roadsDownload).toBeUndefined();
}, 20_000);

test("search finds the nearest of a kind, or what matches, near where you are, and a pick goes to the map", async () => {
  const user = userEvent.setup();
  await act(() => store.roadsReady("us/alabama", "us-alabama-2026-11-28.bin", "2026-11-28"));
  mockNearest.mockResolvedValue([found({ cat: "amenity=pharmacy", dist: 143 })]);
  mockSearch.mockResolvedValue([
    found({ kind: "address", house: "101", street: "Main Street", postcode: "35801", dist: 300 }),
    hospital,
  ]);
  await render(<MapSearch />);
  expect(mockOptions.title).toBe("Search");
  expect(screen.getByText("Nearest to Huntsville, AL")).toBeOnTheScreen(); // the map hasn't found the person yet

  await user.press(screen.getByText("Pharmacies"));
  expect(await screen.findByText("Pharmacy")).toBeOnTheScreen(); // one with no name
  expect(screen.getByText("450 ft · Huntsville")).toBeOnTheScreen();
  expect(mockNearest).toHaveBeenLastCalledWith(
    expect.stringMatching(/\/roads\/us-alabama-2026-11-28\.bin$/),
    "pharmacy",
    [home.lon, home.lat],
    20,
  );

  await act(() => mockOptions.headerSearchBarOptions!.onChangeText({ nativeEvent: { text: "101 main" } }));
  expect(await screen.findByText("101 Main Street")).toBeOnTheScreen();
  expect(screen.getByText("0.2 mi · Huntsville 35801")).toBeOnTheScreen();
  expect(screen.getByText("Hospital · Huntsville")).toBeOnTheScreen();
  expect(mockSearch).toHaveBeenLastCalledWith(expect.any(String), "101 main", [home.lon, home.lat], 20);
  await user.press(screen.getByText("Huntsville Hospital"));
  expect(getTrip()).toEqual({ mode: "car", to: hospital });
  expect(mockBack).toHaveBeenCalled();

  mockSearch.mockResolvedValue([]);
  await act(() => mockOptions.headerSearchBarOptions!.onChangeText({ nativeEvent: { text: "qwxzy" } }));
  expect(await screen.findByText("Nothing by that name")).toBeOnTheScreen();
});

test("search waits for directions, and offers them, until they're on the phone", async () => {
  await render(<MapSearch />);
  expect(screen.getByText("Directions and search")).toBeOnTheScreen();
  expect(screen.queryByText(/^Nearest/)).toBeNull();
});

test("directions from where you are, by car, bike or on foot, with each turn; or why there are none", async () => {
  const user = userEvent.setup();
  await act(() => store.roadsReady("us/alabama", "us-alabama-2026-11-28.bin", "2026-11-28"));
  await act(() => setTrip({ mode: "car", to: hospital }));
  mockRoute.mockResolvedValue(route);
  await render(<MapScreen />);
  expect(screen.getByText("Huntsville Hospital")).toBeOnTheScreen();
  expect(screen.getByText("Hospital · Huntsville")).toBeOnTheScreen();
  expect(screen.getByText("(trip-to)")).toBeOnTheScreen();
  expect(mockFly).toHaveBeenLastCalledWith(expect.objectContaining({ center: [hospital.lon, hospital.lat], zoom: 16 }));

  await user.press(screen.getByText("Directions"));
  expect(screen.getByText("Finding where you are")).toBeOnTheScreen();
  await fix(at(0, 0));
  expect(await screen.findByText("Head north on Madison Street")).toBeOnTheScreen();
  expect(screen.getByText("4 min · 1.2 mi")).toBeOnTheScreen();
  expect(screen.getByText("Turn right onto Gallatin Street")).toBeOnTheScreen();
  expect(screen.getByText("Arrive at your destination, on the left")).toBeOnTheScreen();
  expect(screen.getByText("(way)")).toBeOnTheScreen();
  expect(screen.getByText("(you)")).toBeOnTheScreen();
  expect(mockRoute).toHaveBeenLastCalledWith(expect.any(String), at(0, 0), [hospital.lon, hospital.lat], "car");
  expect(mockFit).toHaveBeenCalled();

  // On paper, to keep and save the battery: each turn, and the map they came from
  await user.press(screen.getByRole("button", { name: "Print directions" }));
  const [html, name] = mockPrint.mock.calls[0];
  expect(name).toBe("Directions to Huntsville Hospital");
  expect(html).toContain("<p>By car: 4 min, 1.2 mi.</p>");
  expect(html).toContain("<b>2.</b> Turn right onto Gallatin Street");
  expect(html).toContain("From this phone's map of Alabama.");

  mockRoute.mockResolvedValueOnce({ error: "none" });
  await user.press(screen.getByRole("button", { name: "Walk" }));
  await fix(at(0, 0));
  expect(await screen.findByText("There's no way there on foot.")).toBeOnTheScreen();
  expect(mockRoute).toHaveBeenLastCalledWith(expect.any(String), at(0, 0), [hospital.lon, hospital.lat], "foot");

  await user.press(screen.getByRole("button", { name: "Bike" }));
  await fix([-0.12, 51.5]); // London
  expect(await screen.findByText("You're outside Alabama's map, so the way can't start where you are.")).toBeTruthy();
  await user.press(screen.getByText("Choose a start"));
  expect(mockPush).toHaveBeenLastCalledWith("/map/search?for=from");

  // A start of their own, picked in search, needs no fix
  const start = found({
    kind: "place",
    name: "Five Points",
    place: "neighbourhood",
    lat: at(0, 0)[1],
    lon: at(0, 0)[0],
  });
  await act(() => setTrip({ ...getTrip(), from: start }));
  expect(await screen.findByText("Head north on Madison Street")).toBeOnTheScreen();
  expect(mockRoute).toHaveBeenLastCalledWith(expect.any(String), at(0, 0), [hospital.lon, hospital.lat], "bike");
  expect(screen.getByText("(trip-from)")).toBeOnTheScreen();
  expect(screen.queryByRole("button", { name: "Start" })).toBeNull(); // following along starts where you are

  await user.press(screen.getByRole("button", { name: "Close" }));
  expect(getTrip()).toEqual({ mode: "bike" });
  expect(screen.queryByText("Huntsville Hospital")).toBeNull();
}, 20_000);

test("picking where directions start: where you are, or a place search finds", async () => {
  const user = userEvent.setup();
  await act(() => store.roadsReady("us/alabama", "us-alabama-2026-11-28.bin", "2026-11-28"));
  const start = found({ kind: "street", name: "Madison Street" });
  await act(() => setTrip({ mode: "foot", to: hospital, going: true, from: start }));
  mockParams = { for: "from" };
  await render(<MapSearch />);
  expect(mockOptions.title).toBe("Start from");
  await user.press(screen.getByText("Where you are"));
  expect(getTrip()).toEqual({ mode: "foot", to: hospital, going: true, from: undefined });
});

test("following along: the next turn and what's left, each said as it comes unless quiet, a new way off it, and End", async () => {
  const user = userEvent.setup();
  await act(() => store.roadsReady("us/alabama", "us-alabama-2026-11-28.bin", "2026-11-28"));
  await act(() => setTrip({ mode: "car", to: hospital }));
  mockRoute.mockClear().mockResolvedValue(route);
  mockSpeak.mockClear();
  await render(<MapScreen />);
  await user.press(screen.getByText("Directions"));
  await fix(at(0, 0));
  await user.press(await screen.findByRole("button", { name: "Start" }));
  expect(screen.getByTestId("guide-card")).toBeOnTheScreen();
  expect(mockRoute).toHaveBeenCalledTimes(1); // the way already found
  // The phone's GPS, which keeps coming with the screen off, with the next turn in Android's notification
  expect(mockFollowing).toMatchObject({ mode: "car", notes: [["0.3 mi", "Turn right onto Gallatin Street"]] });
  expect(mockCamera).toMatchObject({ trackUserLocation: "course", zoom: 16.5, pitch: 50 });
  expect(screen.queryByTestId("map-search")).toBeNull();

  await fix(at(0, 0));
  expect(mockSpeak).toHaveBeenLastCalledWith(
    "Head north on Madison Street, then in 0.3 miles, turn right onto Gallatin Street",
  );
  expect(screen.getByText("0.3 mi")).toBeOnTheScreen();
  expect(screen.getByText("Turn right onto Gallatin Street")).toBeOnTheScreen();
  expect(screen.getByText("1 min · 0.4 mi")).toBeOnTheScreen();
  await fix(at(0, 1.8));
  expect(mockSpeak).toHaveBeenLastCalledWith("Turn right onto Gallatin Street");
  await fix(at(0.3, 2));
  expect(mockSpeak).toHaveBeenLastCalledWith("In 400 feet, Huntsville Hospital will be on the left");
  expect(screen.getByText("400 ft")).toBeOnTheScreen();
  expect(screen.getByText("Arrive at your destination, on the left")).toBeOnTheScreen();
  expect(mockFollowing?.notes.at(-1)).toEqual(["400 ft", "Arrive at your destination, on the left"]);

  // The person moves the map, and has it follow them again
  await act(() => mockCamera.onTrackUserLocationChange?.({ nativeEvent: { trackUserLocation: null } }));
  expect(mockCamera.trackUserLocation).toBeUndefined();
  await user.press(screen.getByRole("button", { name: "Follow where I am" }));
  expect(mockCamera.trackUserLocation).toBe("course");

  await user.press(screen.getByRole("button", { name: "Don't say each turn" }));
  expect(store.get().quiet).toBe(true);
  expect(mockStopSpeaking).toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "Say each turn" })).toBeOnTheScreen();

  // Off the way: a new one from where the person is, its words unsaid now it's quiet
  mockSpeak.mockClear();
  await fix(at(-0.5, 1));
  await fix(at(-0.5, 1));
  await waitFor(() =>
    expect(mockRoute).toHaveBeenLastCalledWith(
      expect.any(String),
      at(-0.5, 1),
      [hospital.lon, hospital.lat],
      "car",
      undefined,
    ),
  );
  await fix(at(0, 1));
  await fix(at(1, 2));
  expect(await screen.findByText("You've arrived")).toBeOnTheScreen();
  expect(screen.getAllByText("Huntsville Hospital").length).toBeGreaterThan(0);
  expect(mockSpeak).not.toHaveBeenCalled();
  expect(mockFollowing?.stopped).toBe(true); // the GPS, and its notification, done with on arriving

  await user.press(screen.getByRole("button", { name: "End" }));
  expect(getTrip()).toEqual({ mode: "car", to: hospital });
  expect(screen.getByRole("button", { name: "Directions" })).toBeOnTheScreen();
  expect(mockCamera.trackUserLocation).toBeUndefined();
  expect(mockFly).toHaveBeenLastCalledWith(expect.objectContaining({ pitch: 0, bearing: 0 }));
}, 20_000);

test("End in Android's notification ends following along, as the card's End does", async () => {
  const user = userEvent.setup();
  await act(() => store.roadsReady("us/alabama", "us-alabama-2026-11-28.bin", "2026-11-28"));
  await act(() => setTrip({ mode: "foot", to: hospital }));
  mockRoute.mockClear().mockResolvedValue({ ...route, mode: "foot" });
  await render(<MapScreen />);
  await user.press(screen.getByText("Directions"));
  await fix(at(0, 0));
  await user.press(await screen.findByRole("button", { name: "Start" }));
  expect(mockFollowing?.mode).toBe("foot");
  await act(() => mockFollowing?.ended());
  expect(getTrip()).toEqual({ mode: "foot", to: hospital });
  expect(screen.queryByTestId("guide-card")).toBeNull();
  expect(mockFollowing?.stopped).toBe(true);
});
