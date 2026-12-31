import { Alert, Platform } from "react-native";

/**
 * Asks before something that's hard to take back (cancelling a class, handing in the last
 * attempt, turning off two-step sign-in). Resolves true when the person confirms.
 *
 * Raised a moment later than asked: an alert opened while a sheet is closing is dropped on iOS,
 * so tapping Delete in a sheet would otherwise seem to do nothing.
 */
export function confirm({
  title,
  message,
  ok,
  cancel = "Not now",
  destructive = false,
}: {
  title: string;
  message?: string;
  ok: string;
  cancel?: string;
  destructive?: boolean;
}): Promise<boolean> {
  if (Platform.OS === "web") {
    return Promise.resolve(window.confirm(message ? `${title}\n\n${message}` : title));
  }
  return new Promise((resolve) => {
    setTimeout(() => {
      Alert.alert(
        title,
        message,
        [
          { text: cancel, style: "cancel", onPress: () => resolve(false) },
          { text: ok, style: destructive ? "destructive" : "default", onPress: () => resolve(true) },
        ],
        { cancelable: true, onDismiss: () => resolve(false) },
      );
    }, 250);
  });
}
