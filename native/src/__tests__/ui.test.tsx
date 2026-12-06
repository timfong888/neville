import React from "react";
import { render } from "@testing-library/react-native";
import { Button } from "../ui/Button";
import { Chip } from "../ui/Chip";
import { Card } from "../ui/Card";
import { Sheet } from "../ui/Sheet";

jest.mock("expo-linear-gradient", () => ({
  LinearGradient: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

jest.mock("expo-font", () => ({ useFonts: () => [true] }));

const noThrow = (fn: () => void) => expect(fn).not.toThrow();

describe("Button renders all variants without crashing", () => {
  it("primary", () => noThrow(() => render(<Button label="Go" onPress={() => {}} kind="primary" />)));
  it("plain", () => noThrow(() => render(<Button label="Go" onPress={() => {}} kind="plain" />)));
  it("danger", () => noThrow(() => render(<Button label="Del" onPress={() => {}} kind="danger" />)));
  it("small chip", () => noThrow(() => render(<Button label="X" onPress={() => {}} small />)));
  it("small active chip", () => noThrow(() => render(<Button label="X" onPress={() => {}} small active />)));
  it("disabled", () => noThrow(() => render(<Button label="Go" onPress={() => {}} disabled />)));
});

describe("Chip renders without crashing", () => {
  it("default", () => noThrow(() => render(<Chip label="Loops" />)));
  it("selected with value", () => noThrow(() => render(<Chip label="Loops" value="3" selected />)));
  it("disabled", () => noThrow(() => render(<Chip label="Loops" disabled />)));
});

describe("Card renders without crashing", () => {
  it("default", () => noThrow(() => render(<Card><></></Card>)));
  it("active", () => noThrow(() => render(<Card active><></></Card>)));
});

describe("Sheet renders without crashing", () => {
  it("hidden", () => noThrow(() => render(<Sheet visible={false} onClose={() => {}}><></></Sheet>)));
  it("visible", () => noThrow(() => render(<Sheet visible={true} onClose={() => {}}><></></Sheet>)));
});
