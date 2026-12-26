import React, { useState } from "react";
import { Pressable, Text } from "react-native";
import { request } from "./api";
import { Flow, TopBar, passwordErrors, styles, useAccountSteps } from "./AccountSteps";

const FLOW: Flow = {
  title: "Account Recovery",
  path: "/auth/recovery/email",
  tokenName: "recovery_token",
  email: { title: "What’s your email?", subtitle: "Enter the email you signed up with. We’ll send it a code." },
  details: { title: "Choose a new password", subtitle: "It can’t be one you’ve used before." },
};

export default function AccountRecovery({
  complete,
  back,
  createAccount,
  setTopBar,
}: {
  complete: (email: string) => void;
  back: () => void;
  createAccount: () => void;
  setTopBar?: (bar: TopBar | null) => void;
}) {
  const [form, setForm] = useState({ password: "", confirm_password: "" });
  const { page, primary, passwordFields, run, setErrors, token, busy } = useAccountSteps({
    flow: FLOW,
    back,
    setTopBar,
    emailHelp: (errorCode) =>
      errorCode === "no_account" ? (
        <Pressable accessibilityRole="button" onPress={createAccount} style={styles.secondary}>
          <Text style={styles.secondaryText}>Create an account</Text>
        </Pressable>
      ) : null,
  });

  const changePassword = () => {
    const errors = passwordErrors(form);
    setErrors(errors);
    if (Object.keys(errors).length) return;
    void run(async () => {
      const data = await request("/auth/recovery/password/", {
        method: "POST",
        body: JSON.stringify({ ...form, recovery_token: token }),
      });
      complete(data.email);
    });
  };

  return page(() => (
    <>
      {passwordFields("New password", form, (next) => setForm((p) => ({ ...p, ...next })))}
      {primary(busy ? "Changing password..." : "Change password", changePassword)}
    </>
  ));
}
