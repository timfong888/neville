import { Redirect } from "expo-router";

// Library list merged into Home (#763). Redirect so any direct navigation to /library lands on Home.
export default function LibraryRedirect() {
  return <Redirect href="/" />;
}
