// The form staff and admins use to add a venue or edit one. The server checks
// the account's role again on every save; hiding the entry points is only for looks.
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Keyboard,
  KeyboardAvoidingView,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import { Clock3 } from "lucide-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ApiError, request } from "./api";
import { DAY_NAMES, formatTime, hoursLabel, parseTime, WeeklyHours } from "./hours";
import { VenueTimePicker } from "./VenueTimePicker";
import { keyboardAvoidBehavior, keyboardScrollProps } from "./keyboard";
import { colors as c, font as f } from "./theme";

// White knob on a purple track. activeThumbColor is the web's name for the "on" knob color.
const switchColors = {
  trackColor: { true: c.highlight, false: c.border },
  thumbColor: c.white,
  activeThumbColor: c.white,
} as React.ComponentProps<typeof Switch>;

type Day = { open: boolean; opens: string; closes: string };
type TimeField = "opens" | "closes";
const TIME_FIELDS = [
  { key: "opens", label: "Opens", name: "opening time" },
  { key: "closes", label: "Closes", name: "closing time" },
] as const;
type Form = {
  name: string;
  description: string;
  address: string;
  city: string;
  state: string;
  zip_code: string;
  cover_fee: string;
  image_url: string;
  listHours: boolean;
  days: Day[];
};
type Errors = Partial<Record<keyof Form | "hours" | `day${number}`, string>>;

type VenueAddress = Pick<Form, "address" | "city" | "state" | "zip_code">;

function venueAddress(form: VenueAddress): VenueAddress {
  return {
    address: form.address.trim(),
    city: form.city.trim(),
    state: form.state.trim().toUpperCase(),
    zip_code: form.zip_code.trim(),
  };
}

const defaultDays = (): Day[] =>
  DAY_NAMES.map(() => ({ open: true, opens: "5:00 pm", closes: "2:00 am" }));
const blankForm = (): Form => ({
  name: "",
  description: "",
  address: "",
  city: "College Park",
  state: "MD",
  zip_code: "",
  cover_fee: "0",
  image_url: "",
  listHours: false,
  days: defaultDays(),
});

// What the server sends for one venue, turned into the form's text boxes.
function formFromServer(v: any): Form {
  const hours: WeeklyHours | null =
    Array.isArray(v.hours) && v.hours.length === 7 ? v.hours : null;
  return {
    name: v.name ?? "",
    description: v.description ?? "",
    address: v.address ?? "",
    city: v.city ?? "",
    state: v.state ?? "",
    zip_code: v.zip_code ?? "",
    cover_fee: v.cover_fee != null ? String(Number(v.cover_fee)) : "0",
    image_url: v.image_url ?? "",
    listHours: hours !== null,
    days: hours
      ? hours.map((day) =>
          day
            ? { open: true, opens: formatTime(day.open), closes: formatTime(day.close) }
            : { open: false, opens: "5:00 pm", closes: "2:00 am" },
        )
      : defaultDays(),
  };
}

// Turns the typed times into stored hours, with an error for each day that doesn't read.
function readHours(days: Day[]): { hours: WeeklyHours; errors: Errors } {
  const errors: Errors = {};
  const hours = days.map((day, i) => {
    if (!day.open) return null;
    const open = parseTime(day.opens);
    const close = parseTime(day.closes);
    if (!open || !close) {
      errors[`day${i}`] = "Choose an opening and closing time.";
      return null;
    }
    if (open === close) {
      errors[`day${i}`] = "Opening and closing times can't be the same.";
      return null;
    }
    return { open, close };
  });
  return { hours, errors };
}

