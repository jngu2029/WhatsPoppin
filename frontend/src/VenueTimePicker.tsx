import { useEffect, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { Animated, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { fromClockTime, toClockTime } from "./hours";
import { colors as c, font as f } from "./theme";
import { useReducedMotion } from "./useReducedMotion";

const ROW_HEIGHT = 44;
const PRESS_FEEDBACK_MS = 160;
const FADE_OUT_MS = 200;
const HOURS = Array.from({ length: 12 }, (_, index) => String(index + 1));
const MINUTES = Array.from({ length: 60 }, (_, index) => String(index).padStart(2, "0"));
const PERIODS = ["AM", "PM"] as const;
const webSnap = Platform.OS === "web" ? { flex: 1, scrollSnapType: "y mandatory" } : undefined;
const webSnapRow = Platform.OS === "web" ? { height: ROW_HEIGHT, scrollSnapAlign: "center" } : undefined;

function TimeWheel({ label, options, selected, onChange }: {
  label: string;
  options: readonly string[];
  selected: number;
  onChange: (index: number) => void;
}) {
  const scroll = useRef<ScrollView>(null);
  const initialIndex = useRef(selected);
  const initialized = useRef(false);
  const clamp = (index: number) => Math.max(0, Math.min(index, options.length - 1));
  const choose = (index: number) => {
    const next = clamp(index);
    onChange(next);
    scroll.current?.scrollTo({ y: next * ROW_HEIGHT, animated: false });
  };
  const keyboard = Platform.OS === "web" ? {
    "aria-valuemin": 0,
    "aria-valuemax": options.length - 1,
    "aria-valuenow": selected,
    "aria-valuetext": options[selected],
    onKeyDown: (event: KeyboardEvent) => {
      const { key } = event;
      if (key !== "ArrowUp" && key !== "ArrowDown" && key !== "Home" && key !== "End") return;
      event.preventDefault();
      if (key === "Home") choose(0);
      else if (key === "End") choose(options.length - 1);
      else choose(selected + (key === "ArrowUp" ? 1 : -1));
    },
  } : undefined;

  return (
    <View style={styles.column}>
      <Text style={styles.wheelLabel}>{label}</Text>
      <View
        accessible
        accessibilityRole="adjustable"
        role={Platform.OS === "web" ? "spinbutton" : undefined}
        accessibilityLabel={label}
        accessibilityValue={{ min: 0, max: options.length - 1, now: selected, text: options[selected] }}
        accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
        onAccessibilityAction={({ nativeEvent }) => {
          choose(selected + (nativeEvent.actionName === "increment" ? 1 : -1));
        }}
        tabIndex={0}
        {...keyboard}
        style={styles.wheel}
      >
        <View pointerEvents="none" style={styles.highlight} />
        <ScrollView
          ref={scroll}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          aria-hidden
          tabIndex={-1}
          contentOffset={{ x: 0, y: initialIndex.current * ROW_HEIGHT }}
          contentContainerStyle={styles.wheelContent}
          style={[styles.wheelScroll, webSnap]}
          showsVerticalScrollIndicator={false}
          snapToInterval={ROW_HEIGHT}
          decelerationRate="fast"
          scrollEventThrottle={16}
          onContentSizeChange={() => {
            if (initialized.current) return;
            initialized.current = true;
            scroll.current?.scrollTo({ y: initialIndex.current * ROW_HEIGHT, animated: false });
          }}
          onScroll={({ nativeEvent }) => {
            if (!initialized.current) return;
            onChange(clamp(Math.round(nativeEvent.contentOffset.y / ROW_HEIGHT)));
          }}
        >
          {options.map((option, index) => (
            <Pressable
              key={option}
              tabIndex={-1}
              onPress={() => choose(index)}
              style={[styles.wheelRow, webSnapRow]}
            >
              <Text style={[styles.wheelText, index === selected && styles.selectedText]}>{option}</Text>
            </Pressable>
          ))}
        </ScrollView>
      </View>
    </View>
  );
}

export function VenueTimePicker({ title, value, onCancel, onDone }: {
  title: string;
  value: string;
  onCancel: () => void;
  onDone: (time: string) => void;
}) {
  const [draft, setDraft] = useState(() => toClockTime(value));
  const [closing, setClosing] = useState<"cancel" | "done" | "dismiss" | null>(null);
  const [opacity] = useState(() => new Animated.Value(1));
  const exitAnimation = useRef<Animated.CompositeAnimation | null>(null);
  const reducedMotion = useReducedMotion();

  useEffect(() => () => exitAnimation.current?.stop(), []);

  const close = (action: NonNullable<typeof closing>) => {
    if (exitAnimation.current) return;
    setClosing(action);
    const selectedTime = fromClockTime(draft);
    const steps = [Animated.delay(action === "dismiss" ? 0 : PRESS_FEEDBACK_MS)];
    if (!reducedMotion) {
      steps.push(Animated.timing(opacity, {
        toValue: 0,
        duration: FADE_OUT_MS,
        useNativeDriver: Platform.OS !== "web",
      }));
    }
    const animation = Animated.sequence(steps);
    exitAnimation.current = animation;
    animation.start(({ finished }) => {
      if (!finished) return;
      if (action === "done") onDone(selectedTime);
      else onCancel();
    });
  };

  return (
    <Modal visible transparent animationType={reducedMotion ? "none" : "fade"} onRequestClose={() => close("dismiss")}>
      <Animated.View style={[styles.overlay, { opacity }]} pointerEvents={closing ? "box-only" : "auto"}>
        <Pressable
          accessible={false}
          tabIndex={-1}
          onPress={() => close("dismiss")}
          style={StyleSheet.absoluteFill}
        />
        <View
          role="dialog"
          aria-label={title}
          accessibilityViewIsModal
          onAccessibilityEscape={() => close("dismiss")}
          style={styles.dialog}
        >
          <Text style={styles.title}>{title}</Text>
          <View style={styles.columns}>
            <TimeWheel label="Hour" options={HOURS} selected={draft.hour - 1} onChange={(index) => {
              setDraft((current) => ({ ...current, hour: index + 1 }));
            }} />
            <TimeWheel label="Minute" options={MINUTES} selected={draft.minute} onChange={(minute) => {
              setDraft((current) => ({ ...current, minute }));
            }} />
            <TimeWheel label="AM or PM" options={PERIODS} selected={PERIODS.indexOf(draft.period)} onChange={(index) => {
              setDraft((current) => ({ ...current, period: PERIODS[index] }));
            }} />
          </View>
          <View style={styles.actions}>
            <Pressable
              accessibilityRole="button"
              disabled={closing !== null}
              onPress={() => close("cancel")}
              style={({ pressed }) => [styles.action, (pressed || closing === "cancel") && styles.cancelPressed]}
            >
              {({ pressed }) => (
                <Text style={[styles.cancelText, (pressed || closing === "cancel") && styles.cancelTextPressed]}>
                  Cancel
                </Text>
              )}
            </Pressable>
            <Pressable
              accessibilityRole="button"
              disabled={closing !== null}
              onPress={() => close("done")}
              style={({ pressed }) => [styles.action, styles.done, (pressed || closing === "done") && styles.donePressed]}
            >
              <Text style={styles.doneText}>Done</Text>
            </Pressable>
          </View>
        </View>
      </Animated.View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1, justifyContent: "center", alignItems: "center", padding: 20, backgroundColor: c.scrim,
  },
  dialog: { width: "100%", maxWidth: 390, backgroundColor: c.white, borderRadius: 12, padding: 20, gap: 16 },
  title: { fontFamily: f.bold, fontSize: 18, color: c.ink },
  columns: { flexDirection: "row", gap: 8 },
  column: { flex: 1, minWidth: 0, gap: 6 },
  wheelLabel: { fontFamily: f.semibold, fontSize: 13, color: c.muted, textAlign: "center" },
  wheel: { height: ROW_HEIGHT * 3, borderRadius: 8 },
  wheelScroll: { flex: 1 },
  wheelContent: { paddingVertical: ROW_HEIGHT },
  highlight: {
    position: "absolute", top: ROW_HEIGHT, left: 0, right: 0,
    height: ROW_HEIGHT, borderRadius: 8, backgroundColor: c.accentLight,
  },
  wheelRow: { height: ROW_HEIGHT, alignItems: "center", justifyContent: "center" },
  wheelText: { fontFamily: f.medium, fontSize: 18, color: c.muted },
  selectedText: { fontFamily: f.bold, color: c.accent },
  actions: { flexDirection: "row", justifyContent: "flex-end", gap: 8 },
  action: { minHeight: 44, justifyContent: "center", paddingHorizontal: 16, borderRadius: 8 },
  // Pressed: Cancel gets a gray background and dimmer text; Done turns a darker pink.
  cancelText: { fontFamily: f.bold, fontSize: 14, color: c.accent },
  cancelPressed: { backgroundColor: c.neutralPressed },
  cancelTextPressed: { color: c.muted },
  done: { backgroundColor: c.cta },
  donePressed: { backgroundColor: c.ctaPressed },
  doneText: { fontFamily: f.bold, fontSize: 14, color: c.white },
});
