import React, { useEffect, useRef, useState } from "react";
import { View, Text, TextInput, Pressable, ScrollView, StyleSheet, ActivityIndicator, KeyboardAvoidingView } from "react-native";
import { ApiError, request } from "./api";
import { submissionGuard } from "./submissionGuard";
import { keyboardAvoidBehavior, keyboardScrollProps } from "./keyboard";
import { Eye, EyeOff } from "lucide-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { colors as c, font as f } from "./theme";
import { emailError, passwordError, resendLabel } from "./signup";

// The three pages shared by sign-up and account recovery: email, code, then a
// last page that each flow supplies. The server holds the progress under a token.
type Step = "email" | "emailCode" | "details";
const STEPS: Step[] = ["email", "emailCode", "details"];
export type Resend = { availableAt: number; left: number };
export type Errors = Record<string, string[]>;
export type Passwords = { password: string; confirm_password: string };
export type TopBar = { title: string; onBack: () => void };
type Heading = { title: string; subtitle: string };

// Define this outside the component, so it stays the same between renders.
export type Flow = {
  title: string; // Shown in the app's top bar.
  path: string;
  tokenName: string;
  email: Heading;
  details: Heading;
};

// DRF puts general messages in "detail" as a plain string.
const detailOf = (e: ApiError): string | undefined => {
  const detail = (e.fields as Record<string, unknown> | undefined)?.detail;
  return typeof detail === "string" ? detail : undefined;
};

export const codeHeading: Heading = { title: "Enter the code we emailed you", subtitle: "" };

export function passwordErrors(value: Passwords): Errors {
  const errors: Errors = {};
  const badPassword = passwordError(value.password);
  if (badPassword) errors.password = [badPassword];
  if (!value.confirm_password) errors.confirm_password = ["Re-enter your password."];
  else if (value.password !== value.confirm_password) errors.confirm_password = ["Passwords do not match."];
  return errors;
}

export const readResend = (data: any): Resend | null =>
  data?.resend_available_at
    ? { availableAt: Date.parse(data.resend_available_at), left: data.resends_left ?? 0 }
    : null;

// Runs one request at a time and turns server errors into messages on the page.
export function useRequest({ onRestart, onResendLimit }: {
  // The server no longer has this progress, so go back to the first page.
  onRestart?: () => void;
  onResendLimit?: (resend: Resend) => void;
} = {}) {
  const [errors, setErrors] = useState<Errors>({});
  const [errorCode, setErrorCode] = useState<string>();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const flight = useRef(submissionGuard());

  const clear = () => {
    setErrors({});
    setMessage("");
    setErrorCode(undefined);
  };
  const run = async (action: () => Promise<void>) => {
    if (!flight.current.enter()) return;
    setBusy(true);
    setMessage("");
    setErrorCode(undefined);
    try {
      await action();
    } catch (e) {
      if (e instanceof ApiError && e.fields?.restart) {
        onRestart?.();
        setErrors({});
        setMessage(e.fields.non_field_errors?.[0] ?? "Please start again.");
      } else if (e instanceof ApiError && e.status === 401) {
        setMessage("You’ve been signed out. Sign in again from the You tab.");
      } else if (e instanceof ApiError && e.status === 429) {
        const limit = readResend(e.fields);
        if (limit) onResendLimit?.(limit);
        setMessage(detailOf(e) ?? "Too many attempts. Please wait before trying again.");
      } else if (e instanceof ApiError && e.status === 400) {
        setErrors(e.fields);
        setErrorCode(e.code);
        if (e.fields.non_field_errors) setMessage(e.fields.non_field_errors[0]);
      } else if (e instanceof ApiError && detailOf(e)) {
        setMessage(detailOf(e)!);
      } else {
        setMessage("Something went wrong. Check your connection and try again.");
      }
    } finally {
      flight.current.release();
      setBusy(false);
    }
  };
  return { errors, setErrors, errorCode, message, setMessage, busy, run, clear };
}

export function Notice({ message }: { message: string }) {
  if (!message) return null;
  return (
    <View style={styles.notice}>
      <Text accessibilityRole="alert" style={[styles.body, { flex: 1 }]}>{message}</Text>
    </View>
  );
}

