import type { ConfigContext, ExpoConfig } from "expo/config";

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  newArchEnabled: false,
  name: "MeetingNotes",
  slug: "meetingnotes-app",
  version: "1.0.0",
  scheme: "meetingnotes",
  orientation: "portrait",
  userInterfaceStyle: "automatic",
  ios: {
    supportsTablet: false,
    bundleIdentifier: "com.meetingnotes",
  },
  android: {
    package: "com.meetingnotes",
    adaptiveIcon: {
      backgroundColor: "#ffffff",
    },
  },
  web: {
    bundler: "metro",
  },
  plugins: [
    "expo-router",
    "expo-secure-store",
    "./plugins/withBackgroundAudio",
  ],
  experiments: {
    typedRoutes: true,
  },
  extra: {
    supabaseUrl: process.env["EXPO_PUBLIC_SUPABASE_URL"] ?? "",
    supabaseAnonKey: process.env["EXPO_PUBLIC_SUPABASE_ANON_KEY"] ?? "",
    apiUrl: process.env["EXPO_PUBLIC_API_URL"] ?? "",
    easProjectId: process.env["EAS_PROJECT_ID"] ?? "",
    eas: {
      projectId: process.env["EAS_PROJECT_ID"] ?? "",
    },
  },
});
