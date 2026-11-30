// The form staff and admins use to add a venue or edit one. The server checks
// the account's role again on every save; hiding the entry points is only for looks.
import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import * as Location from "expo-location";
import { LocateFixed } from "lucide-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ApiError, request } from "./api";
import { DAY_NAMES, formatTime, hoursLabel, parseTime, WeeklyHours } from "./hours";
import { keyboardAvoidBehavior, keyboardScrollProps } from "./keyboard";
import { colors as c, font as f } from "./theme";

// White knob on a purple track. activeThumbColor is the web's name for the "on" knob color.
const switchColors = {
  trackColor: { true: c.highlight, false: c.border },
  thumbColor: c.white,
  activeThumbColor: c.white,
} as React.ComponentProps<typeof Switch>;

type Day = { open: boolean; opens: string; closes: string };
type Form = {
  name: string;
  description: string;
  address: string;
  city: string;
  state: string;
  latitude: string;
  longitude: string;
  cover_fee: string;
  image_url: string;
  listHours: boolean;
  days: Day[];
};
type Errors = Partial<Record<keyof Form | "hours" | `day${number}`, string>>;

const defaultDays = (): Day[] =>
  DAY_NAMES.map(() => ({ open: true, opens: "5 pm", closes: "2 am" }));
const blankForm = (): Form => ({
  name: "",
  description: "",
  address: "",
  city: "College Park",
  state: "MD",
  latitude: "",
  longitude: "",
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
    latitude: v.latitude != null ? String(Number(v.latitude)) : "",
    longitude: v.longitude != null ? String(Number(v.longitude)) : "",
    cover_fee: v.cover_fee != null ? String(Number(v.cover_fee)) : "0",
    image_url: v.image_url ?? "",
    listHours: hours !== null,
    days: hours
      ? hours.map((day) =>
          day
            ? { open: true, opens: formatTime(day.open), closes: formatTime(day.close) }
            : { open: false, opens: "5 pm", closes: "2 am" },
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
      errors[`day${i}`] = "Enter times like 5 pm or 2 am.";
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
function check(form: Form): { body?: Record<string, unknown>; errors: Errors } {
  const errors: Errors = {};
  const required: [keyof Form, string][] = [
    ["name", "Enter the venue's name."],
    ["address", "Enter the street address."],
    ["city", "Enter the city."],
  ];
  for (const [key, message] of required)
    if (!String(form[key]).trim()) errors[key] = message;
  const state = form.state.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(state)) errors.state = "Use the two-letter code, like MD.";
  const latitude = Number(form.latitude);
  const longitude = Number(form.longitude);
  if (!form.latitude.trim() || !Number.isFinite(latitude) || Math.abs(latitude) > 90)
    errors.latitude = "Enter a latitude between -90 and 90.";
  if (!form.longitude.trim() || !Number.isFinite(longitude) || Math.abs(longitude) > 180)
    errors.longitude = "Enter a longitude between -180 and 180.";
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
      address: form.address.trim(),
      city: form.city.trim(),
      state,
      // The server keeps 6 decimal places (about 10 cm).
      latitude: latitude.toFixed(6),
      longitude: longitude.toFixed(6),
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
  const [locating, setLocating] = useState(false);

  const load = useCallback(async () => {
    if (!id) return;
    setLoadError("");
    try {
      setForm(formFromServer(await request(`/venues/${id}/`, {}, token)));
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
    const days = form.days.map((day, i) => (i === index ? { ...day, ...patch } : day));
    setForm({ ...form, days });
    setErrors((current) => {
      const next = { ...current };
      delete next[`day${index}`];
      delete next.hours;
      return next;
    });
  };
  // Tidies a typed time ("5pm" -> "5 pm") once the box loses focus.
  const tidyTime = (index: number, key: "opens" | "closes") => {
    const parsed = parseTime(form.days[index][key]);
    if (parsed) setDay(index, { [key]: formatTime(parsed) });
  };

  const fillCurrentLocation = async () => {
    setLocating(true);
    setErrors(({ latitude, longitude, ...rest }) => rest);
    try {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (!permission.granted) {
        setErrors((e) => ({ ...e, latitude: "Turn on location access to use this, or type the coordinates." }));
        return;
      }
      const fix = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.High,
      });
      setForm((current) =>
        current && {
          ...current,
          latitude: fix.coords.latitude.toFixed(6),
          longitude: fix.coords.longitude.toFixed(6),
        },
      );
    } catch {
      setErrors((e) => ({ ...e, latitude: "Couldn’t get your location. Try again or type the coordinates." }));
    } finally {
      setLocating(false);
    }
  };

  const save = async () => {
    const result = check(form);
    setErrors(result.errors);
    setBanner("");
    if (!result.body) {
      setBanner("Fix the highlighted fields, then save again.");
      return;
    }
    setSaving(true);
    try {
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
      } else {
        setBanner("Couldn’t save. Check your connection and try again.");
      }
    } finally {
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
          label="Venue name"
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
        <View style={styles.row}>
          <Field
            label="Latitude"
            style={{ flex: 1 }}
            value={form.latitude}
            onChangeText={(latitude) => set({ latitude })}
            error={errors.latitude}
            placeholder="38.980700"
            keyboardType="numbers-and-punctuation"
            autoCorrect={false}
          />
          <Field
            label="Longitude"
            style={{ flex: 1 }}
            value={form.longitude}
            onChangeText={(longitude) => set({ longitude })}
            error={errors.longitude}
            placeholder="-76.937200"
            keyboardType="numbers-and-punctuation"
            autoCorrect={false}
          />
        </View>
        <Pressable
          accessibilityRole="button"
          disabled={locating}
          onPress={() => void fillCurrentLocation()}
          style={({ pressed }) => [styles.secondary, pressed && styles.pressed]}
        >
          {locating ? (
            <ActivityIndicator size="small" color={c.accent} />
          ) : (
            <LocateFixed size={18} color={c.accent} />
          )}
          <Text style={styles.secondaryText}>
            {locating ? "Finding your location…" : "Use my current location"}
          </Text>
        </Pressable>
        <Text style={styles.hint}>
          Handy when you’re standing at the venue. In Google Maps you can also
          press and hold the spot to copy its coordinates.
        </Text>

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
              midnight, so 5 pm to 2 am closes the next morning.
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
                    <Field
                      label="Opens"
                      accessibilityLabel={`${DAY_NAMES[i]} opening time`}
                      style={{ flex: 1 }}
                      value={day.opens}
                      onChangeText={(opens) => setDay(i, { opens })}
                      onBlur={() => tidyTime(i, "opens")}
                      placeholder="5 pm"
                      autoCorrect={false}
                      autoCapitalize="none"
                    />
                    <Field
                      label="Closes"
                      accessibilityLabel={`${DAY_NAMES[i]} closing time`}
                      style={{ flex: 1 }}
                      value={day.closes}
                      onChangeText={(closes) => setDay(i, { closes })}
                      onBlur={() => tidyTime(i, "closes")}
                      placeholder="2 am"
                      autoCorrect={false}
                      autoCapitalize="none"
                    />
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
          <Text style={styles.buttonText}>{id ? "Save changes" : "Add venue"}</Text>
        </Pressable>
      </ScrollView>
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
