import React from "react";
import { render, screen } from "@testing-library/react-native";
import { StyleSheet } from "react-native";
import TabsLayout from "../../app/(tabs)/_layout";

type MockOptions = {
  title: string;
  tabBarItemStyle?: object;
  tabBarButton?: () => null;
  tabBarIcon: (props: { color: string }) => React.ReactNode;
};
type MockScreenProps = { name: string; options: MockOptions };
let mockWidth = 375;
type MockProps = {
  children: React.ReactNode;
  screenOptions: Record<string, unknown>;
};

jest.mock("react-native-safe-area-context", () => ({
  ...jest.requireActual("react-native-safe-area-context"),
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 34, left: 0 }),
}));
jest.mock("expo-router", () => {
  const React = require("react");
  const { ThemeProvider, DefaultTheme, LinkingContext } = require("../../node_modules/expo-router/build/react-navigation/native");
  const { BottomTabBar } = require("../../node_modules/expo-router/build/react-navigation/bottom-tabs/views/BottomTabBar");
  const { FrameSizeProvider } = require("../../node_modules/expo-router/build/react-navigation/elements/useFrameSize");
  const Tabs = ({ children, screenOptions }: MockProps) => {
    const screens = React.Children.toArray(children) as React.ReactElement<MockScreenProps>[];
    const routes = screens.map((child) => ({ key: child.props.name, name: child.props.name }));
    const descriptors = Object.fromEntries(screens.map((child) => [child.props.name, {
      options: { ...screenOptions, ...child.props.options },
      navigation: {},
    }]));
    return (
      <ThemeProvider value={DefaultTheme}>
        <LinkingContext.Provider value={{}}>
          <FrameSizeProvider initialFrame={{ width: mockWidth, height: 800 }} render={() => (
            <BottomTabBar state={{ routes, index: 0 }} descriptors={descriptors}
              emitter={{ emit: () => ({}) }} navigateToTab={() => {}}
              insets={{ top: 0, right: 0, bottom: 34, left: 0 }} />
          )} />
        </LinkingContext.Provider>
      </ThemeProvider>
    );
  };
  Tabs.Screen = () => null;
  return { Tabs };
});

it.each([375, 430])("renders equal slots without reserving a library slot at width %i", async (width) => {
  mockWidth = width;
  await render(<TabsLayout />);
  const home = screen.getByText("Home");
  const tablist = home.parent?.parent?.parent;
  expect(tablist).toBeDefined();
  const items = tablist!.children.filter((child) => typeof child !== "string");
  expect(items).toHaveLength(5);
  for (const item of items.slice(0, 4)) {
    expect(StyleSheet.flatten(item.props.style).flex).toBe(1);
  }
  expect(StyleSheet.flatten(items[4].props.style).display).toBe("none");
  expect(StyleSheet.flatten(tablist?.parent?.props.style)).toMatchObject({ height: 94, paddingBottom: 34 });
  const icon = screen.getAllByText("⌂")[0].parent?.parent;
  expect(StyleSheet.flatten(icon?.props.style)).toMatchObject({ position: "absolute", top: 0, height: "100%" });
  expect(StyleSheet.flatten(home.props.style)).toMatchObject({ position: "absolute", bottom: 0 });
});
