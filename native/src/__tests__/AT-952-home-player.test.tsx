// AT-952-2b, AT-952-3a: Home's Player shows the recording it is told to, and Play starts that one.
import React from "react";
import { act, cleanup, fireEvent, render } from "@testing-library/react-native";

jest.mock("expo-router", () => ({
  useFocusEffect: jest.fn(),
  useRouter: () => ({ push: jest.fn(), navigate: jest.fn() }),
}));
jest.mock("react-native-safe-area-context", () => ({ SafeAreaView: require("react-native").View }));
jest.mock("../seams/audio", () => ({
  audio: { configure: jest.fn(() => Promise.resolve()), duration: jest.fn(() => Promise.resolve(10)), save: jest.fn() },
}));
jest.mock("../seams/library", () => ({ library: { audioUri: jest.fn(() => Promise.resolve("file://take.m4a")) } }));
let mockLoop = "all";
jest.mock("../seams/kv", () => ({
  kv: {
    get: jest.fn((key: string) => Promise.resolve(key === require("../player/loop").LOOP_KEY ? mockLoop : null)),
    set: jest.fn(() => Promise.resolve()),
  },
}));
const rec = (id: string, updatedAt: number) => ({
  id, title: `Title ${id}`, want: "", firstName: "", lines: ["Line one"], voiceId: "", voiceName: "",
  hasAudio: true, createdAt: updatedAt, updatedAt,
});
// r2 is newer, so without a selection the Player shows r2.
const mockLib = { manifestations: [rec("r1", 1), rec("r2", 2)] };
jest.mock("../seams/useLibrary", () => ({
  useLibrary: () => ({ lib: mockLib, ready: true, error: "", reload: jest.fn() }),
}));
const IDLE = { status: "idle", id: "", itemId: "", position: 0, total: 0, loop: false, note: "", progress: 0, title: "", route: "", index: 0 };
let mockNp = IDLE;
jest.mock("../player/nowPlayingStore", () => ({
  nowPlaying: { play: jest.fn(), pause: jest.fn(), resume: jest.fn(), stop: jest.fn(), subscribe: () => () => {} },
  playAll: {
    job: { id: "all", prepare: jest.fn() },
    jobAt: jest.fn((id: string) => ({ id: "all", startsAt: id, prepare: jest.fn() })),
    reset: jest.fn(),
    prepare: jest.fn(() => Promise.resolve()),
  },
  useNowPlaying: () => mockNp,
}));
jest.mock("../player/streakStore", () => ({
  streakStore: { read: jest.fn(() => Promise.resolve({ days: 0, todayDone: false })) },
}));
jest.mock("../player/bellStore", () => ({ setBell: jest.fn(), useBell: () => true }));
jest.mock("../create/saveRecovery", () => ({
  replayPendingSaves: jest.fn(),
  usePendingSaves: () => ({ failed: 0, busy: false }),
}));
jest.mock("../player/musicStore", () => ({ MUSIC_ENABLED: true }));
jest.mock("../appearanceContext", () => ({
  useTheme: () => ({ colors: new Proxy({}, { get: () => "#000" }), scheme: "dark" }),
}));
jest.mock("../ui/SortableList", () => ({ SortableList: () => null }));
jest.mock("../ui/PlayOptions", () => ({ PlayOptions: () => null }));
jest.mock("@/lib/quoteCycle", () => ({ startQuoteCycle: jest.fn(() => () => {}) }));

import HomeScreen from "../../app/(tabs)/index";
import { nowPlaying } from "../player/nowPlayingStore";
import { selectHome } from "../player/homeSelection";

const settle = () => act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); });

afterEach(() => {
  cleanup();
  mockNp = IDLE;
  mockLoop = "all";
  selectHome("");
  jest.clearAllMocks();
});

test("AT-952-2b: Home shows the new recording even after another one was played", async () => {
  const home = await render(<HomeScreen />);
  await settle();

  mockNp = { ...IDLE, status: "playing", id: "all", itemId: "r2" };
  await home.rerender(<HomeScreen />);
  mockNp = IDLE;
  await home.rerender(<HomeScreen />);
  expect(home.getByText("Title r2")).toBeTruthy();

  await act(async () => selectHome("r1"));
  await settle();

  expect(home.getByText("Title r1")).toBeTruthy();
  expect(home.queryByText("Title r2")).toBeNull();
  expect(nowPlaying.play).not.toHaveBeenCalled();
});

test.each(["off", "all", "one"])("AT-952-3a: Play starts the selected recording (repeat %s)", async (repeat) => {
  mockLoop = repeat;
  selectHome("r1");
  const home = await render(<HomeScreen />);
  await settle();

  await fireEvent.press(home.getByLabelText("Play"));

  expect(nowPlaying.play).toHaveBeenCalledTimes(1);
  // Repeat one is a job for the recording itself; the others start the list at it.
  expect(jest.mocked(nowPlaying.play).mock.calls[0][0]).toMatchObject(
    repeat === "one" ? { id: "r1" } : { id: "all", startsAt: "r1" },
  );
});
