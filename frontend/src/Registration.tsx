import React, { useState } from "react";
import { request } from "./api";
import { Errors, Flow, TopBar, passwordErrors, useAccountSteps } from "./AccountSteps";
import { formatBirthDate, isAtLeast18, parseBirthDate } from "./signup";

// The account is only created once the email is confirmed.
const FLOW: Flow = {
  title: "Create Account",
  path: "/auth/signup/email",
  tokenName: "signup_token",
  email: { title: "What’s your email?", subtitle: "We’ll email you a code to confirm it’s yours." },
  details: { title: "Finish your account", subtitle: "Pick a username and password." },
};

export default function Registration({
  complete,
  back,
  setTopBar,
}: {
  complete: (username: string) => void;
  back: () => void;
  setTopBar?: (bar: TopBar | null) => void;
}) {
  const [form, setForm] = useState({ username: "", first_name: "", last_name: "", date_of_birth: "", password: "", confirm_password: "" });
  const { page, field, primary, passwordFields, run, setErrors, token, busy } = useAccountSteps({ flow: FLOW, back, setTopBar });

  const createAccount = () => {
    const e: Errors = {};
    if (!form.username.trim()) e.username = ["Choose a username."];
    else if (/[^\p{L}\p{N}_]/u.test(form.username)) {
      e.username = ["Use only letters, numbers, and underscores."];
    }
    const dob = parseBirthDate(form.date_of_birth);
    if (!dob) e.date_of_birth = ["Enter a real date in MM/DD/YYYY format. It can’t be in the future."];
    else if (!isAtLeast18(dob)) e.date_of_birth = ["You must be at least 18 to create an account."];
    Object.assign(e, passwordErrors(form));
    setErrors(e);
    if (Object.keys(e).length) return;
    void run(async () => {
      const data = await request("/auth/register/", {
        method: "POST",
        body: JSON.stringify({ ...form, date_of_birth: dob, signup_token: token }),
      });
      complete(data.username);
    });
  };

  return page(() => (
    <>
      {field("first_name", "First name (optional)", {
        value: form.first_name,
        onChangeText: (value) => setForm((previous) => ({
          ...previous,
          first_name: value.replace(/[^\p{L}]/gu, ""),
        })),
        autoComplete: "given-name",
        textContentType: "givenName",
        maxLength: 150,
      })}
      {field("last_name", "Last name (optional)", {
        value: form.last_name,
        onChangeText: (value) => setForm((previous) => ({
          ...previous,
          last_name: value.replace(/[^\p{L}]/gu, ""),
        })),
        autoComplete: "family-name",
        textContentType: "familyName",
        maxLength: 150,
      })}
      {field("username", "Username", {
        value: form.username,
        onChangeText: (v) => setForm((p) => ({ ...p, username: v })),
        autoComplete: "username-new",
        textContentType: "username",
      })}
      {field("date_of_birth", "Date of birth", {
        value: form.date_of_birth,
        onChangeText: (v) => setForm((p) => ({ ...p, date_of_birth: formatBirthDate(v) })),
        keyboardType: "number-pad",
        placeholder: "MM/DD/YYYY",
      }, "You must be at least 18.")}
      {passwordFields("Password", form, (next) => setForm((p) => ({ ...p, ...next })))}
      {primary(busy ? "Creating account..." : "Create account", createAccount)}
    </>
  ));
}
