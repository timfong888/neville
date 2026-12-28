// Renders the Home screen in jest with the platform seams mocked. Import it from a test file
// before anything else: its jest.mock calls apply to every module required after it.
import { act, render } from "@testing-library/react-native";

export const mockNp = { status: "idle", id: "", itemId: "", position: 0, total: 0, loop: false, note: "", progress: 0, title: "", route: "", index: 0 };
const mockLib = { manifestations: [] as object[] };

jest.mock("expo-router", () => ({ useFocusEffect: jest.fn(), useRouter: () => ({ push: jest.fn(), navigate: jest.fn() }) }));
jest.mock("react-native-safe-area-context", () => ({ SafeAreaView: require("react-native").View }));
jest.mock("../seams/audio", () => ({ audio: { configure: () => Promise.resolve(), duration: () => Promise.resolve(10), save: jest.fn() } }));
jest.mock("../seams/library", () => ({ library: { audioUri: () => Promise.resolve("file://a.m4a") } }));
jest.mock("../seams/kv", () => ({ kv: { get: () => Promise.resolve(null), set: jest.fn(() => Promise.resolve()) } }));
jest.mock("../seams/useLibrary", () => ({ useLibrary: () => ({ lib: mockLib, ready: true, error: "", reload: jest.fn() }) }));
jest.mock("../player/nowPlayingStore", () => ({
  nowPlaying: { play: jest.fn(), pause: jest.fn(), resume: jest.fn(), stop: jest.fn(), retarget: () => Promise.resolve(true), subscribe: () => () => {} },
  playAll: { job: { id: "all" }, jobAt: jest.fn(() => ({ id: "all" })), reset: jest.fn(), prepare: () => Promise.resolve() },
  useNowPlaying: () => mockNp,
}));
jest.mock("../player/streakStore", () => ({ streakStore: { read: () => Promise.resolve({ days: 0, todayDone: false }) } }));
jest.mock("../player/bellStore", () => ({ setBell: jest.fn(), useBell: () => true }));
jest.mock("../player/musicStore", () => ({ MUSIC_ENABLED: true }));
jest.mock("../create/saveRecovery", () => ({ replayPendingSaves: jest.fn(), usePendingSaves: () => ({ failed: 0, busy: false }) }));
jest.mock("../appearanceContext", () => ({ useTheme: () => ({ colors: require("../theme").darkColors, scheme: "dark", type: {} }) }));
jest.mock("../ui/LibraryRow", () => ({ LibraryRow: () => null }));
jest.mock("../ui/SortableList", () => ({
  SortableList: ({ items, renderRow }: { items: { id: string }[]; renderRow: (m: object, i: number) => object }) => {
    const { View } = require("react-native");
    return items.map((m, i) => <View key={m.id}>{renderRow(m, i) as never}</View>);
  },
}));
jest.mock("../ui/PlayOptions", () => ({ PlayOptions: () => null }));

const mk = (id: string) => ({ id, title: `Title ${id}`, want: "", firstName: "", lines: ["Line one"], voiceId: "", voiceName: "", hasAudio: true, createdAt: 0, updatedAt: 0 });

const flush = () => act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); });

/** Home with two recordings; `np` puts the player in a given state. */
export async function renderHome(np: Partial<typeof mockNp> = {}) {
  Object.assign(mockNp, { status: "idle", itemId: "", progress: 0 }, np);
  mockLib.manifestations = [mk("r1"), mk("r2")];
  const Home = require("../../app/(tabs)/index").default;
  const utils = await render(<Home />);
  await flush();
  return { ...utils, update: async (next: Partial<typeof mockNp>) => { Object.assign(mockNp, next); await utils.rerender(<Home />); await flush(); } };
}
