import React, { useEffect, useState } from "react";
import { Keyboard, StyleSheet, Text, View } from "react-native";
import { usePreventRemove } from "@react-navigation/native";
import {
  CodeForm, Errors, Notice, Resend, codeHeading, passwordErrors, readResend, styles, useFields, useRequest,
} from "./AccountSteps";
import { request } from "./api";
import { emailError, usernameError } from "./signup";
import { colors as c } from "./theme";

// The forms opened from Account Settings. The server repeats every check.
// `token` is the signed-in account's.
type FormProps = { token: string };

const NEEDS_PASSWORD = "Enter your password.";

const post = (path: string, body: object, token: string) =>
  request(`/auth/account/${path}/`, { method: "POST", body: JSON.stringify(body) }, token);

function useForm(options?: Parameters<typeof useRequest>[0]) {
  const { errors, setErrors, message, setMessage, busy, run, clear } = useRequest(options);
  const fields = useFields(errors, busy);
  // Shows the problems found, or sends the request when there are none.
  const submit = (found: Errors, send: () => Promise<void>) => {
    setErrors(found);
    if (Object.keys(found).length) return;
    Keyboard.dismiss();
    void run(send);
  };
  return { ...fields, notice: <Notice message={message} />, setMessage, busy, submit, clear };
}

function Current({ label, value }: { label: string; value: string }) {
  return (
    <View style={local.current}>
      <Text style={styles.hint}>{label}</Text>
      <Text style={[styles.body, styles.strong]}>{value}</Text>
    </View>
  );
}

export function ChangeUsernameForm({
  token,
  username,
  onChanged,
}: FormProps & { username: string; onChanged: (username: string) => Promise<void> }) {
  const [next, setNext] = useState("");
  const [password, setPassword] = useState("");
  const { field, primary, currentPasswordField, notice, submit } = useForm();
  const save = () => {
    const errors: Errors = {};
    const bad = usernameError(next) ?? (next === username ? "That’s already your username." : null);
    if (bad) errors.username = [bad];
    if (!password) errors.current_password = [NEEDS_PASSWORD];
    submit(errors, async () => {
      const data = await post("username", { username: next, current_password: password }, token);
      await onChanged(data.username);
    });
  };
  return (
    <View style={styles.form}>
      {notice}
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

export function ChangeEmailForm({ token, onChanged }: FormProps & { onChanged: () => void }) {
  const [step, setStep] = useState<"email" | "code">("email");
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [resend, setResend] = useState<Resend | null>(null);
  // The server's progress: its token, and the new address as the server saved it.
  const [pending, setPending] = useState<{ token: string; email: string } | null>(null);
  const [done, setDone] = useState(false);
  const { field, primary, currentPasswordField, notice, setMessage, busy, submit, clear } = useForm({
    onRestart: () => {
      setPending(null);
      setStep("email");
      setCode("");
    },
    onResendLimit: setResend,
  });

  const toEmail = () => {
    if (busy) return;
    setStep("email");
    setCode("");
    clear();
  };
  // Going back from the code returns to the email form, not to Account Settings.
  usePreventRemove(step === "code" && !done, toEmail);
  // Leaves only after the line above has stopped blocking it.
  useEffect(() => {
    if (done) onChanged();
  }, [done]); // eslint-disable-line react-hooks/exhaustive-deps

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
    submit(errors, async () => {
      const data = await post("email", {
        current_email: current,
        email: next,
        current_password: password,
        email_change_token: pending?.token,
      }, token);
      setPending({ token: data.email_change_token, email: data.email });
      setResend(readResend(data));
      setStep("code");
    });
  };
  const resendCode = () =>
    submit({}, async () => {
      const data = await post("email/resend", { email_change_token: pending?.token }, token);
      setResend(readResend(data));
      setCode("");
      setMessage("We sent a new code to your email.");
    });
  const verify = (value: string) =>
    submit(/^\d{6}$/.test(value) ? {} : { code: ["Enter the 6-digit code."] }, async () => {
      await post("email/verify", { email_change_token: pending?.token, code: value }, token);
      setDone(true);
    });

  if (step === "code")
    return (
      <View style={styles.form}>
        <Text accessibilityRole="header" style={[styles.label, local.heading]}>{codeHeading.title}</Text>
        {notice}
        <CodeForm
          fields={{ field, primary }}
          intro={<>Sent to <Text style={styles.strong}>{pending?.email}</Text>. It expires in 10 minutes.</>}
          code={code}
          setCode={setCode}
          resend={resend}
          busy={busy}
          onVerify={verify}
          onResend={resendCode}
          onChangeEmail={toEmail}
        />
      </View>
    );
  return (
    <View style={styles.form}>
      {notice}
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

export function ChangePasswordForm({ token, onChanged }: FormProps & { onChanged: (token: string) => Promise<void> }) {
  const [current, setCurrent] = useState("");
  const [form, setForm] = useState({ password: "", confirm_password: "" });
  const { primary, passwordFields, currentPasswordField, notice, submit } = useForm();
  const save = () => {
    const errors = passwordErrors(form);
    if (!errors.password && form.password === current)
      errors.password = ["Choose a password you haven’t used before."];
    if (!current) errors.current_password = ["Enter your current password."];
    submit(errors, async () => {
      const data = await post("password", { ...form, current_password: current }, token);
      await onChanged(data.token);
    });
  };
  return (
    <View style={styles.form}>
      {notice}
      <Text style={styles.body}>You’ll stay signed in here and be signed out on your other devices.</Text>
      {currentPasswordField(current, setCurrent, "Current password")}
      {passwordFields("New password", form, (next) => setForm((p) => ({ ...p, ...next })))}
      {primary("Change password", save, !current || !form.password || !form.confirm_password)}
    </View>
  );
}

export function DeleteAccountForm({
  token,
  staff,
  confirm,
  onDeleted,
}: FormProps & {
  staff: boolean;
  // Asks "are you sure?", then calls `proceed` on yes.
  confirm: (proceed: () => void) => void;
  onDeleted: () => Promise<void>;
}) {
  const [password, setPassword] = useState("");
  const { primary, currentPasswordField, notice, submit } = useForm();
  const remove = () =>
    submit({}, async () => {
      await post("delete", { current_password: password }, token);
      await onDeleted();
    });
  if (staff)
    return (
      <Text style={styles.body}>
        Staff and admin accounts can’t be deleted in the app. Contact whatspoppin902@gmail.com for help.
      </Text>
    );
  return (
    <View style={styles.form}>
      {notice}
      <View style={local.warning}>
        <Text style={[styles.body, styles.strong]}>This can’t be undone. We’ll permanently delete:</Text>
        {["Your account and sign-in details", "Your saved spots", "Your crowd reports"].map((item) => (
          <Text key={item} style={styles.body}>•  {item}</Text>
        ))}
      </View>
      {currentPasswordField(password, setPassword)}
      {primary("Delete account", () => confirm(remove), !password, true)}
    </View>
  );
}

const local = StyleSheet.create({
  current: { gap: 2 },
  heading: { fontSize: 18, lineHeight: 26 },
  warning: { backgroundColor: c.packedBg, borderRadius: 8, padding: 16, gap: 6 },
});
