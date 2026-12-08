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
  it("primary", async () => {
    const { getByText } = await render(<Button label="Go" onPress={() => {}} kind="primary" />);
    expect(getByText("Go")).toBeTruthy();
  });
  it("plain", async () => {
    const { getByText } = await render(<Button label="Go" onPress={() => {}} kind="plain" />);
    expect(getByText("Go")).toBeTruthy();
  });
  it("danger", async () => {
    const { getByText } = await render(<Button label="Del" onPress={() => {}} kind="danger" />);
    expect(getByText("Del")).toBeTruthy();
  });
  it("small chip", async () => {
    const { getByText } = await render(<Button label="X" onPress={() => {}} small />);
    expect(getByText("X")).toBeTruthy();
  });
  it("small active chip", async () => {
    const { getByText } = await render(<Button label="X" onPress={() => {}} small active />);
    expect(getByText("X")).toBeTruthy();
  });
  it("disabled", async () => {
    const { getByText } = await render(<Button label="Go" onPress={() => {}} disabled />);
    expect(getByText("Go")).toBeTruthy();
  });
});

describe("Chip renders without crashing", () => {
  it("default", async () => {
    const { getByText } = await render(<Chip label="Loops" />);
    expect(getByText("Loops")).toBeTruthy();
  });
  it("selected with value", async () => {
    const { getByText } = await render(<Chip label="Loops" value="3" selected />);
    expect(getByText("Loops")).toBeTruthy();
  });
  it("disabled", async () => {
    const { getByText } = await render(<Chip label="Loops" disabled />);
    expect(getByText("Loops")).toBeTruthy();
  });
});

describe("Card renders without crashing", () => {
  it("default", async () => {
    const { toJSON } = await render(<Card><></></Card>);
    expect(toJSON()).toBeTruthy();
  });
  it("active", async () => {
    const { toJSON } = await render(<Card active><></></Card>);
    expect(toJSON()).toBeTruthy();
  });
});

describe("Sheet renders without crashing", () => {
  it("hidden", async () => {
    const { toJSON } = await render(<Sheet visible={false} onClose={() => {}}><></></Sheet>);
    expect(toJSON()).toBeNull();
  });
  it("visible", async () => {
    const { getByLabelText } = await render(<Sheet visible={true} onClose={() => {}}><></></Sheet>);
    expect(getByLabelText("Close sheet")).toBeTruthy();
  });
});