// Checks the form in the app first, so most mistakes show up without a round trip.
// Returns the request body, or the errors to show under each box.
function check(form: Form): { body?: VenueAddress & Record<string, unknown>; errors: Errors } {
  const errors: Errors = {};
  const required: [keyof Form, string][] = [
    ["name", "Enter the venue's name."],
    ["address", "Enter the street address."],
    ["city", "Enter the city."],
  ];
  for (const [key, message] of required)
    if (!String(form[key]).trim()) errors[key] = message;
  const address = venueAddress(form);
  const { state, zip_code: zipCode } = address;
  if (address.address && !/^[0-9][A-Za-z0-9/-]*\s+\S/.test(address.address)) {
    errors.address = "Enter a street address with a building number.";
  }
  if (!/^[A-Z]{2}$/.test(state)) errors.state = "Use the two-letter code, like MD.";
  if (!zipCode) {
    errors.zip_code = "Enter a ZIP code.";
  } else if (!/^[0-9]{5}(-[0-9]{4})?$/.test(zipCode)) {
    errors.zip_code = "Enter a ZIP code like 20740 or 20740-1234.";
  }
  const cover = form.cover_fee.trim() === "" ? 0 : Number(form.cover_fee.replace(/^\$/, ""));
  if (!Number.isFinite(cover) || cover < 0 || cover >= 10000)
    errors.cover_fee = "Enter the cover in dollars, or 0 for no cover.";
  const image = form.image_url.trim();
  if (image && !/^https?:\/\/\S+\.\S+/i.test(image))
    errors.image_url = "Use a full web address starting with https://";
  let hours: WeeklyHours | null = null;
  if (form.listHours) {
    const read = readHours(form.days);
    hours = read.hours;
    Object.assign(errors, read.errors);
  }
  if (Object.keys(errors).length) return { errors };
  return {
    errors,
    body: {
      name: form.name.trim(),
      description: form.description.trim(),
      ...address,
      cover_fee: cover.toFixed(2),
      image_url: image,
      hours,
    },
  };
}

// The server answers with a list of messages for each field it rejected.
function serverErrors(fields: Record<string, unknown>): Errors {
  const errors: Errors = {};
  for (const [key, value] of Object.entries(fields)) {
    const message = Array.isArray(value) ? value[0] : value;
    if (typeof message === "string") errors[key as keyof Errors] = message;
  }
  return errors;
}

function Field({
  label,
  error,
  hint,
  style,
  ...input
}: React.ComponentProps<typeof TextInput> & {
  label: string;
  error?: string;
  hint?: string;
}): React.JSX.Element {
  const [focused, setFocused] = useState(false);
  return (
    <View style={[styles.fieldGroup, style]}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor={c.placeholder}
        {...input}
        onFocus={(e) => {
          setFocused(true);
          input.onFocus?.(e);
        }}
        onBlur={(e) => {
          setFocused(false);
          input.onBlur?.(e);
        }}
        style={[
          styles.field,
          input.multiline && styles.multiline,
          focused && styles.focused,
          !!error && styles.invalid,
        ]}
      />
      {error ? (
        <Text style={styles.error} accessibilityLiveRegion="polite">
          {error}
        </Text>
      ) : hint ? (
        <Text style={styles.hint}>{hint}</Text>
      ) : null}
    </View>
  );
}