// The boxes and main button used on every account form.
export function useFields(errors: Errors, busy: boolean) {
  const [showCurrent, setShowCurrent] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [focused, setFocused] = useState<string | null>(null);

  const field = (
    key: string,
    label: string,
    props: React.ComponentProps<typeof TextInput>,
    hint?: string,
    reveal?: { shown: boolean; set: (v: boolean) => void },
  ) => (
    <View style={styles.fieldGroup}>
      <Text style={styles.label}>{label}</Text>
      <View>
      <TextInput
        accessibilityLabel={label}
        accessibilityHint={hint}
        aria-invalid={Boolean(errors[key]?.length)}
        editable={!busy}
        autoCapitalize="none"
        autoCorrect={false}
        placeholderTextColor={c.placeholder}
        onFocus={() => setFocused(key)}
        onBlur={() => setFocused(null)}
        style={[styles.field, reveal && styles.fieldWithEye, errors[key]?.length ? styles.invalid : undefined, focused === key && styles.focused]}
        {...props}
      />
      {reveal && eyeButton(reveal.shown, reveal.set)}
      </View>
      {hint ? <Text style={styles.hint}>{hint}</Text> : null}
      {errors[key]?.map((error, i) => (
        <Text key={i} accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      ))}
    </View>
  );

  // Eye icon inside the right edge of a password box.
  const eyeButton = (shown: boolean, set: (v: boolean) => void) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={shown ? "Hide password" : "Show password"}
      onPress={() => set(!shown)}
      style={({ pressed }) => [styles.eye, pressed && styles.pressed]}
    >
      {shown ? <EyeOff size={20} color={c.accent} /> : <Eye size={20} color={c.accent} />}
    </Pressable>
  );

  const primary = (label: string, onPress: () => void, disabled = false, danger = false) => {
    const off = disabled || busy;
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ disabled: off, busy }}
        disabled={off}
        onPress={onPress}
        style={({ pressed }) => [styles.button, danger && styles.buttonDanger, off && styles.disabled, pressed && styles.pressed]}
      >
        {busy && <ActivityIndicator color={c.white} />}
        <Text style={styles.buttonText}>{label}</Text>
      </Pressable>
    );
  };

  // The new password and its confirmation, with the same rules everywhere.
  const passwordFields = (label: string, value: Passwords, change: (next: Partial<Passwords>) => void) => (
    <>
      {field("password", label, {
        value: value.password,
        onChangeText: (password) => change({ password }),
        secureTextEntry: !showPassword,
        autoComplete: "new-password",
        textContentType: "newPassword",
      }, "At least 10 characters, one uppercase letter, and one number.", { shown: showPassword, set: setShowPassword })}
      {field("confirm_password", `Confirm ${label.toLowerCase()}`, {
        value: value.confirm_password,
        onChangeText: (confirm_password) => change({ confirm_password }),
        secureTextEntry: !showConfirm,
        autoComplete: "new-password",
        textContentType: "newPassword",
      }, undefined, { shown: showConfirm, set: setShowConfirm })}
    </>
  );

  // Asked for before any change to an account.
  const currentPasswordField = (value: string, onChangeText: (value: string) => void, label = "Password") =>
    field("current_password", label, {
      value,
      onChangeText,
      secureTextEntry: !showCurrent,
      autoComplete: "current-password",
      textContentType: "password",
    }, undefined, { shown: showCurrent, set: setShowCurrent });

  return { field, primary, passwordFields, currentPasswordField };
}

