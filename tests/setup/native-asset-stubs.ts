// Patch Node.js require() to return 0 for binary asset files (PNG, MP3, etc.)
// that React Native components reference via require(). Without this, Node.js
// tries to parse the binary content as JavaScript and throws a SyntaxError.
import Module from "module";

for (const ext of [".png", ".jpg", ".jpeg", ".gif", ".webp", ".mp3", ".wav", ".m4a"]) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (Module as any)._extensions[ext] = (_mod: { exports: unknown }, _filename: string) => {
    _mod.exports = 0;
  };
}
