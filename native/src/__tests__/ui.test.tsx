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

describe("Button renders all variants without crashing", () => {
  it("primary", async () => { await render(<Button label="Go" onPress={() => {}} kind="primary" />); });
  it("plain", async () => { await render(<Button label="Go" onPress={() => {}} kind="plain" />); });
  it("danger", async () => { await render(<Button label="Del" onPress={() => {}} kind="danger" />); });
  it("small chip", async () => { await render(<Button label="X" onPress={() => {}} small />); });
  it("small active chip", async () => { await render(<Button label="X" onPress={() => {}} small active />); });
  it("disabled", async () => { await render(<Button label="Go" onPress={() => {}} disabled />); });
});

describe("Chip renders without crashing", () => {
  it("default", async () => { await render(<Chip label="Loops" />); });
  it("selected with value", async () => { await render(<Chip label="Loops" value="3" selected />); });
  it("disabled", async () => { await render(<Chip label="Loops" disabled />); });
});

describe("Card renders without crashing", () => {
  it("default", async () => { await render(<Card><></></Card>); });
  it("active", async () => { await render(<Card active><></></Card>); });
});

describe("Sheet renders without crashing", () => {
  it("hidden", async () => { await render(<Sheet visible={false} onClose={() => {}}><></></Sheet>); });
  it("visible", async () => { await render(<Sheet visible={true} onClose={() => {}}><></></Sheet>); });
});