// The page for the 6-digit code, shared by every flow that emails one.
export function CodeForm({
  fields: { field, primary },
  intro,
  code,
  setCode,
  resend,
  busy,
  onVerify,
  onResend,
  onChangeEmail,
}: {
  fields: Pick<ReturnType<typeof useFields>, "field" | "primary">;
  intro: React.ReactNode;
  code: string;
  setCode: (code: string) => void;
  resend: Resend | null;
  busy: boolean;
  onVerify: (code: string) => void;
  onResend: () => void;
  onChangeEmail: () => void;
}) {
  // Tick once a second so the resend countdown stays current.
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const waiting = resend !== null && now < resend.availableAt;
  return (
    <>
      <Text style={styles.body}>{intro}</Text>
      {field("code", "Verification code", {
        value: code,
        onChangeText: (v) => {
          const next = v.replace(/\D/g, "").slice(0, 6);
          setCode(next);
          // Submit as soon as the sixth digit goes in (typed or pasted).
          if (next.length === 6 && code.length < 6) onVerify(next);
        },
        keyboardType: "number-pad",
        autoComplete: "one-time-code",
        textContentType: "oneTimeCode",
        maxLength: 6,
        placeholder: "123456",
      })}
      {primary("Confirm", () => onVerify(code), code.length !== 6)}
      <View style={styles.resendRow}>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled: waiting || busy }}
          disabled={waiting || busy}
          onPress={() => onResend()}
          style={({ pressed }) => [styles.secondary, (waiting || busy) && styles.disabled, pressed && styles.pressed]}
        >
          <Text style={styles.secondaryText}>{resendLabel(resend, now)}</Text>
        </Pressable>
        {resend && !waiting && resend.left > 0 ? (
          <Text style={styles.hint}>
            {resend.left} {resend.left === 1 ? "resend" : "resends"} left
          </Text>
        ) : null}
      </View>
      <Pressable accessibilityRole="button" onPress={onChangeEmail} style={styles.secondary}>
        <Text style={styles.secondaryText}>Use a different email</Text>
      </Pressable>
    </>
  );
}

