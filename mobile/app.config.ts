import { existsSync } from "node:fs";
import { resolve } from "node:path";
import type { ConfigContext, ExpoConfig } from "expo/config";

/**
 * app.json holds the settings; this only adds Firebase's google-services.json, which is kept out
 * of git. EAS builds get it from the GOOGLE_SERVICES_JSON file variable; local builds use
 * mobile/google-services.json. Without either, the build has no pushes (see README).
 */
export default ({ config }: ConfigContext): ExpoConfig => {
  const local = resolve(__dirname, "google-services.json");
  const googleServicesFile = process.env.GOOGLE_SERVICES_JSON ?? (existsSync(local) ? "./google-services.json" : undefined);
  return {
    ...config,
    name: config.name ?? "CampusVerse",
    slug: config.slug ?? "campusverse",
    android: { ...config.android, ...(googleServicesFile ? { googleServicesFile } : {}) },
  };
};
