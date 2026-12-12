// Stand-in so native seam code resolves in the node test run; tests replace it with vi.mock.
// Importing is safe; constructing a File or Directory throws, so a seam used without a mock fails loudly.
export const Paths = { cache: "", document: "" };
export class File {
  constructor() {
    throw new Error("expo-file-system is not available in node tests; vi.mock it");
  }
}
export class Directory {
  constructor() {
    throw new Error("expo-file-system is not available in node tests; vi.mock it");
  }
}
