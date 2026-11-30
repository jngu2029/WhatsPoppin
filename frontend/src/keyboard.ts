import { Platform } from "react-native";

// Keeps the focused text box, and the content right under it, visible above the
// phone keyboard.
//
// Android: apps draw edge to edge, so the window no longer shrinks when the
// keyboard opens. Wrapping a screen in KeyboardAvoidingView with this behavior
// pads it by the part the keyboard covers, and the scroll view inside then
// scrolls the focused box back into view on its own.
//
// iOS: a scroll view with automaticallyAdjustKeyboardInsets adds room under its
// content for the keyboard and scrolls the focused box above it, so the screen
// itself doesn't need padding (padding it too would leave a gap).
export const keyboardAvoidBehavior =
  Platform.OS === "android" ? "padding" : undefined;

// Spread onto every scroll view that contains a text box.
export const keyboardScrollProps = {
  automaticallyAdjustKeyboardInsets: true,
  keyboardShouldPersistTaps: "handled",
} as const;

// Mobile Chrome on the web normally lays the keyboard over the page. Asking it
// to resize the page instead lets the scrolling area end above the keyboard, so
// search results and form fields can be scrolled into view. Safari ignores it
// and already scrolls the focused box into view.
export function resizePageForKeyboard() {
  if (Platform.OS !== "web" || typeof document === "undefined") return;
  const meta = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
  if (!meta || meta.content.includes("interactive-widget")) return;
  meta.content = `${meta.content}, interactive-widget=resizes-content`;
}
