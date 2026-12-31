import { type ComponentRef, useEffect, useRef, useState } from "react";
import { KeyboardAvoidingView, Pressable, ScrollView, TextInput, View } from "react-native";
import * as Haptics from "expo-haptics";
import Animated, {
  FadeIn,
  FadeInDown,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { LogoGlyph } from "@/components/Logo";
import { Button, Field, T } from "@/components/ui";
import { SignInVerse } from "@/components/verse/SignInVerse";
import { useAuth } from "@/lib/auth";
import { intro, useIntroRunning } from "@/lib/intro";
import { font, radius, useTheme } from "@/theme";

type Step = "password" | "code" | "reset" | "resetSent";

export default function SignIn() {
  // Signed out, the theme is always the light one: paper on the deep field, as in the design.
  const site = useTheme();
  const paper = site;
  const insets = useSafeAreaInsets();
  const auth = useAuth();
  // The intro flies Verse into this tile, so the tile waits until it lands.
  const introRunning = useIntroRunning();
  const tileRef = useRef<ComponentRef<typeof View>>(null);

  const [step, setStep] = useState<Step>("password");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  // A recovery code has letters, so the keyboard switches from digits to letters for it.
  const [recovery, setRecovery] = useState(false);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Exaggeration: each new error shakes, a firm "no" that can't be missed (and a buzz).
  const shake = useSharedValue(0);
  const reduce = useReducedMotion();
  const shakeStyle = useAnimatedStyle(() => ({ transform: [{ translateX: shake.value }] }));
  useEffect(() => {
    if (!error) return;
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
    if (reduce) return;
    const t = (v: number) => withTiming(v, { duration: 70 });
    shake.set(withSequence(t(-9), t(8), t(-5), t(3), t(0)));
  }, [error, reduce, shake]);
  const passwordRef = useRef<ComponentRef<typeof TextInput>>(null);
  // Which field has focus, for Verse: it reads along the email and looks away from the password.
  const [focus, setFocus] = useState<"email" | "password" | "other" | null>(null);
  const watch = (field: "email" | "password" | "other") => ({
    onFocus: () => setFocus(field),
    onBlur: () => setFocus((f) => (f === field ? null : f)),
  });

  async function submit() {
    if (busy) return; // Go pressed twice: one request, not two
    setError(null);
    if (step === "password") {
      if (!email.trim() || !password) return setError("Enter your campus email and password.");
      setBusy(true);
      const result = await auth.signIn(email, password);
      setBusy(false);
      if (!result.ok && "needsCode" in result) setStep("code");
      else if (!result.ok) setError(result.error);
    } else if (step === "code") {
      if (!code.trim()) return setError("Enter the code from your authenticator app.");
      setBusy(true);
      const failure = await auth.verifyCode(code);
      setBusy(false);
      if (failure) setError(failure);
    } else if (step === "reset") {
      if (!email.trim()) return setError("Enter your campus email.");
      setBusy(true);
      const failure = await auth.requestReset(email);
      setBusy(false);
      if (failure) setError(failure);
      else setStep("resetSent");
    }
  }

  function go(next: Step) {
    setError(null);
    if (next === "password") auth.cancelCode();
    setStep(next);
  }

  const heading = {
    password: "Sign in",
    code: "Two-step sign-in",
    reset: "Reset your password",
    resetSent: "Check your email",
  }[step];

  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: site.field }}>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{
          flexGrow: 1,
          paddingTop: insets.top + 40,
          paddingBottom: insets.bottom + 24,
          paddingHorizontal: 24,
          maxWidth: 520,
          width: "100%",
          alignSelf: "center",
        }}
      >
        <Animated.View entering={FadeIn.duration(400)} style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          <View
            ref={tileRef}
            onLayout={() =>
              tileRef.current?.measureInWindow((x, y, width, height) => intro.setSpot({ x, y, width, height }))
            }
            style={{
              width: 44,
              height: 44,
              borderRadius: 12,
              backgroundColor: site.accent,
              alignItems: "center",
              justifyContent: "center",
              opacity: introRunning ? 0 : 1,
            }}
          >
            <LogoGlyph size={36} color={site.onAccent} />
          </View>
          <T variant="headline" tone="onField" style={{ fontSize: 20, fontFamily: font.bold }}>
            CampusVerse
          </T>
        </Animated.View>

        <Animated.View entering={FadeInDown.delay(80).springify().damping(22)}>
          <T
            accessibilityRole="header"
            tone="onField"
            style={{ marginTop: 56, fontFamily: font.display, fontSize: 44, lineHeight: 46, letterSpacing: -0.9 }}
          >
            Your campus,{"\n"}on one screen.
          </T>
          <T variant="body" tone="onFieldMuted" style={{ marginTop: 16, fontSize: 16, lineHeight: 24 }}>
            Timetable, room changes, notices, coursework and subject chat, with your campus email.
          </T>
        </Animated.View>

        <View style={{ flex: 1, minHeight: 32 }} />

        <SignInVerse
          field={step === "password" || step === "reset" ? focus : focus ? "other" : null}
          email={email}
          passwordLength={password.length}
          busy={busy}
          error={!!error}
        />
        <Animated.View
          entering={FadeInDown.delay(160).springify().damping(22)}
          style={{ backgroundColor: paper.bg, borderRadius: radius.xl, padding: 20, gap: 14 }}
        >
          {step !== "password" && (
            <T variant="headline" style={{ color: paper.ink }}>
              {heading}
            </T>
          )}

          {step === "password" && (
            <View style={{ gap: 14 }}>
                <Field
                  label="Campus email"
                  value={email}
                  onChangeText={setEmail}
                  placeholder="name@college.edu.pk"
                  keyboardType="email-address"
                  autoCapitalize="none"
                  autoComplete="email"
                  textContentType="username"
                  returnKeyType="next"
                  onSubmitEditing={() => passwordRef.current?.focus()}
                  {...watch("email")}
                />
                <Field
                  ref={passwordRef}
                  label="Password"
                  value={password}
                  onChangeText={setPassword}
                  secureTextEntry
                  autoComplete="current-password"
                  textContentType="password"
                  returnKeyType="go"
                  onSubmitEditing={submit}
                  {...watch("password")}
                />
            </View>
          )}

          {step === "code" && (
            <>
              <T variant="callout" style={{ color: paper.ink2 }}>
                {recovery
                  ? "Enter one of your recovery codes. Each one works once."
                  : "Enter the 6-digit code from your authenticator app."}
              </T>
              <View style={{ gap: 14 }}>
                <Field
                  key={recovery ? "recovery" : "otp"}
                  label={recovery ? "Recovery code" : "Code"}
                  value={code}
                  onChangeText={setCode}
                  keyboardType={recovery ? "default" : "number-pad"}
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoComplete={recovery ? "off" : "one-time-code"}
                  textContentType={recovery ? "none" : "oneTimeCode"}
                  autoFocus
                  returnKeyType="go"
                  onSubmitEditing={submit}
                  style={{ letterSpacing: recovery ? 1 : 4, fontFamily: font.semibold }}
                  {...watch("other")}
                />
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    setRecovery((r) => !r);
                    setCode("");
                  }}
                  hitSlop={8}
                  style={{ alignSelf: "flex-start", minHeight: 44, justifyContent: "center" }}
                >
                  <T variant="calloutStrong" style={{ color: paper.accentInk }}>
                    {recovery ? "Use my authenticator app instead" : "Lost your phone? Use a recovery code"}
                  </T>
                </Pressable>
              </View>
            </>
          )}

          {step === "reset" && (
            <>
              <T variant="callout" style={{ color: paper.ink2 }}>
                We’ll email you a link to choose a new password.
              </T>
              <View style={{ gap: 14 }}>
                <Field
                  label="Campus email"
                  value={email}
                  onChangeText={setEmail}
                  keyboardType="email-address"
                  autoCapitalize="none"
                  autoComplete="email"
                  autoFocus
                  returnKeyType="send"
                  onSubmitEditing={submit}
                  {...watch("email")}
                />
              </View>
            </>
          )}

          {step === "resetSent" && (
            <T variant="callout" style={{ color: paper.ink2 }}>
              If {email.trim() || "that address"} has an account, a reset link is on its way. Open it on this phone or any
              computer, then come back and sign in.
            </T>
          )}

          {error ? (
            <Animated.View accessibilityLiveRegion="assertive" style={[{ backgroundColor: paper.dangerSoft, borderRadius: radius.md, padding: 12 }, shakeStyle]}>
              <T variant="callout" style={{ color: paper.danger }}>
                {error}
              </T>
            </Animated.View>
          ) : null}

          {step !== "resetSent" ? (
            <Button
              label={{ password: "Sign in", code: "Verify", reset: "Send reset link", resetSent: "" }[step]}
              busy={busy}
              onPress={submit}
              style={{ minHeight: 52, backgroundColor: site.accent, borderColor: site.accent }}
            />
          ) : (
            <Button label="Back to sign in" onPress={() => go("password")} style={{ minHeight: 52 }} />
          )}

          {step === "password" ? (
            <View style={{ alignItems: "center", gap: 10 }}>
              <Pressable accessibilityRole="button" onPress={() => go("reset")} hitSlop={10}>
                <T variant="calloutStrong" style={{ color: paper.accentInk }}>
                  Forgot your password?
                </T>
              </Pressable>
              <T variant="callout" style={{ color: paper.ink3, textAlign: "center" }}>
                No account? Your campus creates it and emails you an invite.
              </T>
            </View>
          ) : step !== "resetSent" ? (
            <Pressable accessibilityRole="button" onPress={() => go("password")} hitSlop={10} style={{ alignSelf: "center" }}>
              <T variant="calloutStrong" style={{ color: paper.accentInk }}>
                Back
              </T>
            </Pressable>
          ) : null}
        </Animated.View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