export function useAccountSteps({
  flow,
  back,
  setTopBar,
  emailHelp,
}: {
  flow: Flow;
  back: () => void;
  // Puts the back arrow and the flow's title in the app's top bar.
  setTopBar?: (bar: TopBar | null) => void;
  // Something extra under the email box for a server error code.
  emailHelp?: (errorCode: string) => React.ReactNode;
}) {
  const [step, setStep] = useState<Step>("email");
  const [token, setToken] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [resend, setResend] = useState<Resend | null>(null);
  const { errors, setErrors, errorCode, message, setMessage, busy, run, clear } = useRequest({
    onRestart: () => {
      setToken(null);
      setStep("email");
    },
    onResendLimit: setResend,
  });
  const insets = useSafeAreaInsets();
  const { field, primary, passwordFields } = useFields(errors, busy);

  const go = (next: Step) => {
    setStep(next);
    setCode("");
    clear();
  };
  const start = () => {
    const value = email;
    const invalid = emailError(value);
    if (invalid) {
      setErrors({ email: [invalid] });
      return;
    }
    setErrors({});
    void run(async () => {
      const data = await request(`${flow.path}/`, {
        method: "POST",
        body: JSON.stringify({ email: value, [flow.tokenName]: token }),
      });
      setToken(data[flow.tokenName]);
      setEmail(data.email);
      if (data.verified) go("details");
      else {
        setResend(readResend(data));
        go("emailCode");
      }
    });
  };

  const resendCode = () =>
    run(async () => {
      const data = await request(`${flow.path}/resend/`, {
        method: "POST",
        body: JSON.stringify({ [flow.tokenName]: token }),
      });
      setResend(readResend(data));
      setCode("");
      setErrors({});
      setMessage("We sent a new code to your email.");
    });

  const verify = (value: string) => {
    if (!/^\d{6}$/.test(value)) {
      setErrors({ code: ["Enter the 6-digit code."] });
      return;
    }
    void run(async () => {
      await request(`${flow.path}/verify/`, {
        method: "POST",
        body: JSON.stringify({ [flow.tokenName]: token, code: value }),
      });
      go("details");
    });
  };

  const goBack = () => {
    if (busy) return;
    const index = STEPS.indexOf(step);
    if (index === 0) return back();
    // From the code page or the final page, go back to the email page.
    go("email");
  };
  const goBackRef = useRef(goBack);
  goBackRef.current = goBack;
  useEffect(() => {
    setTopBar?.({ title: flow.title, onBack: () => goBackRef.current() });
    return () => setTopBar?.(null);
  }, [setTopBar, flow]);

  const emailPage = () => (
    <>
      {field("email", "Email address", {
        value: email,
        onChangeText: setEmail,
        keyboardType: "email-address",
        autoComplete: "email",
        textContentType: "emailAddress",
        placeholder: "you@example.com",
      })}
      {emailHelp && errorCode ? emailHelp(errorCode) : null}
      {primary("Send code", start, !email.trim())}
    </>
  );

  // The whole page. The flow passes in what goes on the last step.
  const page = (details: () => React.ReactNode) => {
    const index = STEPS.indexOf(step);
    const { title, subtitle } = step === "emailCode" ? codeHeading : flow[step];
    return (
      <KeyboardAvoidingView style={styles.screen} behavior={keyboardAvoidBehavior}>
        <ScrollView
          {...keyboardScrollProps}
          keyboardDismissMode="on-drag"
          contentContainerStyle={[
            styles.page,
            { paddingBottom: Math.max(32, insets.bottom + 16), paddingLeft: Math.max(24, insets.left), paddingRight: Math.max(24, insets.right) },
          ]}
        >
          <Text style={styles.stepLabel}>Step {index + 1} of {STEPS.length}</Text>
          <View style={styles.progress} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            {STEPS.map((s, i) => (
              <View key={s} style={[styles.progressPart, i <= index && styles.progressDone]} />
            ))}
          </View>
          <View style={styles.heading}>
            <Text accessibilityRole="header" style={styles.title}>{title}</Text>
            {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
          </View>
          <Notice message={message} />

          <View style={styles.form}>
            {step === "email" && emailPage()}
            {step === "emailCode" && (
              <CodeForm
                fields={{ field, primary }}
                intro={<>Sent to <Text style={styles.strong}>{email}</Text>. It expires in 10 minutes.</>}
                code={code}
                setCode={setCode}
                resend={resend}
                busy={busy}
                onVerify={verify}
                onResend={() => void resendCode()}
                onChangeEmail={() => go("email")}
              />
            )}
            {step === "details" && details()}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    );
  };

  return { page, field, primary, passwordFields, run, setErrors, token, busy };
}

export const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: c.background },
  page: { width: "100%", maxWidth: 560, alignSelf: "center", paddingTop: 16 },
  stepLabel: { fontFamily: f.semibold, fontSize: 12, color: c.muted, marginBottom: 8 },
  progress: { flexDirection: "row", gap: 6, marginBottom: 24 },
  progressPart: { flex: 1, height: 4, borderRadius: 2, backgroundColor: c.border },
  progressDone: { backgroundColor: c.highlight },
  heading: { gap: 8, marginBottom: 24 },
  title: { fontFamily: f.extra, fontSize: 26, lineHeight: 34, letterSpacing: -1, color: c.ink },
  subtitle: { fontFamily: f.regular, fontSize: 14, lineHeight: 22, color: c.muted },
  form: { gap: 20 },
  fieldGroup: { gap: 8 },
  // Same eye placement as the sign-in password box in App.tsx.
  fieldWithEye: { paddingRight: 52 },
  eye: { position: "absolute", right: 2, top: 2, width: 44, height: 44, borderRadius: 8, alignItems: "center", justifyContent: "center" },
  label: { fontFamily: f.semibold, fontSize: 14, color: c.ink },
  field: { borderWidth: 1, borderColor: c.muted, borderRadius: 8, paddingHorizontal: 14, paddingVertical: 12, minHeight: 48, fontFamily: f.regular, fontSize: 16, color: c.ink, backgroundColor: c.white },
  focused: { borderColor: c.focus, boxShadow: `0 0 0 2px ${c.highlightLight}` },
  invalid: { borderColor: c.packed },
  hint: { fontFamily: f.regular, fontSize: 12, lineHeight: 19, color: c.muted },
  error: { fontFamily: f.medium, fontSize: 13, lineHeight: 20, color: c.packed },
  notice: { backgroundColor: c.accentLight, borderRadius: 8, padding: 16, flexDirection: "row", gap: 12, marginBottom: 20 },
  body: { fontFamily: f.regular, fontSize: 14, lineHeight: 22, color: c.ink },
  strong: { fontFamily: f.semibold },
  resendRow: { flexDirection: "row", alignItems: "center", gap: 12, flexWrap: "wrap" },
  secondary: { flexDirection: "row", gap: 8, alignItems: "center", minHeight: 44, alignSelf: "flex-start" },
  secondaryText: { fontFamily: f.semibold, fontSize: 14, color: c.accent },
  button: { minHeight: 50, borderRadius: 8, backgroundColor: c.cta, paddingHorizontal: 20, paddingVertical: 14, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 10 },
  buttonDanger: { backgroundColor: c.packed },
  buttonText: { fontFamily: f.bold, fontSize: 14, color: c.white },
  disabled: { opacity: 0.45 },
  pressed: { opacity: 0.8 },
});