export function VenueEditor({
  id,
  token,
  onSaved,
}: {
  id?: number;
  token: string;
  onSaved: (venueId: number, created: boolean) => void | Promise<void>;
}): React.JSX.Element {
  const insets = useSafeAreaInsets();
  const [form, setForm] = useState<Form | null>(id ? null : blankForm());
  const [loadError, setLoadError] = useState("");
  const [errors, setErrors] = useState<Errors>({});
  const [banner, setBanner] = useState("");
  const [saving, setSaving] = useState(false);
  const [checkingAddress, setCheckingAddress] = useState(false);
  const [timePicker, setTimePicker] = useState<{ day: number; field: TimeField; title: string } | null>(null);
  const savedAddress = useRef<VenueAddress | null>(null);
  const saveInFlight = useRef(false);

  const load = useCallback(async () => {
    if (!id) return;
    setLoadError("");
    try {
      const loaded = formFromServer(await request(`/venues/${id}/`, {}, token));
      savedAddress.current = loaded;
      setForm(loaded);
    } catch (e) {
      setLoadError(
        e instanceof ApiError && e.status === 404
          ? "This venue no longer exists."
          : e instanceof ApiError && e.status === 403
            ? "Only staff and admin accounts can edit venues."
            : "Couldn’t load this venue. Check your connection and try again.",
      );
    }
  }, [id, token]);
  useEffect(() => {
    void load();
  }, [load]);

  if (!form)
    return (
      <View style={[styles.screen, styles.center]}>
        {loadError ? (
          <>
            <Text style={[styles.body, { textAlign: "center" }]}>{loadError}</Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => void load()}
              style={({ pressed }) => [styles.secondary, pressed && styles.pressed]}
            >
              <Text style={styles.secondaryText}>Try again</Text>
            </Pressable>
          </>
        ) : (
          <ActivityIndicator color={c.accent} accessibilityLabel="Loading venue" />
        )}
      </View>
    );

  const set = (patch: Partial<Form>) => {
    setForm({ ...form, ...patch });
    setErrors((current) => {
      const next = { ...current };
      for (const key of Object.keys(patch)) delete next[key as keyof Errors];
      return next;
    });
  };
  const setDay = (index: number, patch: Partial<Day>) => {
    setForm((current) => current && {
      ...current,
      days: current.days.map((day, i) => (i === index ? { ...day, ...patch } : day)),
    });
    setErrors((current) => {
      const next = { ...current };
      delete next[`day${index}`];
      delete next.hours;
      return next;
    });
  };
  const save = async () => {
    if (saveInFlight.current) return;
    const result = check(form);
    setErrors(result.errors);
    setBanner("");
    if (!result.body) {
      setBanner("Fix the highlighted fields, then save again.");
      return;
    }
    saveInFlight.current = true;
    setSaving(true);
    try {
      const address = venueAddress(result.body);
      const previous = savedAddress.current;
      if (!previous || address.address !== previous.address || address.city !== previous.city ||
          address.state !== previous.state || address.zip_code !== previous.zip_code) {
        setCheckingAddress(true);
        await request("/venues/check-address/", {
          method: "POST",
          body: JSON.stringify(address),
        }, token);
        setCheckingAddress(false);
      }
      const saved = await request(
        id ? `/venues/${id}/` : "/venues/",
        { method: id ? "PATCH" : "POST", body: JSON.stringify(result.body) },
        token,
      );
      await onSaved(saved.id, !id);
    } catch (e) {
      if (e instanceof ApiError && e.status === 400) {
        setErrors(serverErrors(e.fields));
        setBanner("Fix the highlighted fields, then save again.");
      } else if (e instanceof ApiError && (e.status === 401 || e.status === 403)) {
        setBanner("Only staff and admin accounts can add or edit venues.");
      } else if (e instanceof ApiError && e.status === 503) {
        setBanner(e.message);
      } else {
        setBanner("Couldn’t save. Check your connection and try again.");
      }
    } finally {
      saveInFlight.current = false;
      setCheckingAddress(false);
      setSaving(false);
    }
  };

  // Shows what the venue page would say, once every open day's times read correctly.
  const typedHours = readHours(form.days);
  const previewHours = Object.keys(typedHours.errors).length ? null : typedHours.hours;

  return (
    <KeyboardAvoidingView behavior={keyboardAvoidBehavior} style={styles.screen}>
      <ScrollView
        {...keyboardScrollProps}
        contentContainerStyle={[
          styles.page,
          {
            paddingBottom: Math.max(32, insets.bottom + 16),
            paddingLeft: Math.max(24, insets.left),
            paddingRight: Math.max(24, insets.right),
          },
        ]}
      >
        <Text style={styles.sectionTitle}>About</Text>
        <Field
          label="Venue name (required)"
          value={form.name}
          onChangeText={(name) => set({ name })}
          error={errors.name}
          maxLength={150}
          autoCapitalize="words"
        />
        <Field
          label="Description"
          hint="Optional. A sentence or two about the place."
          value={form.description}
          onChangeText={(description) => set({ description })}
          error={errors.description}
          multiline
          textAlignVertical="top"
        />

        <Text style={styles.sectionTitle}>Location</Text>
        <Text style={styles.hint}>All location fields are required. The address sets the venue’s map pin.</Text>
        <Field
          label="Street address"
          value={form.address}
          onChangeText={(address) => set({ address })}
          error={errors.address}
          maxLength={255}
          autoComplete="street-address"
        />
        <View style={styles.row}>
          <Field
            label="City"
            style={{ flex: 1 }}
            value={form.city}
            onChangeText={(city) => set({ city })}
            error={errors.city}
            maxLength={100}
          />
          <Field
            label="State"
            style={{ width: 88 }}
            value={form.state}
            onChangeText={(state) => set({ state: state.toUpperCase() })}
            error={errors.state}
            maxLength={2}
            autoCapitalize="characters"
            autoCorrect={false}
          />
        </View>
        <Field
          label="ZIP code"
          value={form.zip_code}
          onChangeText={(zip_code) => set({ zip_code })}
          error={errors.zip_code}
          autoComplete="postal-code"
          maxLength={10}
          placeholder="20740"
        />

        <Text style={styles.sectionTitle}>Cover and photo</Text>
        <Field
          label="Cover fee (dollars)"
          hint="0 means no cover."
          value={form.cover_fee}
          onChangeText={(cover_fee) => set({ cover_fee })}
          error={errors.cover_fee}
          keyboardType="decimal-pad"
        />
        <Field
          label="Photo link"
          hint="Optional. A web address for the venue's photo."
          value={form.image_url}
          onChangeText={(image_url) => set({ image_url })}
          error={errors.image_url}
          placeholder="https://"
          keyboardType="url"
          autoCapitalize="none"
          autoCorrect={false}
          maxLength={500}
        />

        <Text style={styles.sectionTitle}>Hours</Text>
        <View style={styles.switchRow}>
          <Text style={[styles.label, { flex: 1 }]}>List opening hours</Text>
          <Switch
            accessibilityLabel="List opening hours"
            value={form.listHours}
            onValueChange={(listHours) => set({ listHours })}
            {...switchColors}
          />
        </View>
        {!form.listHours ? (
          <Text style={styles.hint}>The venue page will say “Hours not listed”.</Text>
        ) : (
          <>
            <Text style={styles.hint}>
              A closing time earlier than the opening time means after
              midnight, so 5:00 pm to 2:00 am closes the next morning.
            </Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                const monday = form.days[0];
                setForm({ ...form, days: form.days.map(() => ({ ...monday })) });
                setErrors(({ hours, ...rest }) =>
                  Object.fromEntries(Object.entries(rest).filter(([k]) => !k.startsWith("day"))),
                );
              }}
              style={({ pressed }) => [styles.secondary, pressed && styles.pressed]}
            >
              <Text style={styles.secondaryText}>Use Monday’s hours for every day</Text>
            </Pressable>
            {form.days.map((day, i) => (
              <View key={DAY_NAMES[i]} style={styles.day}>
                <View style={styles.dayHeader}>
                  <Text style={[styles.label, { flex: 1 }]}>{DAY_NAMES[i]}</Text>
                  <Text style={[styles.hint, { marginRight: 8 }]}>
                    {day.open ? "Open" : "Closed"}
                  </Text>
                  <Switch
                    accessibilityLabel={`Open on ${DAY_NAMES[i]}`}
                    value={day.open}
                    onValueChange={(open) => setDay(i, { open })}
                    {...switchColors}
                  />
                </View>
                {day.open && (
                  <View style={styles.row}>
                    {TIME_FIELDS.map(({ key, label, name }) => (
                      <View key={key} style={[styles.fieldGroup, styles.timeField]}>
                        <Text style={styles.label}>{label}</Text>
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={`${DAY_NAMES[i]} ${name}, ${day[key]}`}
                          onPress={() => {
                            Keyboard.dismiss();
                            setTimePicker({ day: i, field: key, title: `${DAY_NAMES[i]} ${name}` });
                          }}
                          style={({ pressed }) => [styles.field, styles.timeButton, pressed && styles.pressed]}
                        >
                          <Text style={styles.timeValue}>{day[key]}</Text>
                          <Clock3 size={16} color={c.accent} />
                        </Pressable>
                      </View>
                    ))}
                  </View>
                )}
                {errors[`day${i}`] && (
                  <Text style={styles.error}>{errors[`day${i}`]}</Text>
                )}
              </View>
            ))}
            {previewHours && (
              <Text style={styles.hint}>
                Right now the venue page would say: {hoursLabel(previewHours)}
              </Text>
            )}
          </>
        )}
        {errors.hours && <Text style={styles.error}>{errors.hours}</Text>}

        {banner ? (
          <Text style={[styles.error, { marginTop: 24 }]} accessibilityLiveRegion="polite">
            {banner}
          </Text>
        ) : null}
        <Pressable
          accessibilityRole="button"
          disabled={saving}
          onPress={() => void save()}
          style={({ pressed }) => [
            styles.button,
            saving && styles.disabled,
            pressed && styles.pressed,
          ]}
        >
          {saving && <ActivityIndicator color={c.white} />}
          <Text style={styles.buttonText}>
            {checkingAddress ? "Checking address…" : saving ? "Saving…" : id ? "Save changes" : "Add venue"}
          </Text>
        </Pressable>
      </ScrollView>
      {timePicker && (
        <VenueTimePicker
          title={timePicker.title}
          value={parseTime(form.days[timePicker.day][timePicker.field]) ?? "00:00"}
          onCancel={() => setTimePicker(null)}
          onDone={(time) => {
            setDay(timePicker.day, { [timePicker.field]: formatTime(time) });
            setTimePicker(null);
          }}
        />
      )}
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: c.background },
  center: { alignItems: "center", justifyContent: "center", padding: 24, gap: 12 },
  page: { width: "100%", maxWidth: 560, alignSelf: "center", paddingTop: 8, gap: 16 },
  sectionTitle: {
    fontFamily: f.bold,
    fontSize: 17,
    lineHeight: 25,
    letterSpacing: -0.25,
    color: c.ink,
    marginTop: 16,
  },
  row: { flexDirection: "row", gap: 12, alignItems: "flex-start" },
  fieldGroup: { gap: 8 },
  label: { fontFamily: f.semibold, fontSize: 14, color: c.ink },
  // Same look as the sign-up form (Registration.tsx).
  field: {
    borderWidth: 1,
    borderColor: c.muted,
    borderRadius: 8,
    paddingHorizontal: 14,
    paddingVertical: 12,
    minHeight: 48,
    fontFamily: f.regular,
    fontSize: 16,
    color: c.ink,
    backgroundColor: c.white,
  },
  timeField: { flex: 1, minWidth: 0 },
  timeButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 6,
  },
  timeValue: { fontFamily: f.regular, fontSize: 16, color: c.ink, flexShrink: 1 },
  multiline: { minHeight: 96 },
  focused: { borderColor: c.focus, boxShadow: `0 0 0 2px ${c.highlightLight}` },
  invalid: { borderColor: c.packed },
  hint: { fontFamily: f.regular, fontSize: 12, lineHeight: 19, color: c.muted },
  error: { fontFamily: f.medium, fontSize: 13, lineHeight: 20, color: c.packed },
  body: { fontFamily: f.regular, fontSize: 14, lineHeight: 22, color: c.ink },
  secondary: {
    flexDirection: "row",
    gap: 8,
    alignItems: "center",
    minHeight: 44,
    alignSelf: "flex-start",
  },
  secondaryText: { fontFamily: f.semibold, fontSize: 14, color: c.accent },
  switchRow: { flexDirection: "row", alignItems: "center", minHeight: 44 },
  day: {
    gap: 8,
    paddingVertical: 12,
    borderTopWidth: 1,
    borderTopColor: c.border,
  },
  dayHeader: { flexDirection: "row", alignItems: "center", minHeight: 44 },
  button: {
    minHeight: 50,
    borderRadius: 8,
    backgroundColor: c.cta,
    paddingHorizontal: 20,
    paddingVertical: 14,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
    marginTop: 16,
  },
  buttonText: { fontFamily: f.bold, fontSize: 14, color: c.white },
  disabled: { opacity: 0.45 },
  pressed: { opacity: 0.8 },
});
