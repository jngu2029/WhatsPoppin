import React, { useState } from "react";
import { Keyboard, StyleSheet, Text, View } from "react-native";
import { usePreventRemove } from "@react-navigation/native";
import { CodeForm, Errors, Resend, codeHeading, passwordErrors, styles, useFields } from "./AccountSteps";
import { emailError, usernameError } from "./signup";
import { colors as c } from "./theme";

// The forms opened from Account Settings. They check what was typed, but the
// server can't make these changes yet, so each one ends in `notReady`.
type FormProps = { notReady: () => void };

const NEEDS_PASSWORD = "Enter your password.";
const RESEND_WAIT_MS = 60_000;

function useForm() {
  const [errors, setErrors] = useState<Errors>({});
  const fields = useFields(errors, false);
  // Shows the problems found, or carries on when there are none.
  const submit = (found: Errors, next: () => void) => {
    setErrors(found);
    if (Object.keys(found).length) return;
    Keyboard.dismiss();
    next();
  };
  return { ...fields, submit, setErrors };
}

function Current({ label, value }: { label: string; value: string }) {
  return (
    <View style={local.current}>
      <Text style={styles.hint}>{label}</Text>
      <Text style={[styles.body, styles.strong]}>{value}</Text>
    </View>
  );
}

export function ChangeUsernameForm({ username, notReady }: FormProps & { username: string }) {
  const [next, setNext] = useState("");
  const [password, setPassword] = useState("");
  const { field, primary, currentPasswordField, submit } = useForm();
  const save = () => {
    const errors: Errors = {};
    const bad = usernameError(next) ?? (next === username ? "That’s already your username." : null);
    if (bad) errors.username = [bad];
    if (!password) errors.current_password = [NEEDS_PASSWORD];
    submit(errors, notReady);
  };
  return (
    <View style={styles.form}>
      <Current label="Current username" value={username} />
      {field("username", "New username", {
        value: next,
        onChangeText: setNext,
        autoComplete: "username-new",
        textContentType: "username",
        maxLength: 150,
      }, "Letters, numbers, and underscores only.")}
      {currentPasswordField(password, setPassword)}
      {primary("Save username", save, !next || !password)}
    </View>
  );
}

export function ChangeEmailForm({ notReady }: FormProps) {
  const [step, setStep] = useState<"email" | "code">("email");
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [resend, setResend] = useState<Resend | null>(null);
  const { field, primary, currentPasswordField, submit, setErrors } = useForm();

  const toEmail = () => {
    setStep("email");
    setCode("");
    setErrors({});
  };
  // Going back from the code returns to the email form, not to Account Settings.
  usePreventRemove(step === "code", toEmail);

  const sendCode = () => {
    const errors: Errors = {};
    // Only the server can tell whether this is the account's email. The app is
    // never sent the full address.
    const badCurrent = emailError(current);
    if (badCurrent) errors.current_email = [badCurrent];
    const bad =
      emailError(next) ??
      (next.toLowerCase() === current.toLowerCase() ? "Enter a different email from your current one." : null);
    if (bad) errors.email = [bad];
    if (!password) errors.current_password = [NEEDS_PASSWORD];
    submit(errors, () => {
      setResend({ availableAt: Date.now() + RESEND_WAIT_MS, left: 3 });
      setStep("code");
    });
  };

  if (step === "code")
    return (
      <View style={styles.form}>
        <Text accessibilityRole="header" style={[styles.label, local.heading]}>{codeHeading.title}</Text>
        <CodeForm
          fields={{ field, primary }}
          // Replace with "Sent to <email>. It expires in 10 minutes." once the server sends codes.
          intro={
            <>
              Preview only: no code was sent to <Text style={styles.strong}>{next}</Text>. Any 6 digits will
              show how this page works.
            </>
          }
          code={code}
          setCode={setCode}
          resend={resend}
          busy={false}
          onVerify={(value) =>
            submit(/^\d{6}$/.test(value) ? {} : { code: ["Enter the 6-digit code."] }, notReady)
          }
          onResend={notReady}
          onChangeEmail={toEmail}
        />
      </View>
    );
  return (
    <View style={styles.form}>
      {field("current_email", "Current email address", {
        value: current,
        onChangeText: setCurrent,
        keyboardType: "email-address",
        autoComplete: "email",
        textContentType: "emailAddress",
        placeholder: "you@example.com",
      })}
      {field("email", "New email address", {
        value: next,
        onChangeText: setNext,
        keyboardType: "email-address",
        autoComplete: "off",
        placeholder: "new@example.com",
      }, "We’ll email it a code. Your email won’t change until you enter the code.")}
      {currentPasswordField(password, setPassword)}
      {primary("Send code", sendCode, !current || !next || !password)}
    </View>
  );
}

export function ChangePasswordForm({ notReady }: FormProps) {
  const [current, setCurrent] = useState("");
  const [form, setForm] = useState({ password: "", confirm_password: "" });
  const { primary, passwordFields, currentPasswordField, submit } = useForm();
  const save = () => {
    const errors = passwordErrors(form);
    if (!errors.password && form.password === current)
      errors.password = ["Choose a password you haven’t used before."];
    if (!current) errors.current_password = ["Enter your current password."];
    submit(errors, notReady);
  };
  return (
    <View style={styles.form}>
      <Text style={styles.body}>You’ll stay signed in here and be signed out on your other devices.</Text>
      {currentPasswordField(current, setCurrent, "Current password")}
      {passwordFields("New password", form, (next) => setForm((p) => ({ ...p, ...next })))}
      {primary("Change password", save, !current || !form.password || !form.confirm_password)}
    </View>
  );
}

export function DeleteAccountForm({ staff, onDelete }: { staff: boolean; onDelete: () => void }) {
  const [password, setPassword] = useState("");
  const { primary, currentPasswordField, submit } = useForm();
  if (staff)
    return (
      <Text style={styles.body}>
        Staff and admin accounts can’t be deleted in the app. Contact whatspoppin902@gmail.com for help.
      </Text>
    );
  return (
    <View style={styles.form}>
      <View style={local.warning}>
        <Text style={[styles.body, styles.strong]}>This can’t be undone. We’ll permanently delete:</Text>
        {["Your account and sign-in details", "Your saved spots", "Your crowd reports"].map((item) => (
          <Text key={item} style={styles.body}>•  {item}</Text>
        ))}
      </View>
      {currentPasswordField(password, setPassword)}
      {primary("Delete account", () => submit({}, onDelete), !password, true)}
    </View>
  );
}

const local = StyleSheet.create({
  current: { gap: 2 },
  heading: { fontSize: 18, lineHeight: 26 },
  warning: { backgroundColor: c.packedBg, borderRadius: 8, padding: 16, gap: 6 },
});
