import Registration from "./src/Registration";
import AccountRecovery from "./src/AccountRecovery";
import type { TopBar } from "./src/AccountSteps";
import { ChangeEmailForm, ChangePasswordForm, ChangeUsernameForm, DeleteAccountForm } from "./src/AccountChanges";
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  ActivityIndicator,
  Animated,
  AppState,
  Image,
  KeyboardAvoidingView,
  Linking,
  Modal,
  PanResponder,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";
import {
  SafeAreaProvider,
  SafeAreaView,
  useSafeAreaInsets,
} from "react-native-safe-area-context";
import { StatusBar } from "expo-status-bar";
import * as SplashScreen from "expo-splash-screen";
import {
  useFonts,
  Manrope_400Regular,
  Manrope_500Medium,
  Manrope_600SemiBold,
  Manrope_700Bold,
  Manrope_800ExtraBold,
} from "@expo-google-fonts/manrope";
import * as Location from "expo-location";
import {
  NavigationContainer,
  useFocusEffect,
  useNavigationContainerRef,
  useNavigation,
  NavigatorScreenParams,
} from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import {
  createBottomTabNavigator,
  BottomTabBarProps,
} from "@react-navigation/bottom-tabs";
import {
  ArrowLeft,
  ArrowUpRight,
  Bookmark,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clock3,
  Compass,
  Eye,
  EyeOff,
  Info,
  List,
  LocateFixed,
  LogOut,
  Map as MapIcon,
  MapPin,
  Menu,
  Search,
  Settings2,
  ShieldCheck,
  UserRound,
  Users,
  X,
  Flame,
  TrendingUp,
  TrendingDown,
  Pencil,
  Plus,
  Building2,
} from "lucide-react-native";
import Svg, { Line, Circle, Text as SvgText } from "react-native-svg";
import { keyboardAvoidBehavior, keyboardScrollProps } from "./src/keyboard";
import { DAY_NAMES, dayHoursLabel, hoursLabel } from "./src/hours";
import { VenueEditor } from "./src/VenueEditor";
import { colors as c, font as f, levels } from "./src/theme";
import {
  Venue,
  Report,
  ServerCrowd,
  collegePark,
  crowdSummary,
  crowdTrendBuckets,
  crowdTrendLabel,
  crowdTrendRange,
  crowdPositionLevel,
  currentCrowdPosition,
  crowdNow,
  crowdDirection,
  distanceMiles,
  ageLabel,
  signInIdentifierError,
} from "./src/data";
import { API_URL, Account, ApiError, loadVenues, request } from "./src/api";
import { createProfileCache, getEmptySnapshot, loadAccountData, subscribeToNothing, type ProfileCache } from "./src/profileCache";
import MapPanel from "./src/MapPanel";
import { readSession, saveSession, clearSession } from "./src/session";
import { useReducedMotion } from "./src/useReducedMotion";
import {
  LocationAccess,
  openLocationSettings,
  useLocationAccess,
} from "./src/locationAccess";
import { useAppDimensions, MOBILE_PREVIEW_WIDTH } from "./src/useAppDimensions";

type Store = {
  venues: Venue[];
  reports: Report[];
  crowd: Record<number, ServerCrowd>;
  saved: number[];
  ready: boolean;
  error: string;
  refreshing: boolean;
  account: Account | null;
  // "Admin", "Staff", or null for a community member. Undefined until the server answers.
  role: string | null | undefined;
  // Staff and admins can add and edit venues. The server checks again on every save.
  isStaff: boolean;
  roleRefreshFailed: boolean;
  profileCache: ProfileCache | null;
  origin: typeof collegePark;
  radius: number;
  reportVenue: Venue | null;
  toggleSave: (id: number) => Promise<void>;
  refresh: () => Promise<void>;
  openReport: (v?: Venue) => void;
  // Resolves to whether the server confirmed the reporter was at the venue (null when it can't tell).
  submitReport: (level: number, wait: number | null) => Promise<boolean | null>;
  setReportVenue: (v: Venue | null) => void;
  setOrigin: (o: typeof collegePark) => void;
  setRadius: (r: number) => void;
  signIn: (u: string, p: string) => Promise<void>;
  signOut: () => Promise<void>;
  // Keep this device signed in after the server changed the username or token.
  updateAccount: (changes: Partial<Account>) => Promise<void>;
  // Clear the session after the server deleted the account.
  accountDeleted: () => Promise<void>;
  toast: (text: string) => void;
  setPicker: (p: boolean) => void;
  setLocationSheet: (p: boolean) => void;
  setMenuOpen: (open: boolean) => void;
  // The page title shown in the top bar once the page's own title scrolls away.
  headerTitle: string | null;
  setHeaderTitle: React.Dispatch<React.SetStateAction<string | null>>;
  // A page inside the You tab (sign-up) that puts its back arrow and title in the top bar.
  topBar: TopBar | null;
  setTopBar: (bar: TopBar | null) => void;
};
const Context = createContext<Store>(null!);
const useStore = (): Store => useContext(Context);

// Puts `title` in the top bar while the page's own title is scrolled out of view.
// Attach onTitleLayout to a direct child of the ScrollView content that holds the title.
function useScrollTitle(title: string | null) {
  const { setHeaderTitle } = useStore();
  const titleBottom = useRef(Infinity);
  const offset = useRef(0);
  const focused = useRef(false);
  const update = useCallback(() => {
    if (!focused.current) return;
    setHeaderTitle(title && offset.current > titleBottom.current ? title : null);
  }, [title, setHeaderTitle]);
  useFocusEffect(
    useCallback(() => {
      focused.current = true;
      update();
      return () => {
        focused.current = false;
        // Only clear our own title, in case the next page already set its own.
        setHeaderTitle((current) => (current === title ? null : current));
      };
    }, [update, title, setHeaderTitle]),
  );
  return {
    scrollProps: {
      scrollEventThrottle: 16,
      onScroll: (e: NativeSyntheticEvent<NativeScrollEvent>) => {
        offset.current = e.nativeEvent.contentOffset.y;
        update();
      },
    },
    onTitleLayout: (e: LayoutChangeEvent) => {
      const { y, height } = e.nativeEvent.layout;
      titleBottom.current = y + height;
      update();
    },
  };
}
type Routes = {
  Main: NavigatorScreenParams<{
    Nearby: undefined;
    Saved: undefined;
    Profile: { auth?: "signIn" | "register" } | undefined;
  }>;
  Venue: { id: number };
  Search: { savedOnly?: boolean } | undefined;
  ManageVenues: undefined;
  VenueEditor: { id?: number } | undefined;
  Privacy: undefined;
  AccountSettings: undefined;
  ChangeUsername: undefined;
  ChangeEmail: undefined;
  ChangePassword: undefined;
  DeleteAccount: undefined;
};
// These pages have a back arrow, but their title only moves to the top bar on scroll.
const SETTINGS_PAGES = ["Privacy", "AccountSettings", "ChangeUsername", "ChangeEmail", "ChangePassword", "DeleteAccount"];
const Stack = createNativeStackNavigator<Routes>();
const Tabs = createBottomTabNavigator();
const LOGO = require("./assets/logo.png");
// How long saving/unsaving a venue waits before it can be pressed again.
const SAVE_COOLDOWN_MS = 500;
// Native builds: hold the splash screen (logo on plum, see app.json) until App hides it.
void SplashScreen.preventAutoHideAsync().catch(() => {});
const waitLabels = ["0–5 min", "5–10 min", "10–20 min", "20–30 min", "30+ min"];

function Copy({
  children,
  style,
  ...props
}: React.ComponentProps<typeof Text>): React.JSX.Element {
  return (
    <Text {...props} style={[s.text, style]}>
      {children}
    </Text>
  );
}
function IconButton({
  icon: Icon,
  label,
  onPress,
  active = false,
}: {
  icon: any;
  label: string;
  onPress: () => void;
  active?: boolean;
}): React.JSX.Element {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: active }}
      onPress={onPress}
      style={({ pressed }) => [s.iconButton, pressed && s.pressed]}
    >
      <Icon
        size={22}
        color={active ? c.accent : c.ink}
        fill={active ? (Icon === Bookmark ? c.savedFill : c.accentLight) : "none"}
        strokeWidth={1.7}
      />
    </Pressable>
  );
}
function Button({
  children,
  onPress,
  outline = false,
  danger = false,
  disabled = false,
  busy = false,
  icon: Icon,
  style,
}: {
  children: string;
  onPress: () => void;
  outline?: boolean;
  // Red instead of plum. Only for outline buttons.
  danger?: boolean;
  disabled?: boolean;
  busy?: boolean;
  icon?: any;
  style?: any;
}): React.JSX.Element {
  const outlineColor = danger ? c.packed : c.accent;
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled || busy}
      onPress={onPress}
      style={({ pressed }) => [
        s.button,
        outline && s.buttonOutline,
        outline && { borderColor: outlineColor },
        (disabled || busy) && s.disabled,
        pressed && { opacity: 0.8 },
        style,
      ]}
    >
      {busy ? (
        <ActivityIndicator color={outline ? outlineColor : c.white} />
      ) : Icon ? (
        <Icon
          size={19}
          color={outline ? outlineColor : c.white}
          strokeWidth={1.8}
        />
      ) : null}
      <Copy
        style={[s.buttonText, outline && { color: outlineColor }]}
        numberOfLines={1}
      >
        {children}
      </Copy>
    </Pressable>
  );
}
function Crowd({
  venueId,
  large = false,
  alignLeft = false,
}: {
  venueId: number;
  large?: boolean;
  // Lists line the label and meter up on the right; cards and the venue page on the left.
  alignLeft?: boolean;
}): React.JSX.Element {
  const { reports, crowd } = useStore();
  const now = Date.now();
  // Same level on every screen: the newest dot on the venue's trend graph.
  const shown = crowdNow(venueId, reports, now, crowd[venueId]);
  const summary = shown.summary;
  const high = shown.high;
  const filledSegments = shown.bars;
  const darkness = Math.max(0, (filledSegments - 1) / (levels.length - 1));
  const meterColor = `hsl(140, 70%, ${52 - 32 * darkness}%)`;
  const color = shown.stale || high === null ? c.muted : levels[high].color;
  const label = shown.label;
  return (
    <View style={[s.crowd, (large || alignLeft) && { alignItems: "flex-start" }]}>
      <Copy
        style={[
          s.crowdName,
          { color },
          large && { fontSize: 30, lineHeight: 40 },
        ]}
      >
        {label}
      </Copy>
      <View
        accessibilityLabel={
          summary.stale
            ? "No recent crowd report"
            : `Crowd level: ${label}`
        }
        style={[s.meter, large && { width: 132, height: 7 }]}
      >
        {levels.map((level, i) => {
          const fill = Math.max(0, Math.min(1, filledSegments - i));
          return (
            <View key={level.name} style={s.meterPart}>
              {fill > 0 && (
                <View
                  style={{ width: `${fill * 100}%`, height: "100%", backgroundColor: meterColor }}
                />
              )}
            </View>
          );
        })}
      </View>
    </View>
  );
}
function VenuePhoto({
  venue,
  style,
}: {
  venue: Venue;
  style?: any;
}): React.JSX.Element {
  const [failed, setFailed] = useState(false);
  return (
    <View style={[s.photo, style]}>
      {venue.image && !failed ? (
        <Image
          source={{ uri: venue.image }}
          resizeMode="cover"
          style={StyleSheet.absoluteFill}
          onError={() => setFailed(true)}
          accessibilityLabel={`${venue.name}, illustrative venue photo`}
        />
      ) : (
        <View style={s.photoFallback}>
          <Users color={c.accent} size={30} strokeWidth={1.4} />
        </View>
      )}
    </View>
  );
}
// The bookmark as a status icon only (same look as the tappable one on Nearby).
function SavedMark({ saved }: { saved: boolean }): React.JSX.Element {
  return (
    <View
      accessible
      accessibilityLabel={saved ? "Saved" : "Not saved"}
      style={s.iconButton}
    >
      <Bookmark
        size={22}
        color={saved ? c.accent : c.ink}
        fill={saved ? c.savedFill : "none"}
        strokeWidth={1.7}
      />
    </View>
  );
}
// Venue page: one button that saves or unsaves, then waits 0.5 s before it
// can be pressed again. Saved state is shared, so every bookmark icon updates.
function SaveVenueButton({ venueId }: { venueId: number }): React.JSX.Element {
  const store = useStore();
  const saved = store.saved.includes(venueId);
  const [coolingDown, setCoolingDown] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: coolingDown }}
      disabled={coolingDown}
      onPress={async () => {
        setCoolingDown(true);
        try {
          await store.toggleSave(venueId);
        } finally {
          timer.current = setTimeout(() => setCoolingDown(false), SAVE_COOLDOWN_MS);
        }
      }}
      style={({ pressed }) => [
        s.saveVenueButton,
        // Saved: the saved-icon pink. Not saved: the "Moderate" crowd color.
        { backgroundColor: saved ? c.savedFill : levels[1].color },
        pressed && { opacity: 0.85 },
      ]}
    >
      <Bookmark size={16} color={c.white} fill={saved ? c.white : "none"} strokeWidth={1.8} />
      <Copy style={s.saveVenueText}>
        {saved ? "Remove venue from saved" : "Save this venue"}
      </Copy>
    </Pressable>
  );
}
function VenueRow({
  venue,
  compact = false,
  canSave = false,
  checkIn = false,
}: {
  venue: Venue;
  compact?: boolean;
  // Only the Nearby list lets people save or unsave from the bookmark icon.
  // Elsewhere it just shows whether the venue is saved.
  canSave?: boolean;
  // Saved list: show whether the crowd is growing, and fade spots with no recent reports.
  checkIn?: boolean;
}): React.JSX.Element {
  const store = useStore();
  const nav = useNavigation<any>();
  const { width } = useAppDimensions();
  const now = Date.now();
  const shown = crowdNow(venue.id, store.reports, now, store.crowd[venue.id]);
  const summary = shown.summary;
  const distance = distanceMiles(venue, store.origin);
  const direction = checkIn && !shown.stale ? crowdDirection(venue.id, store.reports, now) : null;
  return (
    <View
      style={[
        s.venueRow,
        compact && { paddingVertical: 12 },
        checkIn && shown.stale && { opacity: 0.55 },
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`View ${venue.name}, ${shown.stale ? "needs update" : shown.label}${
          direction === "up" ? ", getting busier" : direction === "down" ? ", calming down" : ""
        }`}
        onPress={() => nav.navigate("Venue", { id: venue.id })}
        style={({ pressed }) => [s.rowMain, pressed && { opacity: 0.7 }]}
      >
        <VenuePhoto
          venue={venue}
          style={compact || width < 600 ? { width: 64, height: 80 } : undefined}
        />
        <View style={s.rowContent}>
          <Copy style={s.venueName}>{venue.name}</Copy>
          <Copy style={s.meta}>{distance.toFixed(1)} mi</Copy>
          <View style={s.freshness}>
            <Clock3 size={12} color={c.muted} strokeWidth={1.7} />
            <Copy style={s.small}>{ageLabel(summary.age)}</Copy>
            {summary.total > 1 && (
              <>
                <View style={s.metaDot} />
                <CheckCheck size={13} color={c.muted} />
                <Copy style={s.small}>{summary.agreeing} agree</Copy>
              </>
            )}
          </View>
          {direction && (
            <View style={s.direction}>
              {direction === "up" ? (
                <TrendingUp size={14} color={c.packed} strokeWidth={2} />
              ) : (
                <TrendingDown size={14} color={c.quiet} strokeWidth={2} />
              )}
              <Copy style={[s.directionText, { color: direction === "up" ? c.packed : c.quiet }]}>
                {direction === "up" ? "Getting busier" : "Calming down"}
              </Copy>
            </View>
          )}
          {checkIn && shown.stale && (
            <Copy style={s.small}>No reports in the last 30 min</Copy>
          )}
        </View>
      </Pressable>
      <View style={s.rowTrailing}>
        {canSave ? (
          <IconButton
            icon={Bookmark}
            label={
              store.saved.includes(venue.id)
                ? `Unsave ${venue.name}`
                : `Save ${venue.name}`
            }
            active={store.saved.includes(venue.id)}
            onPress={() => void store.toggleSave(venue.id)}
          />
        ) : (
          <SavedMark saved={store.saved.includes(venue.id)} />
        )}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`View crowd at ${venue.name}`}
          onPress={() => nav.navigate("Venue", { id: venue.id })}
        >
          <Crowd venueId={venue.id} />
        </Pressable>
      </View>
    </View>
  );
}
type CurrentRoute = { name: string; params?: any } | undefined;
function Brand({
  route,
  onBack,
}: {
  route: CurrentRoute;
  onBack: () => void;
}): React.JSX.Element {
  const { headerTitle, venues, topBar, setMenuOpen } = useStore();
  const { top } = useSafeAreaInsets();
  const { height } = useAppDimensions();
  // Search and venue pages put their back arrow and title in this bar.
  const tabBar = route?.name === "Profile" ? topBar : null;
  const pageTitle =
    route?.name === "Search"
      ? "Search"
      : route?.name === "Venue"
        ? venues.find((v) => v.id === route.params?.id)?.name ?? "Venue"
        : route?.name === "ManageVenues"
          ? "Manage Venues"
          : route?.name === "VenueEditor"
            ? route.params?.id
              ? "Edit Venue"
              : "New Venue"
            : tabBar?.title ?? null;
  const showBack = !!pageTitle || SETTINGS_PAGES.includes(route?.name ?? "");
  return (
    <View style={[s.brandOuter, { paddingTop: top }]}>
      {/* Equal-width sides keep the text centered, lined up with page titles. */}
      <View style={[s.brandBar, height < 500 && { height: 44 }]}>
        <View style={s.brandSide}>
          {showBack ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Go back"
              onPress={tabBar ? tabBar.onBack : onBack}
              style={({ pressed }) => [
                s.iconButton,
                s.brandBack,
                pressed && { backgroundColor: "rgba(255,255,255,0.16)" },
              ]}
            >
              <ArrowLeft size={24} color={c.onPrimary} strokeWidth={2} />
            </Pressable>
          ) : (
            <Image
              source={LOGO}
              style={[s.brandLogo, height < 500 && { width: 30, height: 30 }]}
              accessible={false}
            />
          )}
        </View>
        <Copy accessibilityRole="header" style={s.wordmark} numberOfLines={1}>
          {pageTitle ?? headerTitle ?? "WhatsPoppin"}
        </Copy>
        <View style={s.brandSide}>
          {!showBack && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Open menu"
              onPress={() => setMenuOpen(true)}
              style={({ pressed }) => [
                s.iconButton,
                s.brandMenu,
                pressed && { backgroundColor: "rgba(255,255,255,0.16)" },
              ]}
            >
              <Menu size={26} color={c.onPrimary} strokeWidth={2} />
            </Pressable>
          )}
        </View>
      </View>
    </View>
  );
}
function BottomBar({
  state,
  descriptors,
  navigation,
}: BottomTabBarProps): React.JSX.Element {
  const { bottom } = useSafeAreaInsets();
  const { height } = useAppDimensions();
  const icons: Record<string, any> = {
    Nearby: Compass,
    Saved: Bookmark,
    Profile: UserRound,
  };
  return (
    <View style={[s.tabOuter, { paddingBottom: Math.max(bottom, 8) }]}>
      <View style={s.tabInner}>
        {state.routes.map((route, i) => {
          const selected = state.index === i;
          const Icon = icons[route.name];
          return (
            <Pressable
              key={route.key}
              accessibilityRole="tab"
              accessibilityState={{ selected }}
              onPress={() => {
                const event = navigation.emit({
                  type: "tabPress",
                  target: route.key,
                  canPreventDefault: true,
                });
                if (!selected && !event.defaultPrevented)
                  navigation.navigate(route.name);
              }}
              style={({ pressed }) => [
                s.tab,
                height < 500 && { minHeight: 48, paddingTop: 6 },
                pressed && s.pressed,
              ]}
            >
              <Icon
                color={selected ? c.accent : c.muted}
                size={23}
                strokeWidth={selected ? 2.1 : 1.6}
              />
              <Copy
                style={[
                  s.tabText,
                  selected && { color: c.accent, fontFamily: f.bold },
                ]}
              >
                {route.name === "Profile" ? "You" : route.name}
              </Copy>
              {selected && <View style={s.tabIndicator} />}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}
function Nearby(): React.JSX.Element {
  return <VenueDiscovery />;
}

function Saved(): React.JSX.Element {
  return <VenueDiscovery savedOnly />;
}

function VenueDiscovery({ savedOnly = false }: { savedOnly?: boolean }): React.JSX.Element {
  const store = useStore();
  const nav = useNavigation<any>();
  const { width, height } = useAppDimensions();
  const compact = height < 500;
  const desktop = width >= 1000;
  const [mode, setMode] = useState("List");
  const [selectedLevels, setSelectedLevels] = useState<number[]>([]);
  const allCrowds = selectedLevels.length === 0;
  const sortOptions = { distance: "Nearest", quietest: "Quietest", crowded: "Most crowded" };
  // Nearby helps pick a place (closest first); Saved checks on your spots (busiest first).
  const [sort, setSort] = useState<keyof typeof sortOptions>(savedOnly ? "crowded" : "distance");
  const [sortOpen, setSortOpen] = useState(false);
  // Saved only: an optional distance limit (null = any distance) and its filter sheet.
  const [maxDistance, setMaxDistance] = useState<number | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const activeFilters = selectedLevels.length + (maxDistance === null ? 0 : 1);
  const clearFilters = () => {
    setSelectedLevels([]);
    setMaxDistance(null);
  };
  const showSort = desktop || mode === "List";
  const title = savedOnly ? "Saved Spots" : "Nearby Tonight";
  const sourceVenues = savedOnly
    ? store.venues.filter((venue) => store.saved.includes(venue.id))
    : store.venues;
  const now = Date.now();
  const rated = sourceVenues.map((venue) => {
    const shown = crowdNow(venue.id, store.reports, now, store.crowd[venue.id]);
    return {
      venue,
      distance: distanceMiles(venue, store.origin),
      // A finer number than the level, so "Busy–Packed" sorts above "Busy".
      level: shown.value,
      range: shown.low === null || shown.high === null ? null : { low: shown.low, high: shown.high },
    };
  });
  // Nearby keeps to the search radius. Saved shows every bookmark unless the
  // person picks a distance in Filters, so saved spots never vanish when they travel.
  const passes = (
    { distance, level, range }: (typeof rated)[number],
    crowdLevels: number[],
    distanceLimit: number | null,
  ) =>
    (savedOnly
      ? distanceLimit === null || distance <= distanceLimit
      : distance <= store.radius) &&
    (crowdLevels.length === 0 ||
      (level !== null &&
        crowdLevels.some(
          (selected) => selected >= (range?.low ?? level) && selected <= (range?.high ?? level),
        )));
  const countMatching = (crowdLevels: number[], distanceLimit: number | null) =>
    rated.filter((v) => passes(v, crowdLevels, distanceLimit)).length;
  const venues = rated
    .filter((v) => passes(v, selectedLevels, maxDistance))
    .sort((a, b) => {
      // On Saved, spots with no recent reports always go last.
      if (savedOnly && (a.level === null) !== (b.level === null)) return a.level === null ? 1 : -1;
      if (sort === "distance" || a.level === b.level) return a.distance - b.distance;
      if (a.level === null) return 1;
      if (b.level === null) return -1;
      return sort === "crowded" ? b.level - a.level : a.level - b.level;
    })
    .map(({ venue }) => venue);
  // Nearby: the busiest spots in the current results (Busy or more), up to five.
  const popping = savedOnly
    ? []
    : rated
        .filter((v) => passes(v, selectedLevels, maxDistance) && v.level !== null && v.level >= 1.75)
        .sort((a, b) => b.level! - a.level! || a.distance - b.distance)
        .slice(0, 5)
        .map(({ venue }) => venue);
  const { scrollProps, onTitleLayout } = useScrollTitle(title);
  return (
    <ScrollView
      {...scrollProps}
      style={s.screen}
      contentContainerStyle={[
        s.page,
        compact && { paddingTop: 8 },
        !desktop && mode === "List" && { paddingBottom: 16 },
      ]}
      refreshControl={
        <RefreshControl
          refreshing={store.refreshing}
          onRefresh={() => void store.refresh()}
          tintColor={c.accent}
        />
      }
    >
      <View onLayout={onTitleLayout} style={[s.pageHeading, compact && { marginBottom: 8 }]}>
        <View style={{ flex: 1 }}>
          <Copy
            accessibilityRole="header"
            style={[s.title, compact && { fontSize: 22, lineHeight: 30 }]}
          >
            {title}
            {savedOnly && sourceVenues.length > 0 && (
              // Plain Text so it keeps the title's size; Copy would reset it.
              <Text style={{ color: c.muted, fontFamily: f.semibold }}>
                {` · ${sourceVenues.length}`}
              </Text>
            )}
          </Copy>
        </View>
      </View>
      {!compact && (
        <Pressable
          accessibilityRole="button"
          onPress={() => nav.navigate("Search", savedOnly ? { savedOnly: true } : undefined)}
          style={({ pressed }) => [s.searchBar, pressed && s.pressed]}
        >
          <Search size={19} color={c.muted} strokeWidth={1.7} />
          <Copy style={s.searchPlaceholder} numberOfLines={1}>
            Bar, neighborhood, or street
          </Copy>
        </Pressable>
      )}
      {!savedOnly && (
        <View style={[s.controls, compact && { marginBottom: 8 }]}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={s.filters}
          >
            <CrowdChips selected={selectedLevels} setSelected={setSelectedLevels} />
          </ScrollView>
        </View>
      )}
      {store.error ? (
        <View style={s.errorBanner}>
          <Info color={c.packed} size={18} />
          <Copy style={[s.small, { color: c.packed, flex: 1 }]}>
            {store.error}
          </Copy>
          <Pressable
            onPress={() => void store.refresh()}
            accessibilityRole="button"
          >
            <Copy style={s.link}>Retry</Copy>
          </Pressable>
        </View>
      ) : null}
      <View style={[s.resultsHeader, s.nearbyControls]}>
        <View style={[s.locationBlock, savedOnly && s.savedControls]}>
          {savedOnly ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={
                activeFilters ? `Filters, ${activeFilters} on` : "Filters"
              }
              onPress={() => {
                setFiltersOpen(true);
                setSortOpen(false);
              }}
              style={({ pressed }) => [
                s.filter,
                activeFilters > 0 && { borderColor: c.accent },
                pressed && s.pressed,
              ]}
            >
              <Settings2 size={17} color={c.accent} />
              <Copy style={s.filterText}>Filters</Copy>
              {activeFilters > 0 && (
                <View style={s.filterCount}>
                  <Copy style={s.filterCountText}>{activeFilters}</Copy>
                </View>
              )}
            </Pressable>
          ) : (
          <View style={s.locationControls}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Change search area"
            onPress={() => store.setLocationSheet(true)}
            style={s.locationButton}
          >
            <MapPin size={17} color={c.accent} strokeWidth={1.8} />
            <Copy style={s.locationText} numberOfLines={1}>
              {store.origin === collegePark
                ? "College Park, MD"
                : "Near your location"}
            </Copy>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Open location filters"
              onPress={() => store.setLocationSheet(true)}
              style={({ pressed }) => [s.locationFilterButton, pressed && s.pressed]}
            >
              {({ pressed }) => <Settings2 size={20} color={pressed ? c.ink : c.muted} />}
            </Pressable>
          </View>
          )}
          {showSort && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Sort venues: ${sortOptions[sort]}`}
              accessibilityState={{ expanded: sortOpen }}
              onPress={() => setSortOpen((open) => !open)}
              style={[s.sortButton, savedOnly && { marginTop: 0, alignSelf: "center" }]}
            >
              <Copy style={s.small}>{sortOptions[sort]}</Copy>
              <ChevronDown size={14} color={c.muted} />
            </Pressable>
          )}
        </View>
        {!desktop && (
          <View style={s.segment}>
            {["List", "Map"].map((item) => {
              const Icon = item === "List" ? List : MapIcon;
              const selected = mode === item;
              const foreground = selected ? c.white : c.ink;
              return (
                <Pressable
                  key={item}
                  accessibilityRole="button"
                  accessibilityLabel={item}
                  accessibilityState={{ selected }}
                  onPress={() => {
                    setMode(item);
                    setSortOpen(false);
                  }}
                  style={[s.segmentItem, selected && s.filterSelected]}
                >
                  <Icon size={15} color={foreground} />
                  <Copy style={[s.segmentText, { color: foreground }]}>
                    {item}
                  </Copy>
                </Pressable>
              );
            })}
          </View>
        )}
      </View>
      {showSort && sortOpen && (
        <View style={s.sortMenu}>
          {(Object.keys(sortOptions) as (keyof typeof sortOptions)[]).map((option, index) => (
            <Pressable
              key={option}
              accessibilityRole="button"
              accessibilityState={{ selected: option === sort }}
              onPress={() => {
                setSort(option);
                setSortOpen(false);
              }}
              style={({ pressed }) => [
                s.sortOption,
                index > 0 && s.sortOptionDivider,
                option === sort && s.sortOptionSelected,
                pressed && s.pressed,
              ]}
            >
              <Copy style={s.factValue}>{sortOptions[option]}</Copy>
              {option === sort && <Check size={16} color={c.accent} />}
            </Pressable>
          ))}
        </View>
      )}
      {!store.ready ? (
        <View style={s.empty}>
          <ActivityIndicator color={c.accent} />
          <Copy style={s.meta}>Finding your nearby spots…</Copy>
        </View>
      ) : (
        <View
          style={[s.discovery, desktop && { flexDirection: "row", gap: 32 }]}
        >
          {(desktop || mode === "List") && (
            <View style={s.listColumn}>
              {popping.length > 0 && <PoppingNow venues={popping} />}
              {venues.length ? (
                venues.map((v) =>
                  savedOnly ? (
                    <VenueRow key={v.id} venue={v} checkIn />
                  ) : (
                    <VenueRow key={v.id} venue={v} canSave />
                  ),
                )
              ) : savedOnly && sourceVenues.length === 0 ? (
                <Empty
                  icon={Bookmark}
                  title="Keep a few good spots close"
                  detail="Tap the bookmark on a venue to save it here."
                  action="Explore nearby"
                  onPress={() => nav.navigate("Nearby")}
                />
              ) : savedOnly ? (
                <Empty
                  icon={Settings2}
                  title="No saved spots match"
                  detail="None of your saved spots fit these filters."
                  action="Clear filters"
                  onPress={clearFilters}
                />
              ) : (
                <Empty
                  icon={Search}
                  title="No spots here yet"
                  detail={
                    !allCrowds
                      ? "Try another crowd level or widen your search area."
                      : "Widen your search area to see more venues."
                  }
                  action="Reset filters"
                  onPress={() => {
                    setSelectedLevels([]);
                    store.setRadius(5);
                  }}
                />
              )}
            </View>
          )}
          {(desktop || mode === "Map") && (
            <View style={[s.mapColumn, !desktop && { width: "100%" }]}>
              <View
                style={[
                  s.mapContainer,
                  !desktop && { height: compact ? 240 : 360 },
                ]}
              >
                <MapPanel
                  venues={venues}
                  reports={store.reports}
                  crowd={store.crowd}
                  origin={store.origin}
                  onSelect={(id) => nav.navigate("Venue", { id })}
                />
                <View pointerEvents="none" style={s.mapLabel}>
                  <MapPin size={14} color={c.accent} />
                  <Copy style={s.mapLabelText}>
                    {savedOnly
                      ? "Your saved spots"
                      : store.origin === collegePark
                        ? "College Park"
                        : "Your search area"}
                  </Copy>
                </View>
              </View>
              <View style={s.mapLegend}>
                {levels.map((l) => (
                  <View key={l.name} style={s.legendItem}>
                    <View style={[s.legendDot, { backgroundColor: l.color }]} />
                    <Copy style={s.small}>{l.name}</Copy>
                  </View>
                ))}
              </View>
              <Copy style={[s.small, { textAlign: "center", marginTop: 12 }]}>
                Tap a marker to see the venue.
              </Copy>
            </View>
          )}
        </View>
      )}
      {savedOnly && (
        <SavedFilters
          visible={filtersOpen}
          onClose={() => setFiltersOpen(false)}
          crowdLevels={selectedLevels}
          distanceLimit={maxDistance}
          countMatching={countMatching}
          apply={(crowdLevels, distanceLimit) => {
            setSelectedLevels(crowdLevels);
            setMaxDistance(distanceLimit);
            setFiltersOpen(false);
          }}
        />
      )}
    </ScrollView>
  );
}
// A filled pink flame with a brighter yellow-orange core.
function FlameMark(): React.JSX.Element {
  return (
    <View style={s.flame} accessible={false}>
      <Flame size={20} color={c.cta} fill={c.cta} strokeWidth={1.6} />
      <View style={s.flameCore}>
        <Flame size={10} color={c.flameCore} fill={c.flameCore} strokeWidth={1} />
      </View>
    </View>
  );
}
// Nearby only: a sideways row of the busiest spots, above the full list.
function PoppingNow({ venues }: { venues: Venue[] }): React.JSX.Element {
  const nav = useNavigation<any>();
  const { reports, crowd } = useStore();
  return (
    <View style={s.popping}>
      <View style={s.poppingHeading}>
        <FlameMark />
        <Copy accessibilityRole="header" style={s.sectionTitle}>
          Poppin right now
        </Copy>
      </View>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ gap: 12, paddingRight: 4 }}
      >
        {venues.map((venue) => {
          const shown = crowdNow(venue.id, reports, Date.now(), crowd[venue.id]);
          return (
            <Pressable
              key={venue.id}
              accessibilityRole="button"
              accessibilityLabel={`View ${venue.name}, ${shown.label}`}
              onPress={() => nav.navigate("Venue", { id: venue.id })}
              style={({ pressed }) => [s.poppingCard, pressed && { opacity: 0.75 }]}
            >
              <VenuePhoto venue={venue} style={s.poppingPhoto} />
              <View style={{ padding: 10, gap: 4 }}>
                <Copy style={s.poppingName} numberOfLines={1}>
                  {venue.name}
                </Copy>
                <Crowd venueId={venue.id} alignLeft />
              </View>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}
// "All crowds" plus one chip per level. Levels add up; "All crowds" clears them.
function CrowdChips({
  selected,
  setSelected,
}: {
  selected: number[];
  setSelected: (levels: number[]) => void;
}): React.JSX.Element {
  return (
    <>
      {[
        { name: "All crowds", value: null },
        ...levels.map((l, value) => ({ name: l.name, value })),
      ].map(({ name, value }) => {
        const on = value === null ? selected.length === 0 : selected.includes(value);
        return (
          <Pressable
            key={name}
            accessibilityRole="button"
            accessibilityState={{ selected: on }}
            onPress={() =>
              setSelected(
                value === null
                  ? []
                  : selected.includes(value)
                    ? selected.filter((level) => level !== value)
                    : [...selected, value],
              )
            }
            style={({ pressed }) => [
              s.filter,
              on && s.filterSelected,
              pressed && { opacity: 0.75 },
            ]}
          >
            <Copy style={[s.filterText, on && { color: c.white }]}>{name}</Copy>
            {on && value !== null && <Check size={14} color={c.white} />}
          </Pressable>
        );
      })}
    </>
  );
}
// Saved's crowd and distance filters. Choices are a draft until "Show" is tapped.
function SavedFilters({
  visible,
  onClose,
  crowdLevels,
  distanceLimit,
  countMatching,
  apply,
}: {
  visible: boolean;
  onClose: () => void;
  crowdLevels: number[];
  distanceLimit: number | null;
  countMatching: (crowdLevels: number[], distanceLimit: number | null) => number;
  apply: (crowdLevels: number[], distanceLimit: number | null) => void;
}): React.JSX.Element {
  const [draftLevels, setDraftLevels] = useState(crowdLevels);
  const [draftDistance, setDraftDistance] = useState(distanceLimit);
  useEffect(() => {
    if (!visible) return;
    setDraftLevels(crowdLevels);
    setDraftDistance(distanceLimit);
  }, [visible]); // eslint-disable-line react-hooks/exhaustive-deps
  const count = countMatching(draftLevels, draftDistance);
  return (
    <Sheet visible={visible} onClose={onClose} title="Filter saved spots">
      <Copy style={[s.sectionTitle, { marginBottom: 12 }]}>Crowd</Copy>
      <View style={[s.filters, { flexDirection: "row", flexWrap: "wrap", marginBottom: 28 }]}>
        <CrowdChips selected={draftLevels} setSelected={setDraftLevels} />
      </View>
      <Copy style={[s.sectionTitle, { marginBottom: 12 }]}>Distance</Copy>
      <View style={s.waitOptions}>
        {[null, 1, 2, 5, 10].map((miles) => (
          <Pressable
            key={String(miles)}
            accessibilityRole="button"
            accessibilityState={{ selected: draftDistance === miles }}
            onPress={() => setDraftDistance(miles)}
            style={[
              s.waitOption,
              { flexGrow: 1 },
              draftDistance === miles && {
                borderColor: c.accent,
                backgroundColor: c.accentLight,
              },
            ]}
          >
            <Copy style={[s.factValue, { textAlign: "center" }]}>
              {miles === null ? "Any" : `${miles} mi`}
            </Copy>
          </Pressable>
        ))}
      </View>
      <View style={{ gap: 12 }}>
        <Button onPress={() => apply(draftLevels, draftDistance)}>
          {count === 1 ? "Show 1 spot" : `Show ${count} spots`}
        </Button>
        <Button
          outline
          disabled={draftLevels.length === 0 && draftDistance === null}
          onPress={() => {
            setDraftLevels([]);
            setDraftDistance(null);
          }}
        >
          Clear all
        </Button>
      </View>
    </Sheet>
  );
}
function Empty({
  icon: Icon,
  title,
  detail,
  action,
  onPress,
}: {
  icon: any;
  title: string;
  detail: string;
  action?: string;
  onPress?: () => void;
}): React.JSX.Element {
  return (
    <View style={s.empty}>
      <View style={s.emptyIcon}>
        <Icon size={30} color={c.accent} strokeWidth={1.5} />
      </View>
      <Copy style={s.sectionTitle}>{title}</Copy>
      <Copy style={[s.meta, { textAlign: "center", maxWidth: 300 }]}>
        {detail}
      </Copy>
      {action && onPress && (
        <Button outline onPress={onPress}>
          {action}
        </Button>
      )}
    </View>
  );
}
function matchesVenue(venue: Venue, query: string) {
  return `${venue.name} ${venue.kind} ${venue.city} ${venue.address}`
    .toLowerCase()
    .includes(query.trim().toLowerCase());
}

function VenueSearchBar({ query, setQuery, autoFocus = false, label = "Search venues" }: {
  query: string;
  setQuery: (query: string) => void;
  autoFocus?: boolean;
  label?: string;
}) {
  const input = useRef<TextInput>(null);
  return (
    <View style={s.searchBar}>
      <Search size={19} color={c.muted} strokeWidth={1.7} />
      <TextInput
        ref={input}
        autoFocus={autoFocus}
        accessibilityLabel={label}
        value={query}
        onChangeText={setQuery}
        placeholder="Bar, neighborhood, or street"
        placeholderTextColor={c.placeholder}
        style={s.searchInput}
        returnKeyType="search"
        autoCorrect={false}
      />
      {query ? (
        <IconButton
          icon={X}
          label="Clear search"
          onPress={() => {
            setQuery("");
            input.current?.focus();
          }}
        />
      ) : null}
    </View>
  );
}

function SearchScreen({ route }: { route: { params?: Routes["Search"] } }): React.JSX.Element {
  const store = useStore();
  const [query, setQuery] = useState("");
  const savedOnly = route.params?.savedOnly === true;
  const results = store.venues
    .filter((v) => (!savedOnly || store.saved.includes(v.id)) && matchesVenue(v, query))
    .sort(
      (a, b) => distanceMiles(a, store.origin) - distanceMiles(b, store.origin),
    );
  return (
    <KeyboardAvoidingView behavior={keyboardAvoidBehavior} style={s.screen}>
      <ScrollView
        {...keyboardScrollProps}
        keyboardDismissMode="on-drag"
        contentContainerStyle={s.page}
      >
        <VenueSearchBar
          query={query}
          setQuery={setQuery}
          autoFocus
          label={savedOnly ? "Search saved venues" : "Search venues"}
        />
        <View style={s.resultsHeader}>
          <Copy style={s.sectionTitle}>
            {query
              ? `${results.length} ${results.length === 1 ? "match" : "matches"}`
              : savedOnly ? "Saved spots" : "Around College Park"}
          </Copy>
        </View>
        {results.length ? (
          results.map((v) => <VenueRow key={v.id} venue={v} />)
        ) : (
          <Empty
            icon={Search}
            title="No matching spots"
            detail="Try a venue name or a nearby street."
          />
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
// Everything is drawn inside one SVG sized to the real width, so labels sit exactly
// on their gridlines and data points and nothing can overlap or stretch.
const TREND_LABEL_COLUMN = 52;
const TREND_PLOT_HEIGHT = 125;
const TREND_HEIGHT = TREND_PLOT_HEIGHT + 17;
function Trend({ reports }: { reports: Report[] }): React.JSX.Element {
  const [width, setWidth] = useState(344);
  const buckets = crowdTrendBuckets(reports);
  const plotLeft = TREND_LABEL_COLUMN;
  const plotRight = width - 8;
  const last = buckets.length - 1;
  const spacing = (plotRight - plotLeft - 32) / last;
  const bucketX = (i: number) => plotLeft + 16 + i * spacing;
  const points = buckets.flatMap((value, i) =>
    value === null ? [] : [{ x: bucketX(i), y: 105 - value * 27, bucket: i }],
  );
  const label = { fontFamily: f.regular, fontSize: 11, fill: c.muted };
  return (
    <View
      style={s.trend}
      onLayout={(e) => setWidth(Math.max(240, e.nativeEvent.layout.width))}
    >
      <Svg height={TREND_HEIGHT} width={width} viewBox={`0 0 ${width} ${TREND_HEIGHT}`}>
        {[24, 51, 78, 105].map((y) => (
          <Line
            key={y}
            x1={plotLeft}
            y1={y}
            x2={plotRight}
            y2={y}
            stroke={c.border}
            strokeDasharray="4 4"
          />
        ))}
        <SvgText x={0} y={24 + 4} {...label}>
          Packed
        </SvgText>
        <SvgText x={0} y={105 + 4} {...label}>
          Quiet
        </SvgText>
        {points
          .slice(1)
          .map((p, i) =>
            p.bucket === points[i].bucket + 1 ? (
              <Line
                key={`segment-${i}`}
                x1={points[i].x}
                y1={points[i].y}
                x2={p.x}
                y2={p.y}
                stroke={c.accent}
                strokeWidth={2.5}
              />
            ) : null,
          )}
        {points.map((p, i) => (
          <Circle
            key={i}
            cx={p.x}
            cy={p.y}
            r={4}
            fill={c.accent}
            stroke={c.white}
            strokeWidth={2}
          />
        ))}
        {[
          { text: "1 hr ago", i: 0 },
          { text: "30 min ago", i: last / 2 },
          { text: "Now", i: last },
        ].map(({ text, i }) => (
          <SvgText
            key={text}
            x={bucketX(i)}
            y={105 + 30}
            textAnchor="middle"
            {...label}
          >
            {text}
          </SvgText>
        ))}
      </Svg>
    </View>
  );
}
function RecentReport({ report: r }: { report: Report }): React.JSX.Element {
  return (
    <View style={s.recentReport}>
      <View style={s.reportAvatar}>
        <UserRound size={17} color={c.muted} />
      </View>
      <View style={{ flex: 1 }}>
        <Copy style={s.factValue}>
          {r.mine ? "Your report" : r.authorRole ?? "Community member"}
        </Copy>
        <Copy style={s.small}>
          {ageLabel(
            Math.max(
              0,
              Math.floor((Date.now() - Date.parse(r.createdAt)) / 60000),
            ),
          )}
        </Copy>
      </View>
      <Copy style={{ color: levels[r.level].color, fontFamily: f.bold }}>
        {levels[r.level].name}
      </Copy>
    </View>
  );
}
// Staff and admins: add a venue, or find one to edit.
function ManageVenuesScreen(): React.JSX.Element {
  const store = useStore();
  const nav = useNavigation<any>();
  const insets = useSafeAreaInsets();
  const [query, setQuery] = useState("");
  if (!store.isStaff)
    return (
      <View style={s.screen}>
        <Empty
          icon={Building2}
          title="Staff only"
          detail="Sign in with a staff or admin account to add and edit venues."
        />
      </View>
    );
  const results = store.venues.filter((v) => matchesVenue(v, query));
  return (
    <KeyboardAvoidingView behavior={keyboardAvoidBehavior} style={s.screen}>
      <ScrollView
        {...keyboardScrollProps}
        keyboardDismissMode="on-drag"
        style={s.manageVenueList}
        contentContainerStyle={[s.page, { maxWidth: 760 }]}
      >
        <VenueSearchBar query={query} setQuery={setQuery} label="Search venues to edit" />
        <Copy style={[s.sectionTitle, { marginTop: 20 }]}>
          {query
            ? `${results.length} ${results.length === 1 ? "match" : "matches"}`
            : `All venues · ${store.venues.length}`}
        </Copy>
        {results.map((v) => (
          <Pressable
            key={v.id}
            accessibilityRole="button"
            accessibilityLabel={`Edit ${v.name}`}
            onPress={() => nav.navigate("VenueEditor", { id: v.id })}
            style={({ pressed }) => [s.manageRow, pressed && s.pressed]}
          >
            <View style={{ flex: 1 }}>
              <Copy style={s.factValue}>{v.name}</Copy>
              <Copy style={s.small}>
                {v.address}, {v.city}
              </Copy>
            </View>
            <Pencil size={18} color={c.accent} />
          </Pressable>
        ))}
        {!results.length && (
          <Empty
            icon={Search}
            title="No matching venues"
            detail="Try another name or street, or add it as a new venue."
          />
        )}
      </ScrollView>
      <View style={[s.manageVenueFooter, { paddingBottom: Math.max(insets.bottom, 16) }]}>
        <View style={s.manageVenueFooterInner}>
          <Button icon={Plus} onPress={() => nav.navigate("VenueEditor")}>
            Add a venue
          </Button>
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}
function VenueEditorScreen({ route }: { route: { params?: Routes["VenueEditor"] } }): React.JSX.Element {
  const store = useStore();
  const nav = useNavigation<any>();
  const id = route.params?.id;
  if (!store.isStaff || !store.account)
    return (
      <View style={s.screen}>
        <Empty
          icon={Building2}
          title="Staff only"
          detail="Sign in with a staff or admin account to add and edit venues."
        />
      </View>
    );
  return (
    <VenueEditor
      key={`${store.account.username}:${id ?? "new"}`}
      id={id}
      token={store.account.token}
      username={store.account.username}
      onSaved={async (venueId, created) => {
        // Reload first so the venue page has the new details (or the new venue) to show.
        await store.refresh();
        if (!nav.isFocused()) return false;
        store.toast(created ? "Venue added" : "Changes saved");
        // A new venue opens its page; an edit goes back to where it was opened from.
        if (created) nav.replace("Venue", { id: venueId });
        else if (nav.canGoBack()) nav.goBack();
        else nav.replace("Venue", { id: venueId });
        return true;
      }}
    />
  );
}
function VenueHours({ hours }: { hours: Venue["hours"] }): React.JSX.Element {
  const [expanded, setExpanded] = useState(false);
  const summary = hoursLabel(hours);
  if (!hours || hours.length !== DAY_NAMES.length) {
    return (
      <View style={s.venueHoursRow}>
        <Clock3 color={c.accent} size={20} />
        <Copy style={s.factValue}>{summary}</Copy>
      </View>
    );
  }

  const Chevron = expanded ? ChevronUp : ChevronDown;
  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Venue hours, ${summary}`}
        accessibilityState={{ expanded }}
        onPress={() => setExpanded((current) => !current)}
        style={({ pressed }) => [s.venueHoursRow, pressed && s.pressed]}
      >
        <Clock3 color={c.accent} size={20} />
        <Copy style={[s.factValue, { flex: 1 }]}>{summary}</Copy>
        <Chevron color={c.accent} size={18} />
      </Pressable>
      {expanded && (
        <View style={s.venueHoursSchedule}>
          {hours.map((day, index) => (
            <View key={DAY_NAMES[index]} style={s.venueHoursDay}>
              <Copy style={s.factValue}>{DAY_NAMES[index]}</Copy>
              <Copy style={s.venueHoursTime}>{dayHoursLabel(day)}</Copy>
            </View>
          ))}
        </View>
      )}
    </View>
  );
}

function VenueDetail({ route }: any): React.JSX.Element {
  const store = useStore();
  const nav = useNavigation<any>();
  const venue = store.venues.find((v) => v.id === route.params.id);
  const { width } = useWindowDimensions();
  const { bottom } = useSafeAreaInsets();
  const [visibleReportCount, setVisibleReportCount] = useState(3);
  useEffect(() => setVisibleReportCount(3), [route.params.id]);
  if (!venue)
    return (
      <View style={s.screen}>
        <Empty
          icon={MapPin}
          title="Venue not found"
          detail="Go back to Nearby to choose another spot."
        />
      </View>
    );
  const now = Date.now();
  const summary = crowdSummary(venue.id, store.reports, now, store.crowd[venue.id]);
  const latestReports = summary.recent.filter((report) => Date.parse(report.createdAt) <= now);
  const recentLevelCounts = levels.map((level, index) => ({
    name: level.name,
    count: summary.recent.filter((report) => report.level === index).length,
  })).filter(({ count }) => count > 0);
  const saved = store.saved.includes(venue.id);
  const distance = distanceMiles(venue, store.origin);
  const description = venue.description?.trim();
  const venueReports = store.reports
    .filter((r) => r.venueId === venue.id)
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  const twoColumns = Platform.OS !== "web" && width >= 900;
  return (
    <View style={s.screen}>
      <ScrollView
        contentContainerStyle={[s.detailPage, { paddingBottom: 108 + bottom }]}
      >
        <View
          style={[
            s.detailLayout,
            twoColumns && { flexDirection: "row", gap: 36 },
          ]}
        >
          {/* flex: 1 only splits width side by side. When stacked it would split the
              height in half and let the first column's content spill over the second. */}
          <View style={twoColumns ? { flex: 1 } : undefined}>
            <View style={s.detailPhoto}>
              <VenuePhoto
                venue={venue}
                style={{ width: "100%", height: "100%", borderRadius: 12 }}
              />
            </View>
            <View style={s.detailHeading}>
              <View style={{ flex: 1 }}>
                <Copy style={s.detailTitle}>{venue.name}</Copy>
                <Copy style={s.meta}>
                  {distance.toFixed(1)} mi away
                </Copy>
              </View>
              <SavedMark saved={saved} />
            </View>
            <View style={s.venueActions}>
              {description ? <Copy>{description}</Copy> : null}
              <SaveVenueButton venueId={venue.id} />
              {store.isStaff && (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => nav.navigate("VenueEditor", { id: venue.id })}
                  style={({ pressed }) => [s.editVenueButton, pressed && s.pressed]}
                >
                  <Pencil size={16} color={c.accent} strokeWidth={1.8} />
                  <Copy style={s.editVenueText}>Edit venue</Copy>
                </Pressable>
              )}
            </View>
            <View style={s.detailCrowd}>
              <View>
                <Crowd venueId={venue.id} large />
                <Copy style={[s.meta, { marginTop: 10 }]}>
                  {summary.stale
                    ? summary.latest
                      ? "No recent reports for this venue."
                      : "Be the first to report the crowd."
                    : "Based on the past 30 minutes of crowd reports"}
                </Copy>
              </View>
              <View style={s.crowdContext}>
                <View style={s.crowdReportCounts}>
                  <Users size={15} color={c.muted} />
                  <View style={s.crowdReportCountLines}>
                    {recentLevelCounts.length ? (
                      recentLevelCounts.map(({ name, count }) => (
                        <Copy key={name} style={s.small}>{count} reported {name}</Copy>
                      ))
                    ) : (
                      <Copy style={s.small}>No recent reports</Copy>
                    )}
                  </View>
                </View>
              </View>
            </View>
            <View style={s.detailFacts}>
              <View style={s.fact}>
                <Clock3 size={18} color={c.muted} />
                <View>
                  <Copy style={s.small}>Door wait</Copy>
                  <Copy style={s.factValue}>
                    {!summary.stale &&
                    summary.latest?.wait !== null &&
                    summary.latest?.wait !== undefined
                      ? waitLabels[summary.latest.wait]
                      : "Not reported"}
                  </Copy>
                </View>
              </View>
              <View style={s.fact}>
                <Copy style={s.dollar}>$</Copy>
                <View>
                  <Copy style={s.small}>Cover</Copy>
                  <Copy style={s.factValue}>
                    {venue.cover === null
                      ? "Not listed"
                      : venue.cover === 0
                        ? "No cover"
                        : `$${venue.cover}`}
                  </Copy>
                </View>
              </View>
            </View>
            <View style={s.detailSection}>
              <Copy style={s.sectionTitle}>Recent crowd trend</Copy>
              {summary.recent.length > 0 ? (
                <>
                  <Trend reports={venueReports} />
                  <Copy style={s.tiny}>
                    Gaps mean there are no reports for that time.
                  </Copy>
                </>
              ) : (
                <Copy style={[s.meta, { marginTop: 20 }]}>
                  Not enough recent reports to show a trend.
                </Copy>
              )}
            </View>
          </View>
          <View style={twoColumns ? { flex: 1 } : undefined}>
            <View style={s.detailSection}>
              <Copy style={s.sectionTitle}>Getting there</Copy>
              <View
                style={[
                  s.contextLine,
                  { marginTop: 20, alignItems: "flex-start" },
                ]}
              >
                <MapPin color={c.accent} size={20} />
                <View style={{ flex: 1 }}>
                  <Copy style={s.factValue}>{venue.address}</Copy>
                  <Copy style={s.meta}>{venue.zipCode ? venue.city + " " + venue.zipCode : venue.city}</Copy>
                </View>
              </View>
              <VenueHours key={venue.id} hours={venue.hours} />
              <View style={s.miniMap}>
                <MapPanel
                  venues={[venue]}
                  reports={store.reports}
                  crowd={store.crowd}
                  origin={{
                    latitude: venue.latitude,
                    longitude: venue.longitude,
                  }}
                  onSelect={() => {}}
                />
              </View>
              <Button
                outline
                icon={ArrowUpRight}
                onPress={() =>
                  void Linking.openURL(
                    `https://www.google.com/maps/dir/?api=1&destination=${venue.latitude},${venue.longitude}`,
                  )
                }
              >
                Get directions
              </Button>
            </View>
            <View style={s.detailSection}>
              <Copy style={s.sectionTitle}>Latest reports</Copy>
              {latestReports.slice(0, visibleReportCount).map((r) => (
                <RecentReport key={r.id} report={r} />
              ))}
              {!latestReports.length && (
                <Copy style={[s.meta, { marginTop: 16 }]}>
                  No reports in the past 30 minutes.
                </Copy>
              )}
              {latestReports.length > visibleReportCount && (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => setVisibleReportCount((count) => count + 10)}
                  style={({ pressed }) => [s.passwordToggle, pressed && s.pressed]}
                >
                  <ChevronDown size={18} color={c.accent} />
                  <Copy style={s.passwordToggleText}>Show more reports</Copy>
                </Pressable>
              )}
              {visibleReportCount > 3 && latestReports.length > 3 && (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => setVisibleReportCount(3)}
                  style={({ pressed }) => [s.passwordToggle, pressed && s.pressed]}
                >
                  <Copy style={s.passwordToggleText}>Show fewer reports</Copy>
                </Pressable>
              )}
            </View>
          </View>
        </View>
      </ScrollView>
      <View style={[s.detailCta, { paddingBottom: Math.max(bottom, 16) }]}>
        <View style={s.detailCtaInner}>
          <Button icon={Users} onPress={() => store.openReport(venue)}>
            Report the crowd
          </Button>
          <Copy style={[s.tiny, { textAlign: "center", marginTop: 8 }]}>
            At the venue? Share a quick update.
          </Copy>
        </View>
      </View>
    </View>
  );
}
function Profile({ route }: { route: { params?: { auth?: "signIn" | "register" } } }): React.JSX.Element {
  const store = useStore();
  const nav = useNavigation<any>();
  // No page title here: once the name scrolls away, the top bar shows "Your Profile".
  const profileScroll = useScrollTitle(store.account ? "Your Profile" : null);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [register, setRegister] = useState(false);
  const [recover, setRecover] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [about, setAbout] = useState(false);
  const auth = route.params?.auth;
  const token = store.account?.token;
  const { profileCache } = store;
  const { data: reportHistory, failed: historyError } = useSyncExternalStore(
    profileCache?.history.subscribe ?? subscribeToNothing,
    profileCache?.history.getSnapshot ?? getEmptySnapshot,
    getEmptySnapshot,
  );
  const history = reportHistory?.reports ?? null;
  const totalReports = reportHistory?.total;
  const [visibleReportCount, setVisibleReportCount] = useState(3);
  useEffect(() => setVisibleReportCount(3), [token]);
  useFocusEffect(
    useCallback(() => {
      if (!profileCache) return;
      const { history, role } = profileCache;
      const poll = (resource: typeof history | typeof role) => {
        let active = true;
        let timer: ReturnType<typeof setTimeout> | undefined;
        async function refresh() {
          await resource.refresh();
          if (active) timer = setTimeout(refresh, resource.refreshDelay());
        }
        void refresh();
        return () => {
          active = false;
          clearTimeout(timer);
        };
      };
      let stop = () => {};
      const resume = () => {
        stop();
        const stopHistory = poll(history);
        const stopRole = poll(role);
        stop = () => {
          stopHistory();
          stopRole();
        };
      };
      if (AppState.currentState === "active" || AppState.currentState == null) resume();
      const subscription = AppState.addEventListener("change", (state) => {
        if (state === "active") resume();
        else stop();
      });
      return () => {
        stop();
        subscription.remove();
      };
    }, [profileCache]),
  );
  useEffect(() => {
    if (!auth) return;
    setRegister(auth === "register");
    setRecover(false);
    nav.setParams({ auth: undefined });
  }, [auth, nav]);
  if (register)
    return (
      <Registration
        complete={(newUsername) => {
          // Back to the sign-in page with the new username filled in.
          setRegister(false);
          setUsername(newUsername);
          setPassword("");
          setError("");
          store.toast("Account created. Sign in to continue.");
        }}
        back={() => setRegister(false)}
        setTopBar={store.setTopBar}
      />
    );
  if (recover)
    return (
      <AccountRecovery
        complete={(email) => {
          // Back to the sign-in page with the account's email filled in.
          setRecover(false);
          setUsername(email);
          setPassword("");
          setError("");
          store.toast("Password changed. Sign in with your new password.");
        }}
        back={() => setRecover(false)}
        createAccount={() => {
          setRecover(false);
          setRegister(true);
        }}
        setTopBar={store.setTopBar}
      />
    );
  const historyLimit = Math.min(history?.length ?? 0, 30);
  const recentReports = history?.slice(0, Math.min(visibleReportCount, historyLimit)) ?? [];
  const nextReportCount = Math.min(10, historyLimit - recentReports.length);
  return (
    <KeyboardAvoidingView behavior={keyboardAvoidBehavior} style={s.screen}>
    <ScrollView
      {...profileScroll.scrollProps}
      {...keyboardScrollProps}
      style={s.screen}
      contentContainerStyle={[s.page, { maxWidth: 760 }]}
    >
      {store.account && (
        <>
          <View onLayout={profileScroll.onTitleLayout} style={s.profileIdentity}>
            <View style={s.profileAvatar}>
              <UserRound size={30} color={c.accent} strokeWidth={1.4} />
            </View>
            <Copy accessibilityRole="header" style={s.profileName}>
              {store.account.first_name || store.account.username}
            </Copy>
            {store.role !== undefined && (
              <Copy style={[s.meta, { textAlign: "center" }]}>
                {store.role ?? "Community Member"}
              </Copy>
            )}
            {store.roleRefreshFailed && (
              <Copy style={[s.meta, { textAlign: "center" }]}>Couldn’t refresh your account role.</Copy>
            )}
          </View>
          <View style={s.profileCounts}>
            <Pressable
              accessibilityRole="button"
              onPress={() => nav.navigate("Saved")}
              style={s.countBlock}
            >
              <Copy style={s.count}>{store.saved.length}</Copy>
              <Copy style={s.meta}>Saved spots</Copy>
            </Pressable>
            <View style={s.countDivider} />
            <View style={s.countBlock}>
              <Copy style={s.count}>{totalReports ?? "—"}</Copy>
              <Copy style={s.meta}>Your reports</Copy>
            </View>
          </View>
        </>
      )}
      {!store.account && (
        <View style={s.guestAuth}>
          <Copy accessibilityRole="header" style={[s.title, { marginBottom: 12 }]}>Sign In</Copy>
          <View style={{ gap: 12 }}>
            <Copy style={s.factValue}>Username or email</Copy>
            <TextInput
              accessibilityLabel="Username or email"
              value={username}
              onChangeText={setUsername}
              style={s.field}
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="username"
              keyboardType="email-address"
            />
            <Copy style={s.factValue}>Password</Copy>
            <View>
              <TextInput
                accessibilityLabel="Password"
                value={password}
                onChangeText={setPassword}
                secureTextEntry={!showPassword}
                style={[s.field, s.fieldWithEye]}
                autoComplete="current-password"
              />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={showPassword ? "Hide password" : "Show password"}
                onPress={() => setShowPassword((shown) => !shown)}
                style={({ pressed }) => [s.eye, pressed && s.pressed]}
              >
                {showPassword ? <EyeOff size={20} color={c.accent} /> : <Eye size={20} color={c.accent} />}
              </Pressable>
            </View>
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              onPress={() => setRecover(true)}
              style={({ pressed }) => [s.forgotPassword, pressed && s.pressed]}
            >
              <Copy style={{ fontFamily: f.semibold, color: c.accent }}>Forgot your password?</Copy>
            </Pressable>
            {error ? (
              <Copy accessibilityRole="alert" style={{ color: c.packed }}>
                {error}
              </Copy>
            ) : null}
            <Button
              busy={busy}
              disabled={!username || !password}
              onPress={async () => {
                const invalid = signInIdentifierError(username);
                if (invalid) {
                  setError(invalid);
                  return;
                }
                setBusy(true);
                setError("");
                try {
                  await store.signIn(username.trim(), password);
                  setPassword("");
                  setShowPassword(false);
                } catch (e) {
                  setError((e as Error).message);
                } finally {
                  setBusy(false);
                }
              }}
            >
              Sign in
            </Button>
          </View>
          <Button outline disabled={busy} onPress={() => setRegister(true)}>Create account</Button>
        </View>
      )}
      {store.account && (
        <View style={s.detailSection}>
          <Copy style={s.sectionTitle}>Your recent reports</Copy>
          {history !== null && historyError && (
            <Copy style={s.meta}>Couldn’t refresh your reports. Showing the last loaded results.</Copy>
          )}
          {history === null ? (
            <Copy style={s.meta}>
              {historyError ? "Couldn’t load your reports." : "Loading your reports…"}
            </Copy>
          ) : recentReports.length ? (
            recentReports.map((r) => (
              <View key={r.id} style={s.recentReport}>
                <View style={s.reportAvatar}>
                  <Check size={18} color={c.accent} />
                </View>
                <View style={{ flex: 1 }}>
                  <Copy style={s.factValue}>
                    {store.venues.find((v) => v.id === r.venueId)?.name ??
                      "Venue"}
                  </Copy>
                  <Copy style={s.small}>
                    {ageLabel(
                      Math.floor((Date.now() - Date.parse(r.createdAt)) / 60000),
                    )}
                  </Copy>
                </View>
                <Copy
                  style={{ color: levels[r.level].color, fontFamily: f.bold }}
                >
                  {levels[r.level].name}
                </Copy>
              </View>
            ))
          ) : (
            <View style={{ paddingVertical: 24 }}>
              <Copy style={s.meta}>No reports yet</Copy>
              <Copy style={[s.meta, { marginTop: 4 }]}>
                Your updates will appear here after you share one
              </Copy>
            </View>
          )}
          {nextReportCount > 0 && (
            <Pressable
              accessibilityRole="button"
              onPress={() => setVisibleReportCount((count) => Math.min(count + 10, 30))}
              style={({ pressed }) => [s.passwordToggle, pressed && s.pressed]}
            >
              <ChevronDown size={18} color={c.accent} />
              <Copy style={s.passwordToggleText}>
                Show more reports
              </Copy>
            </Pressable>
          )}
          {recentReports.length > 3 && (
            <Pressable
              accessibilityRole="button"
              onPress={() => setVisibleReportCount(3)}
              style={({ pressed }) => [s.passwordToggle, pressed && s.pressed]}
            >
              <Copy style={s.passwordToggleText}>Show fewer reports</Copy>
            </Pressable>
          )}
        </View>
      )}
      {store.isStaff && (
        <Pressable
          accessibilityRole="button"
          onPress={() => nav.navigate("ManageVenues")}
          style={({ pressed }) => [s.manageRow, pressed && s.pressed]}
        >
          <Building2 size={20} color={c.accent} />
          <View style={{ flex: 1 }}>
            <Copy style={s.factValue}>Manage venues</Copy>
            <Copy style={s.small}>Add a venue or edit one</Copy>
          </View>
          <ChevronRight size={18} color={c.muted} />
        </Pressable>
      )}
      <View style={!store.account && s.guestFooter}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: about }}
        onPress={() => setAbout(!about)}
        style={store.account ? s.settingsRow : s.guestUtility}
      >
        <Info size={store.account ? 20 : 15} color={c.muted} />
        <Copy style={store.account ? s.factValue : s.guestUtilityText}>How crowd reports work</Copy>
        <View style={{ flex: 1 }} />
        <ChevronDown size={store.account ? 18 : 14} color={c.muted} />
      </Pressable>
      {about && (
        <View style={s.about}>
          <Copy style={s.meta}>
            Reports are snapshots from people at a venue. We show the latest
            crowd level, its age, and how many reports agree in the past 30
            minutes. After 30 minutes, a crowd level needs an update. Conditions
            can change between reports.
          </Copy>
        </View>
      )}
      </View>
      <Copy style={[s.small, { textAlign: "center", marginTop: 24 }]}>
        If there are any issues or concerns, you can contact
        {" "}whatspoppin902@gmail.com
      </Copy>
    </ScrollView>
    </KeyboardAvoidingView>
  );
}
function PrivacyScreen(): React.JSX.Element {
  const title = "Privacy & Terms";
  const { scrollProps, onTitleLayout } = useScrollTitle(title);
  return (
    <ScrollView
      {...scrollProps}
      style={s.screen}
      contentContainerStyle={[s.page, { maxWidth: 760 }]}
    >
      <View onLayout={onTitleLayout} style={s.settingsTitle}>
        <Copy accessibilityRole="header" style={s.title}>{title}</Copy>
      </View>
      <Copy>You consent to your app inputs to be collected.</Copy>
    </ScrollView>
  );
}
// The signed-in account's details, reloaded when the page opens.
function useAccountDetails() {
  const { profileCache } = useStore();
  const details = profileCache?.details;
  const { data, failed } = useSyncExternalStore(
    details?.subscribe ?? subscribeToNothing,
    details?.getSnapshot ?? getEmptySnapshot,
    getEmptySnapshot,
  );
  useFocusEffect(
    useCallback(() => {
      void details?.refresh();
    }, [details]),
  );
  return { email: data?.email ?? (failed ? "Couldn’t load your email" : "Loading…") };
}
// Account Settings and the pages opened from it: a scrolling title, then the
// page, or a message when nobody is signed in.
function AccountPage({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}): React.JSX.Element {
  const { account } = useStore();
  const { scrollProps, onTitleLayout } = useScrollTitle(title);
  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={keyboardAvoidBehavior}>
      <ScrollView
        {...keyboardScrollProps}
        {...scrollProps}
        style={s.screen}
        contentContainerStyle={[s.page, { maxWidth: 760 }]}
      >
        <View onLayout={onTitleLayout} style={s.settingsTitle}>
          <Copy accessibilityRole="header" style={s.title}>{title}</Copy>
        </View>
        {account ? (
          children
        ) : (
          <Empty
            icon={UserRound}
            title="You’re signed out"
            detail="Sign in from the You tab to see your account settings."
          />
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
// Confirms a finished change, then returns to Account Settings.
function useFinishChange() {
  const { toast } = useStore();
  const navigation = useNavigation<any>();
  return (message: string) => {
    toast(message);
    // They may have already left this page while the change was saving.
    if (!navigation.isFocused()) return;
    if (navigation.canGoBack()) navigation.goBack();
    else navigation.replace("AccountSettings");
  };
}
function ChangeUsernameScreen(): React.JSX.Element {
  const { account, updateAccount } = useStore();
  const finish = useFinishChange();
  return (
    <AccountPage title="Change Username">
      <ChangeUsernameForm
        token={account?.token ?? ""}
        username={account?.username ?? ""}
        onChanged={async (username) => {
          await updateAccount({ username });
          finish("Username changed");
        }}
      />
    </AccountPage>
  );
}
function ChangeEmailScreen(): React.JSX.Element {
  const { account, profileCache } = useStore();
  const finish = useFinishChange();
  return (
    <AccountPage title="Change Email">
      <ChangeEmailForm
        token={account?.token ?? ""}
        onChanged={() => {
          void profileCache?.details.refresh(true);
          finish("Email changed");
        }}
      />
    </AccountPage>
  );
}
function ChangePasswordScreen(): React.JSX.Element {
  const { account, updateAccount } = useStore();
  const finish = useFinishChange();
  return (
    <AccountPage title="Change Password">
      <ChangePasswordForm
        token={account?.token ?? ""}
        onChanged={async (token) => {
          await updateAccount({ token });
          finish("Password changed");
        }}
      />
    </AccountPage>
  );
}
function DeleteAccountScreen(): React.JSX.Element {
  const { account, isStaff, accountDeleted } = useStore();
  const [confirming, setConfirming] = useState(false);
  const proceed = useRef(() => {});
  const reducedMotion = useReducedMotion();
  const close = () => setConfirming(false);
  return (
    <AccountPage title="Delete Account">
      <DeleteAccountForm
        token={account?.token ?? ""}
        staff={isStaff}
        confirm={(remove) => {
          proceed.current = remove;
          setConfirming(true);
        }}
        onDeleted={accountDeleted}
      />
      <Modal
        visible={confirming}
        transparent
        animationType={reducedMotion ? "none" : "fade"}
        onRequestClose={close}
      >
        <Pressable
          accessibilityLabel="Cancel"
          accessibilityRole="button"
          onPress={close}
          style={s.scrim}
        />
        <View pointerEvents="box-none" style={s.menuRoot}>
          <View accessibilityViewIsModal role="dialog" aria-label="Delete your account?" style={s.confirmBox}>
            <Copy accessibilityRole="header" style={[s.sectionTitle, { textAlign: "center" }]}>
              Delete your account?
            </Copy>
            <Copy style={[s.meta, { textAlign: "center" }]}>This can’t be undone.</Copy>
            <View style={s.confirmActions}>
              <Button outline style={{ flex: 1 }} onPress={close}>Cancel</Button>
              <Button
                outline
                danger
                style={{ flex: 1 }}
                onPress={() => {
                  close();
                  proceed.current();
                }}
              >
                Delete
              </Button>
            </View>
          </View>
        </View>
      </Modal>
    </AccountPage>
  );
}
function AccountSettingsScreen(): React.JSX.Element {
  const { account } = useStore();
  const { email } = useAccountDetails();
  const navigation = useNavigation<any>();
  const row = (label: string, value: string, page: keyof Routes) => (
    <View style={s.accountRow}>
      <View style={{ flex: 1 }}>
        <Copy style={s.meta}>{label}</Copy>
        <Copy style={s.factValue}>{value}</Copy>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Change ${label.toLowerCase()}`}
        onPress={() => navigation.navigate(page)}
        style={({ pressed }) => [s.iconButton, s.accountEdit, pressed && s.pressed]}
      >
        <Pencil size={18} color={c.accent} />
      </Pressable>
    </View>
  );
  return (
    <AccountPage title="Account Settings">
      {row("Username", account?.username ?? "", "ChangeUsername")}
      {row("Email", email, "ChangeEmail")}
      <View style={{ gap: 12, marginTop: 28 }}>
        <Button outline onPress={() => navigation.navigate("ChangePassword")}>Change password</Button>
        <Button outline danger onPress={() => navigation.navigate("DeleteAccount")}>
          Delete account
        </Button>
      </View>
    </AccountPage>
  );
}
// Slides in from the right over a dimmed app. Signing out asks first, in the
// same modal, because iOS can't open a second one while the first is closing.
function SettingsMenu({
  visible,
  onClose,
  onOpen,
}: {
  visible: boolean;
  onClose: () => void;
  onOpen: (page: "Privacy" | "AccountSettings") => void;
}): React.JSX.Element {
  const { account, signOut } = useStore();
  const { top, bottom } = useSafeAreaInsets();
  const { width } = useAppDimensions();
  const reducedMotion = useReducedMotion();
  const panelWidth = Math.round(width * 0.45);
  // 0 is closed and 1 is open. The modal stays up until the closing slide ends.
  const progress = useRef(new Animated.Value(0)).current;
  const [mounted, setMounted] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const slide = (toValue: number, done?: () => void) =>
    Animated.timing(progress, {
      toValue,
      duration: reducedMotion ? 0 : 220,
      useNativeDriver: Platform.OS !== "web",
    }).start(({ finished }) => {
      if (finished) done?.();
    });
  useEffect(() => {
    if (visible) {
      setConfirming(false);
      setMounted(true);
    } else slide(0, () => setMounted(false));
  }, [visible]); // eslint-disable-line react-hooks/exhaustive-deps
  const close = () => {
    if (!busy) onClose();
  };
  const item = (Icon: any, label: string, onPress: () => void, danger = false) => (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [
        s.menuItem,
        danger && s.menuItemDanger,
        pressed && s.pressed,
      ]}
    >
      <Icon size={20} color={danger ? c.packed : c.accent} strokeWidth={1.7} />
      <Copy
        numberOfLines={1}
        adjustsFontSizeToFit
        style={[s.menuItemText, danger && { color: c.packed }]}
      >
        {label}
      </Copy>
    </Pressable>
  );
  return (
    <Modal
      visible={mounted}
      transparent
      animationType="none"
      onShow={() => slide(1)}
      onRequestClose={close}
    >
      <Animated.View style={[StyleSheet.absoluteFill, { opacity: progress }]}>
        <Pressable
          accessibilityLabel="Close menu"
          accessibilityRole="button"
          onPress={close}
          style={s.scrim}
        />
      </Animated.View>
      <View pointerEvents="box-none" style={s.menuRoot}>
        {confirming ? (
          <Animated.View
            accessibilityViewIsModal
            role="dialog"
            aria-label="Sign out?"
            style={[s.confirmBox, { opacity: progress }]}
          >
            <Copy accessibilityRole="header" style={[s.sectionTitle, { textAlign: "center" }]}>
              Sign out?
            </Copy>
            <Copy style={[s.meta, { textAlign: "center" }]}>
              You’ll be signed out on all your devices.
            </Copy>
            <View style={s.confirmActions}>
              <Button outline disabled={busy} style={{ flex: 1 }} onPress={close}>
                Cancel
              </Button>
              <Button
                outline
                danger
                busy={busy}
                style={{ flex: 1 }}
                onPress={async () => {
                  setBusy(true);
                  await signOut();
                  setBusy(false);
                  onClose();
                }}
              >
                Sign out
              </Button>
            </View>
          </Animated.View>
        ) : (
          <Animated.View
            accessibilityViewIsModal
            role="dialog"
            aria-label="Menu"
            style={[
              s.menuPanel,
              {
                width: panelWidth,
                paddingTop: top + 16,
                paddingBottom: Math.max(bottom, 16),
                transform: [
                  {
                    translateX: progress.interpolate({
                      inputRange: [0, 1],
                      outputRange: [panelWidth, 0],
                    }),
                  },
                ],
              },
            ]}
          >
            <ScrollView
              showsVerticalScrollIndicator={false}
              contentContainerStyle={{ gap: 12 }}
            >
              {item(ShieldCheck, "Privacy & Terms", () => onOpen("Privacy"))}
              {account && item(Settings2, "Account Settings", () => onOpen("AccountSettings"))}
              {account && item(LogOut, "Sign Out", () => setConfirming(true), true)}
            </ScrollView>
          </Animated.View>
        )}
      </View>
    </Modal>
  );
}
function Sheet({
  visible,
  onClose,
  title,
  children,
  swipeToClose = false,
  locked = false,
}: {
  visible: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  // Adds a grab bar and lets the top of the sheet be dragged down to close it.
  swipeToClose?: boolean;
  // While true, a swipe springs back instead of closing.
  locked?: boolean;
}): React.JSX.Element {
  const { bottom } = useSafeAreaInsets();
  const reducedMotion = useReducedMotion();
  const translateY = useRef(new Animated.Value(0)).current;
  const [height, setHeight] = useState(500);
  // A swipe already moves the sheet off screen, so the modal must not fade too.
  const [swiped, setSwiped] = useState(false);
  // The responder below is created once, so it reads the current props from here.
  const latest = useRef({ onClose, locked, reducedMotion, swipeToClose, height });
  latest.current = { onClose, locked, reducedMotion, swipeToClose, height };
  // A swiped-away sheet stays off screen until the next time it opens.
  useLayoutEffect(() => {
    if (!visible) return;
    translateY.setValue(0);
    setSwiped(false);
  }, [visible, translateY]);
  const swipe = useRef(
    (() => {
      const useNativeDriver = Platform.OS !== "web";
      const springBack = () => {
        if (latest.current.reducedMotion) translateY.setValue(0);
        else
          Animated.spring(translateY, {
            toValue: 0,
            bounciness: 0,
            useNativeDriver,
          }).start();
      };
      return PanResponder.create({
        // Claim the touch as soon as it lands: iOS can miss a drag that is only
        // claimed once it moves. The close button is deeper, so it keeps its taps.
        onStartShouldSetPanResponder: () => latest.current.swipeToClose,
        // A drag that starts on the close button can still pull the sheet down.
        onMoveShouldSetPanResponder: (_, { dx, dy }) =>
          dy > 5 && dy > Math.abs(dx),
        onPanResponderTerminationRequest: () => false,
        onPanResponderMove: (_, { dy }) => translateY.setValue(Math.max(0, dy)),
        onPanResponderRelease: (_, { dy, vy }) => {
          const { onClose, locked, reducedMotion, height } = latest.current;
          const farEnough = dy > height * 0.25;
          const flicked = dy > 20 && vy > 0.5;
          if (locked || !(farEnough || flicked)) return springBack();
          // Set before closing, so the modal has it by the time it is hidden.
          setSwiped(true);
          if (reducedMotion) {
            translateY.setValue(height);
            return onClose();
          }
          Animated.timing(translateY, {
            toValue: height,
            duration: 200,
            useNativeDriver,
          }).start(({ finished }) => {
            if (finished) latest.current.onClose();
          });
        },
        onPanResponderTerminate: springBack,
      });
    })(),
  ).current;
  return (
    <Modal
      visible={visible}
      transparent
      animationType={reducedMotion || swiped ? "none" : "fade"}
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView behavior="padding" style={s.modalRoot}>
        <Animated.View
          style={[
            StyleSheet.absoluteFill,
            {
              opacity: translateY.interpolate({
                inputRange: [0, Math.max(height, 1)],
                outputRange: [1, 0],
                extrapolate: "clamp",
              }),
            },
          ]}
        >
          <Pressable
            accessibilityLabel="Close dialog"
            accessibilityRole="button"
            onPress={onClose}
            style={s.scrim}
          />
        </Animated.View>
        <Animated.View
          onLayout={(event: LayoutChangeEvent) => {
            setHeight(event.nativeEvent.layout.height);
          }}
          accessibilityViewIsModal
          role="dialog"
          aria-label={title}
          style={[
            s.sheet,
            swipeToClose && { paddingTop: 0 },
            {
              paddingBottom: Math.max(bottom, 24),
              transform: [{ translateY }],
            },
          ]}
        >
          <View
            {...(swipeToClose ? swipe.panHandlers : null)}
            collapsable={false}
            // Stops the browser from scrolling or selecting text mid-drag.
            style={
              swipeToClose && Platform.OS === "web"
                ? ({ touchAction: "none", userSelect: "none" } as object)
                : null
            }
          >
            {swipeToClose && (
              <View style={s.sheetTopRow}>
                <View style={s.sheetGrabber} />
                <View style={s.sheetTopClose}>
                  <IconButton icon={X} label="Close" onPress={onClose} />
                </View>
              </View>
            )}
            <View style={s.sheetHeader}>
              <Copy style={s.sheetTitle}>{title}</Copy>
              {!swipeToClose && (
                <IconButton icon={X} label="Close" onPress={onClose} />
              )}
            </View>
          </View>
          <ScrollView
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            {children}
          </ScrollView>
        </Animated.View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
// Shown only when the system will no longer prompt, so settings are the only way to turn location on.
function LocationHelp({
  access,
}: {
  access: LocationAccess | null;
}): React.JSX.Element | null {
  if (access !== "blocked") return null;
  if (Platform.OS === "web")
    return (
      <Copy style={[s.tiny, { textAlign: "center", marginTop: 8 }]}>
        Location is blocked for this site. Allow it from the lock icon in your
        browser’s address bar, then try again.
      </Copy>
    );
  return (
    <View style={{ marginTop: 8 }}>
      <Copy style={[s.tiny, { textAlign: "center", marginBottom: 8 }]}>
        Location is off for WhatsPoppin. Turn it on in Settings, then come
        back.
      </Copy>
      <Button outline onPress={openLocationSettings}>
        Open Settings
      </Button>
    </View>
  );
}
function ReportSheet(): React.JSX.Element {
  const store = useStore();
  // Remembered so the sheet keeps its contents while it closes.
  const lastVenue = useRef(store.reportVenue);
  if (store.reportVenue) lastVenue.current = store.reportVenue;
  const venue = lastVenue.current;
  const [selected, setSelected] = useState<number | null>(null);
  const [wait, setWait] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState(false);
  const [verified, setVerified] = useState<boolean | null>(null);
  const [access, recheckAccess] = useLocationAccess();
  const openVenueId = store.reportVenue?.id;
  useLayoutEffect(() => {
    if (openVenueId === undefined) return;
    setSelected(null);
    setWait(null);
    setError("");
    setSuccess(false);
    setVerified(null);
  }, [openVenueId]);
  const close = () => {
    if (!busy) store.setReportVenue(null);
  };
  return (
    <Sheet
      visible={!!store.reportVenue}
      onClose={close}
      swipeToClose
      locked={busy}
      title={success ? "You’re helping the next person" : "How’s the crowd?"}
    >
      {success ? (
        <View style={s.reportSuccess}>
          <View style={s.successIcon}>
            <Check size={34} color={c.accent} />
          </View>
          <Copy style={s.sectionTitle}>Report shared</Copy>
          <Copy style={[s.meta, { textAlign: "center" }]}>
            {venue?.name} is {levels[selected ?? 0].name.toLowerCase()} right
            now. Thanks for the heads-up.
          </Copy>
          {verified === false && (
            <Copy style={[s.tiny, { textAlign: "center" }]}>
              We couldn’t confirm you’re at the venue, so this report counts
              for less. Allow location next time to give reports full weight.
            </Copy>
          )}
          {verified === false && <LocationHelp access={access} />}
          <Button onPress={close}>Done</Button>
        </View>
      ) : (
        <>
          <Copy style={s.reportVenueName}>{venue?.name}</Copy>
          <Copy style={[s.meta, { marginBottom: 24 }]}>
            Report what you’re seeing at the venue.
          </Copy>
          <View style={{ gap: 10 }}>
            {levels.map((level, i) => (
              <Pressable
                key={level.name}
                accessibilityRole="radio"
                accessibilityState={{ checked: selected === i }}
                disabled={busy}
                onPress={() => setSelected(i)}
                style={({ pressed }) => [
                  s.levelOption,
                  selected === i && {
                    borderColor: c.accent,
                    backgroundColor: c.accentLight,
                  },
                  pressed && s.pressed,
                ]}
              >
                <View style={s.optionMeter}>
                  {levels.map((_, j) => (
                    <View
                      key={j}
                      style={{
                        width: 5,
                        height: 8 + j * 5,
                        borderRadius: 2,
                        backgroundColor: j <= i ? level.color : c.border,
                      }}
                    />
                  ))}
                </View>
                <View style={{ flex: 1 }}>
                  <Copy style={s.optionTitle}>{level.name}</Copy>
                  <Copy style={s.optionDetail}>{level.detail}</Copy>
                </View>
                <View
                  style={[
                    s.radio,
                    selected === i && {
                      borderColor: c.accent,
                      backgroundColor: c.accent,
                    },
                  ]}
                >
                  {selected === i && <Check size={13} color={c.white} />}
                </View>
              </Pressable>
            ))}
          </View>
          <View style={s.waitHeader}>
            <Copy style={s.factValue}>Wait to get in?</Copy>
            <Copy style={s.small}>Optional</Copy>
          </View>
          <View style={s.waitOptions}>
            {waitLabels.map((label, i) => (
              <Pressable
                key={i}
                accessibilityRole="button"
                accessibilityState={{ selected: wait === i }}
                onPress={() => setWait(wait === i ? null : i)}
                style={[
                  s.waitOption,
                  wait === i && {
                    borderColor: c.accent,
                    backgroundColor: c.accentLight,
                  },
                ]}
              >
                <Copy style={[s.small, wait === i && { color: c.accent }]}>
                  {label}
                </Copy>
              </Pressable>
            ))}
          </View>
          {error && (
            <Copy
              accessibilityRole="alert"
              style={[s.errorText, { marginBottom: 12 }]}
            >
              {error}
            </Copy>
          )}
          <Button
            busy={busy}
            disabled={selected === null}
            onPress={async () => {
              if (selected === null) return;
              setBusy(true);
              setError("");
              try {
                setVerified(await store.submitReport(selected, wait));
                recheckAccess();
                setSuccess(true);
              } catch (e) {
                setError((e as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            Share crowd report
          </Button>
          <Copy style={[s.tiny, { textAlign: "center", marginTop: 12 }]}>
            Only report if you’re at the venue. We check your location once to confirm that, and don’t save it.
          </Copy>
        </>
      )}
    </Sheet>
  );
}
function LocationSheet({
  visible,
  onClose,
}: {
  visible: boolean;
  onClose: () => void;
}): React.JSX.Element {
  const store = useStore();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [access, recheckAccess] = useLocationAccess();
  // Choices are a draft until "Show nearby spots" is tapped. Closing the sheet
  // any other way leaves the current area and radius as they were.
  const [origin, setOrigin] = useState(store.origin);
  const [radius, setRadius] = useState(store.radius);
  useEffect(() => {
    if (!visible) return;
    setOrigin(store.origin);
    setRadius(store.radius);
    setError("");
  }, [visible]); // eslint-disable-line react-hooks/exhaustive-deps
  const apply = () => {
    store.setOrigin(origin);
    store.setRadius(radius);
    onClose();
  };
  return (
    <Sheet visible={visible} onClose={onClose} title="Your search area">
      <Copy style={[s.meta, { marginBottom: 20 }]}>
        Find a spot close enough to make it your next stop.
      </Copy>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ selected: origin === collegePark }}
        onPress={() => {
          setOrigin(collegePark);
          setError("");
        }}
        style={s.settingsRow}
      >
        <MapPin size={20} color={c.accent} />
        <Copy style={s.factValue}>College Park, MD</Copy>
        <View style={{ flex: 1 }} />
        {origin === collegePark && <Check size={18} color={c.accent} />}
      </Pressable>
      <Pressable
        accessibilityRole="button"
        disabled={busy}
        onPress={async () => {
          setBusy(true);
          setError("");
          try {
            const permission =
              await Location.requestForegroundPermissionsAsync();
            if (!permission.granted)
              throw new Error(
                "Location access is off. You can still browse College Park.",
              );
            const location = await Location.getCurrentPositionAsync({
              accuracy: Location.Accuracy.Balanced,
            });
            setOrigin({
              latitude: location.coords.latitude,
              longitude: location.coords.longitude,
            });
          } catch (e) {
            setError((e as Error).message);
          } finally {
            setBusy(false);
            recheckAccess();
          }
        }}
        style={s.settingsRow}
      >
        <LocateFixed size={20} color={c.accent} />
        <Copy style={s.factValue}>Use my current location</Copy>
        <View style={{ flex: 1 }} />
        {busy ? (
          <ActivityIndicator color={c.accent} />
        ) : (
          origin !== collegePark && <Check size={18} color={c.accent} />
        )}
      </Pressable>
      {error ? (
        <Copy accessibilityRole="alert" style={s.errorText}>
          {error}
        </Copy>
      ) : null}
      <LocationHelp access={access} />
      <Copy style={[s.sectionTitle, { marginTop: 28, marginBottom: 16 }]}>
        Search radius
      </Copy>
      <View style={[s.waitOptions, { marginBottom: 24 }]}>
        {[1, 2, 5, 10].map((miles) => (
          <Pressable
            key={miles}
            accessibilityRole="button"
            accessibilityState={{ selected: radius === miles }}
            onPress={() => setRadius(miles)}
            style={[
              s.waitOption,
              { flex: 1 },
              radius === miles && {
                borderColor: c.accent,
                backgroundColor: c.accentLight,
              },
            ]}
          >
            <Copy style={[s.factValue, { textAlign: "center" }]}>
              {miles} mi
            </Copy>
          </Pressable>
        ))}
      </View>
      <Button onPress={apply} disabled={busy}>Show nearby spots</Button>
    </Sheet>
  );
}
function MainTabs(): React.JSX.Element {
  return (
    <Tabs.Navigator
      screenOptions={{ headerShown: false, animation: "none" }}
      tabBar={(props) => <BottomBar {...props} />}
    >
      <Tabs.Screen name="Nearby" component={Nearby} />
      <Tabs.Screen name="Saved" component={Saved} />
      <Tabs.Screen name="Profile" component={Profile} />
    </Tabs.Navigator>
  );
}
function AppContent(): React.JSX.Element {
  const reducedMotion = useReducedMotion();
  const [venues, setVenues] = useState<Venue[]>([]);
  const [reports, setReports] = useState<Report[]>([]);
  const [crowd, setCrowd] = useState<Record<number, ServerCrowd>>({});
  const [saved, setSaved] = useState<number[]>([]);
  const [ready, setReady] = useState(false);
  const [session, setSession] = useState<{ account: Account; profile: ProfileCache } | null>(null);
  // The latest session, for work that finishes after a request.
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const account = session?.account ?? null;
  const profileCache = session?.profile ?? null;
  const { data: currentRole, failed: roleRefreshFailed } = useSyncExternalStore(
    profileCache?.role.subscribe ?? subscribeToNothing,
    profileCache?.role.getSnapshot ?? getEmptySnapshot,
    getEmptySnapshot,
  );
  useEffect(() => {
    if (profileCache) void profileCache.role.refresh();
  }, [profileCache]);
  const [error, setError] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [origin, setOrigin] = useState(collegePark);
  const [radius, setRadius] = useState(2);
  const [reportVenue, setReportVenue] = useState<Venue | null>(null);
  const [picker, setPicker] = useState(false);
  const [authPrompt, setAuthPrompt] = useState<"save" | "report" | null>(null);
  const navigation = useNavigationContainerRef<Routes>();
  const [currentRoute, setCurrentRoute] = useState<CurrentRoute>(undefined);
  const openAuth = (auth: "signIn" | "register") => {
    setAuthPrompt(null);
    navigation.navigate("Main", { screen: "Profile", params: { auth } });
  };
  const [locationSheet, setLocationSheet] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [notice, setNotice] = useState("");
  const [headerTitle, setHeaderTitle] = useState<string | null>(null);
  const [topBar, setTopBar] = useState<TopBar | null>(null);
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [, setMinute] = useState(0);
  const toast = (message: string) => {
    setNotice(message);
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setNotice(""), 3000);
  };
  useEffect(() => {
    const interval = setInterval(() => setMinute((n) => n + 1), 30000);
    return () => {
      clearInterval(interval);
      if (noticeTimer.current) clearTimeout(noticeTimer.current);
    };
  }, []);
  const refresh = async () => {
    setRefreshing(true);
    setError("");
    try {
      const data = await loadVenues();
      setVenues(data.venues);
      setCrowd(data.crowd);
      setReports((previous) =>
        data.reports.map((r) => ({
          ...r,
          mine: previous.some((p) => p.id === r.id && p.mine),
        })),
      );
    } catch (e) {
      setError(
        "Couldn’t load current reports. Check your connection and try again.",
      );
    } finally {
      setReady(true);
      setRefreshing(false);
    }
  };
  useEffect(() => {
    void (async () => {
      try {
        const restored = await readSession();
        if (restored) {
          const { profile, favorites, mine } = await loadAccountData(restored.token);
          setSession({ account: restored, profile });
          setSaved(favorites);
          setReports(mine);
        }
      } catch {
        // Browsing is public, so a session restore failure can still load venues.
      }
      await refresh();
    })();
  }, []);
  const saveCooldowns = useRef(new Map<number, number>());
  const toggleSave = async (id: number) => {
    if (!account) {
      setAuthPrompt("save");
      return;
    }
    const now = Date.now();
    const cooldowns = saveCooldowns.current;
    if ((cooldowns.get(id) ?? 0) > now) return;
    cooldowns.set(id, Infinity);
    const wasSaved = saved.includes(id);
    try {
      await request(
        `/favorites/${id}/`,
        { method: wasSaved ? "DELETE" : "PUT" },
        account.token,
      );
      setSaved((previous) =>
        wasSaved ? previous.filter((value) => value !== id) : [...previous, id],
      );
      toast(wasSaved ? "Removed from saved spots" : "Added to saved spots");
    } catch (e) {
      toast((e as Error).message);
    } finally {
      cooldowns.set(id, Date.now() + SAVE_COOLDOWN_MS);
    }
  };
  // Reads the phone's position once so the server can check the reporter is at
  // the venue. Never blocks a report: no permission or no fix just means the
  // report is counted with less weight.
  const reporterPosition = async () => {
    try {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (!permission.granted) return null;
      const fix = await Promise.race([
        Location.getCurrentPositionAsync({
          accuracy: Location.Accuracy.Balanced,
        }),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 8000)),
      ]);
      return fix
        ? { latitude: fix.coords.latitude, longitude: fix.coords.longitude }
        : null;
    } catch {
      return null;
    }
  };
  const submitReport = async (
    level: number,
    wait: number | null,
  ): Promise<boolean | null> => {
    if (!reportVenue) return null;
    if (!account) {
      setReportVenue(null);
      setAuthPrompt("report");
      return null;
    }
    const position = await reporterPosition();
    const response = await request(
      "/reports/",
      {
        method: "POST",
        body: JSON.stringify({
          venue: reportVenue.id,
          crowd_level: levels[level].backend,
          wait_time: wait ?? 5,
          // Used once by the server to set verified_nearby.
          ...(position ?? {}),
        }),
      },
      account.token,
    );
    const verified = !!response.verified_nearby;
    const report: Report = {
      id: String(response.id),
      venueId: reportVenue.id,
      level,
      wait,
      createdAt: response.created_at,
      verified,
      authorRole: response.author_role,
      mine: true,
    };
    void profileCache?.history.refresh(true);
    setReports((previous) => [report, ...previous]);
    // Pull the server's updated crowd level, which now includes this report.
    void refresh();
    return verified;
  };
  // `login` is a username or an email address.
  const signIn = async (login: string, password: string) => {
    let session: Account;
    try {
      session = await request("/auth/sign-in/", {
        method: "POST",
        body: JSON.stringify({ login, password }),
      });
    } catch (e) {
      // Field errors (such as an invalid email) come back keyed by field name.
      const fieldError = e instanceof ApiError ? e.fields?.login?.[0] : undefined;
      throw fieldError ? new Error(fieldError) : e;
    }
    const { profile, favorites, mine } = await loadAccountData(session.token);
    await saveSession(session);
    setSession({ account: session, profile });
    setSaved(favorites);
    setReports((previous) => [
      ...mine,
      ...previous.filter((r) => !mine.some((m) => m.id === r.id)),
    ]);
    toast("Signed in");
  };
  const signOut = async () => {
    try {
      await request("/auth/sign-out/", { method: "POST" }, account?.token);
      await clearSession();
      setSession(null);
      setSaved([]);
      setReports((previous) => previous.map((r) => ({ ...r, mine: false })));
      toast("Signed out");
    } catch (e) {
      toast((e as Error).message);
    }
  };
  const updateAccount = async (changes: Partial<Account>) => {
    const current = sessionRef.current;
    if (!current) return;
    const next = { ...current.account, ...changes };
    // The old token no longer works, so a new one needs its own cache.
    const profile = changes.token ? createProfileCache(changes.token) : current.profile;
    setSession({ account: next, profile });
    void profile.details.refresh(true);
    try {
      await saveSession(next);
    } catch {
      // The change is already made. At worst, they sign in again next time.
    }
  };
  const accountDeleted = async () => {
    try {
      await clearSession();
    } catch {
      // The account is gone either way, and its saved token no longer works.
    }
    navigation.navigate("Main", { screen: "Profile" }, { pop: true });
    setSession(null);
    setSaved([]);
    setReports((previous) => previous.filter((r) => !r.mine));
    toast("Account deleted");
    // Crowd levels no longer include their reports.
    void refresh();
  };
  const store: Store = {
    headerTitle,
    setHeaderTitle,
    topBar,
    setTopBar,
    venues,
    reports,
    crowd,
    saved,
    ready,
    error,
    refreshing,
    account,
    role: currentRole,
    isStaff: currentRole === "Admin" || currentRole === "Staff",
    roleRefreshFailed,
    profileCache,
    origin,
    radius,
    reportVenue,
    refresh,
    toggleSave,
    submitReport,
    signIn,
    signOut,
    updateAccount,
    accountDeleted,
    setReportVenue,
    setOrigin,
    setRadius,
    toast,
    setPicker,
    setLocationSheet,
    setMenuOpen,
    openReport: (v) => {
      if (!account) setAuthPrompt("report");
      else if (v) setReportVenue(v);
      else setPicker(true);
    },
  };
  return (
    <Context.Provider value={store}>
      <StatusBar style="light" />
      <Brand
        route={currentRoute}
        onBack={() => {
          if (!navigation.isReady()) return;
          if (navigation.canGoBack()) navigation.goBack();
          else navigation.navigate("Main" as any);
        }}
      />
      <View
        style={{ flex: 1 }}
        aria-hidden={!!reportVenue || picker || locationSheet || menuOpen || !!authPrompt}
        importantForAccessibility={
          reportVenue || picker || locationSheet || menuOpen || authPrompt
            ? "no-hide-descendants"
            : "auto"
        }
      >
        <NavigationContainer<Routes>
          ref={navigation}
          onReady={() => setCurrentRoute(navigation.getCurrentRoute())}
          onStateChange={() => setCurrentRoute(navigation.getCurrentRoute())}
          linking={{
            prefixes: ["whatspoppin://"],
            config: {
              screens: {
                Main: {
                  screens: { Nearby: "", Saved: "saved", Profile: "you" },
                },
                Venue: { path: "venue/:id", parse: { id: Number } },
                Search: "search",
                ManageVenues: "manage-venues",
                Privacy: "privacy",
                AccountSettings: "account-settings",
                ChangeUsername: "account-settings/username",
                ChangeEmail: "account-settings/email",
                ChangePassword: "account-settings/password",
                DeleteAccount: "account-settings/delete",
                VenueEditor: {
                  path: "edit-venue/:id?",
                  parse: { id: Number },
                },
              },
            },
            getStateFromPath: undefined,
          }}
        >
          <Stack.Navigator
            screenOptions={{
              headerShown: false,
              contentStyle: { backgroundColor: c.background },
              animation: reducedMotion ? "none" : "slide_from_right",
            }}
          >
            <Stack.Screen name="Main" component={MainTabs} />
            <Stack.Screen name="Venue" component={VenueDetail} />
            <Stack.Screen name="Search" component={SearchScreen} />
            <Stack.Screen name="ManageVenues" component={ManageVenuesScreen} />
            <Stack.Screen name="VenueEditor" component={VenueEditorScreen} />
            <Stack.Screen name="Privacy" component={PrivacyScreen} />
            <Stack.Screen name="AccountSettings" component={AccountSettingsScreen} />
            <Stack.Screen name="ChangeUsername" component={ChangeUsernameScreen} />
            <Stack.Screen name="ChangeEmail" component={ChangeEmailScreen} />
            <Stack.Screen name="ChangePassword" component={ChangePasswordScreen} />
            <Stack.Screen name="DeleteAccount" component={DeleteAccountScreen} />
          </Stack.Navigator>
        </NavigationContainer>
      </View>
      <SettingsMenu
        visible={menuOpen}
        onClose={() => setMenuOpen(false)}
        onOpen={(page) => {
          setMenuOpen(false);
          navigation.navigate(page);
        }}
      />
      <ReportSheet />
      <Sheet visible={!!authPrompt} onClose={() => setAuthPrompt(null)} title={authPrompt === "save" ? "Save this spot" : "Share a crowd report"}>
        <View style={{ padding: 24, gap: 12 }}>
          <Copy style={s.meta}>
            {authPrompt === "save"
              ? "Sign in or create an account to save venues."
              : "Sign in or create an account to share crowd reports."}
          </Copy>
          <Button onPress={() => openAuth("signIn")}>Sign in</Button>
          <Button outline onPress={() => openAuth("register")}>Create account</Button>
        </View>
      </Sheet>
      <LocationSheet
        visible={locationSheet}
        onClose={() => setLocationSheet(false)}
      />
      <Sheet
        visible={picker}
        onClose={() => setPicker(false)}
        title="Where are you right now?"
      >
        <Copy style={[s.meta, { marginBottom: 20 }]}>
          Choose a venue to report its crowd.
        </Copy>
        {venues.map((v) => (
          <Pressable
            key={v.id}
            accessibilityRole="button"
            onPress={() => {
              setPicker(false);
              setReportVenue(v);
            }}
            style={s.settingsRow}
          >
            <MapPin size={20} color={c.accent} />
            <Copy style={[s.factValue, { flex: 1 }]}>{v.name}</Copy>
            <ChevronRight size={18} color={c.muted} />
          </Pressable>
        ))}
        {!venues.length && (
          <Copy style={s.meta}>
            No venues loaded. Return to Nearby and try again.
          </Copy>
        )}
      </Sheet>
      {notice ? (
        <View pointerEvents="none" style={s.toast}>
          <Copy accessibilityRole="alert" style={s.toastText}>
            {notice}
          </Copy>
        </View>
      ) : null}
    </Context.Provider>
  );
}
// Shown while fonts load. Matches the native splash screen (app.json) so the
// logo stays in place as the app starts. Uses system fonts: Manrope isn't ready yet.
function LoadingScreen(): React.JSX.Element {
  return (
    <View style={s.loading} accessibilityLabel="Loading WhatsPoppin">
      <StatusBar style="light" />
      <Image source={LOGO} style={s.loadingLogo} accessible={false} />
      <Text style={s.loadingTitle}>WhatsPoppin</Text>
      <ActivityIndicator color={c.onPrimary} style={{ marginTop: 28 }} />
    </View>
  );
}
export default function App(): React.JSX.Element {
  const [loaded, error] = useFonts({
    Manrope_400Regular,
    Manrope_500Medium,
    Manrope_600SemiBold,
    Manrope_700Bold,
    Manrope_800ExtraBold,
  });
  const ready = loaded || !!error;
  // Keep the native logo splash up until fonts are ready, then hand over.
  useEffect(() => {
    if (ready) void SplashScreen.hideAsync().catch(() => {});
  }, [ready]);
  if (!ready) return <LoadingScreen />;
  return (
    <SafeAreaProvider>
      <View style={{ flex: 1, backgroundColor: c.accent }}>
        <View
          testID="mobile-app"
          style={{
            flex: 1,
            width: "100%",
            maxWidth: Platform.OS === "web" ? MOBILE_PREVIEW_WIDTH : undefined,
            alignSelf: "center",
            backgroundColor: c.background,
          }}
        >
          {API_URL ? <AppContent /> : (
            <SafeAreaView style={{ flex: 1, justifyContent: "center" }}>
              <Empty
                icon={Info}
                title="Backend URL missing"
                detail="Set EXPO_PUBLIC_API_URL in frontend/.env to your Django API URL (ending in /api), then restart Expo."
              />
            </SafeAreaView>
          )}
        </View>
      </View>
    </SafeAreaProvider>
  );
}

const s = StyleSheet.create({
  text: { fontFamily: f.regular, color: c.ink, fontSize: 15, lineHeight: 23 },
  loading: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: c.accent,
  },
  loadingLogo: { width: 160, height: 160, borderRadius: 32 },
  loadingTitle: {
    marginTop: 20,
    color: c.onPrimary,
    fontSize: 30,
    fontWeight: "800",
    letterSpacing: -0.8,
  },
  screen: { flex: 1, backgroundColor: c.background },
  page: {
    width: "100%",
    maxWidth: 1120,
    alignSelf: "center",
    paddingHorizontal: 24,
    paddingTop: 16,
    paddingBottom: 32,
  },
  brandOuter: {
    backgroundColor: c.accent,
  },
  brandBar: {
    width: "100%",
    maxWidth: 1120,
    alignSelf: "center",
    paddingHorizontal: 24,
    height: 64,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  brandSide: { flex: 1, flexBasis: 0, minWidth: 0 },
  brandBack: { marginLeft: -10 },
  brandMenu: { alignSelf: "flex-end", marginRight: -10 },
  brandLogo: { width: 38, height: 38, borderRadius: 9 },
  wordmark: {
    fontFamily: f.extra,
    fontSize: 22,
    letterSpacing: -0.6,
    lineHeight: 32,
    color: c.onPrimary,
    flexShrink: 1,
    textAlign: "center",
    paddingHorizontal: 8,
  },
  locationBlock: { flexShrink: 1, minWidth: 0, paddingTop: 4 },
  locationControls: { flexDirection: "row", alignItems: "center" },
  locationFilterButton: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 8,
  },
  locationButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    minHeight: 44,
    flexShrink: 1,
    minWidth: 0,
  },
  locationText: { fontFamily: f.semibold, fontSize: 13, flexShrink: 1 },
  pageHeading: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 12,
    paddingTop: 12,
    marginBottom: 28,
  },
  title: {
    fontSize: 28,
    lineHeight: 36,
    fontFamily: f.extra,
    letterSpacing: -1,
    textAlign: "center",
  },
  subtitle: { fontSize: 14, color: c.muted, marginTop: 5 },
  iconButton: {
    width: 44,
    height: 44,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  pressed: { backgroundColor: c.pressed },
  searchBar: {
    minHeight: 50,
    borderRadius: 8,
    backgroundColor: c.white,
    borderWidth: 1,
    borderColor: c.border,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 14,
    marginBottom: 16,
  },
  // Matches searchInput (size and left indent) so the look-alike bar on Nearby
  // lines up with the real search field on Saved and Search.
  searchPlaceholder: {
    flex: 1,
    fontFamily: f.regular,
    fontSize: 15,
    color: c.placeholder,
    paddingHorizontal: 12,
  },
  searchInput: {
    flex: 1,
    minWidth: 0,
    fontFamily: f.regular,
    fontSize: 15,
    color: c.ink,
    paddingHorizontal: 12,
    paddingVertical: 14,
  },
  controls: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginBottom: 16,
  },
  filters: { gap: 8, alignItems: "center" },
  direction: { flexDirection: "row", alignItems: "center", gap: 4, marginTop: 4 },
  directionText: { fontFamily: f.semibold, fontSize: 12, lineHeight: 16 },
  popping: {
    paddingTop: 16,
    paddingBottom: 8,
    borderBottomWidth: 1,
    borderBottomColor: c.border,
  },
  flame: { width: 20, height: 20 },
  flameCore: {
    position: "absolute",
    left: 5,
    bottom: 2,
    width: 10,
    height: 10,
  },
  poppingHeading: { flexDirection: "row", alignItems: "center", gap: 6, marginBottom: 12 },
  poppingCard: {
    width: 156,
    borderRadius: 10,
    overflow: "hidden",
    backgroundColor: c.white,
    borderWidth: 1,
    borderColor: c.border,
  },
  poppingPhoto: { width: "100%", height: 88, borderRadius: 0 },
  poppingName: { fontFamily: f.bold, fontSize: 14, lineHeight: 19, color: c.ink },
  savedControls: { flexDirection: "row", alignItems: "center", gap: 8, paddingTop: 0 },
  filterCount: {
    minWidth: 20,
    height: 20,
    paddingHorizontal: 5,
    borderRadius: 10,
    backgroundColor: c.accent,
    alignItems: "center",
    justifyContent: "center",
  },
  filterCountText: { fontFamily: f.bold, fontSize: 12, lineHeight: 16, color: c.white },
  filter: {
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    justifyContent: "center",
    paddingHorizontal: 15,
    borderWidth: 1,
    borderColor: c.border,
    borderRadius: 8,
    backgroundColor: c.white,
  },
  filterSelected: { backgroundColor: c.accent, borderColor: c.accent },
  filterText: { fontFamily: f.semibold, fontSize: 13 },
  resultsHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    paddingBottom: 16,
    borderBottomWidth: 1,
    borderBottomColor: c.border,
  },
  sectionTitle: {
    fontFamily: f.bold,
    fontSize: 17,
    lineHeight: 25,
    letterSpacing: -0.25,
  },
  nearbyControls: { alignItems: "flex-start", paddingBottom: 10 },
  sortMenu: {
    alignSelf: "flex-start",
    minWidth: 170,
    borderWidth: 1,
    borderColor: c.border,
    borderRadius: 8,
    backgroundColor: c.white,
    overflow: "hidden",
    marginBottom: 12,
  },
  sortOption: {
    minHeight: 44,
    paddingHorizontal: 12,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  sortOptionDivider: { borderTopWidth: 1, borderTopColor: c.border },
  sortOptionSelected: { backgroundColor: c.accentLight },
  sortButton: {
    alignSelf: "flex-start",
    marginLeft: 3,
    flexDirection: "row",
    alignItems: "center",
    minHeight: 44,
    marginTop: -6,
    gap: 5,
  },
  segment: {
    flexDirection: "row",
    flexShrink: 0,
    padding: 3,
    borderRadius: 7,
    backgroundColor: c.white,
    borderWidth: 1,
    borderColor: c.border,
  },
  segmentItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    minHeight: 44,
    paddingHorizontal: 9,
    borderRadius: 5,
  },
  segmentText: { fontSize: 12, fontFamily: f.semibold },
  discovery: { flexDirection: "column", alignItems: "flex-start" },
  listColumn: { flex: 1, width: "100%", minWidth: 0 },
  venueRow: {
    flexDirection: "row",
    gap: 8,
    paddingVertical: 20,
    borderBottomColor: c.border,
    borderBottomWidth: 1,
    alignItems: "center",
  },
  rowMain: {
    flexDirection: "row",
    gap: 14,
    flex: 1,
    minWidth: 0,
    alignItems: "center",
  },
  photo: {
    width: 84,
    height: 92,
    borderRadius: 8,
    overflow: "hidden",
    backgroundColor: c.accentLight,
  },
  photoFallback: { flex: 1, alignItems: "center", justifyContent: "center" },
  rowContent: { flex: 1, minWidth: 0 },
  venueName: {
    fontFamily: f.bold,
    fontSize: 16,
    lineHeight: 22,
    letterSpacing: -0.35,
  },
  meta: { color: c.muted, fontSize: 13, lineHeight: 21 },
  freshness: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    marginTop: 10,
    flexWrap: "wrap",
  },
  small: { fontSize: 12, color: c.muted, lineHeight: 19 },
  tiny: { fontSize: 11, color: c.muted, lineHeight: 17 },
  metaDot: {
    width: 3,
    height: 3,
    borderRadius: 2,
    backgroundColor: c.subtle,
    marginHorizontal: 3,
  },
  rowTrailing: {
    alignItems: "flex-end",
    alignSelf: "stretch",
    justifyContent: "space-between",
    paddingBottom: 2,
  },
  crowd: {
    alignItems: "flex-end",
    gap: 7,
    minHeight: 44,
    justifyContent: "center",
  },
  crowdName: { fontFamily: f.bold, fontSize: 13, lineHeight: 18 },
  meter: { flexDirection: "row", width: 68, height: 4, gap: 3 },
  meterPart: { flex: 1, borderRadius: 2, backgroundColor: c.border, overflow: "hidden" },
  mapColumn: { width: "40%", marginTop: 20 },
  mapContainer: {
    height: 486,
    borderWidth: 1,
    borderColor: c.border,
    borderRadius: 12,
    overflow: "hidden",
    position: "relative",
  },
  mapLabel: {
    position: "absolute",
    left: 16,
    top: 16,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 6,
    backgroundColor: c.white,
    flexDirection: "row",
    gap: 6,
    alignItems: "center",
    borderWidth: 1,
    borderColor: c.border,
  },
  mapLabelText: { fontFamily: f.semibold, fontSize: 12 },
  mapLegend: {
    flexDirection: "row",
    gap: 16,
    flexWrap: "wrap",
    justifyContent: "center",
    marginTop: 18,
  },
  legendItem: { flexDirection: "row", alignItems: "center", gap: 6 },
  legendDot: { width: 7, height: 7, borderRadius: 4 },
  link: { color: c.accent, fontFamily: f.bold, fontSize: 13 },
  tabOuter: {
    backgroundColor: c.white,
    borderTopWidth: 1,
    borderTopColor: c.border,
  },
  tabInner: {
    flexDirection: "row",
    width: "100%",
    maxWidth: 540,
    alignSelf: "center",
  },
  tab: {
    flex: 1,
    minHeight: 64,
    paddingTop: 12,
    paddingBottom: 6,
    alignItems: "center",
    gap: 4,
    position: "relative",
  },
  tabText: {
    fontSize: 11,
    lineHeight: 17,
    fontFamily: f.medium,
    color: c.muted,
  },
  tabIndicator: {
    height: 2,
    width: 26,
    borderRadius: 1,
    backgroundColor: c.cta,
    position: "absolute",
    top: 0,
  },
  empty: {
    minHeight: 280,
    paddingVertical: 48,
    alignItems: "center",
    justifyContent: "center",
    gap: 14,
  },
  emptyIcon: {
    height: 64,
    width: 64,
    borderRadius: 32,
    backgroundColor: c.accentLight,
    alignItems: "center",
    justifyContent: "center",
  },
  detailPage: {
    width: "100%",
    maxWidth: 1120,
    alignSelf: "center",
    paddingHorizontal: 24,
    paddingTop: 8,
  },
  detailLayout: { gap: 0 },
  detailPhoto: {
    height: 240,
    position: "relative",
    borderRadius: 12,
    overflow: "hidden",
  },
  detailHeading: {
    flexDirection: "row",
    gap: 8,
    alignItems: "flex-start",
    paddingTop: 24,
    paddingBottom: 12,
  },
  // Fixed width (fits the longer "Remove venue from saved") so both states match.
  saveVenueButton: {
    alignSelf: "flex-start",
    width: 240,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    minHeight: 44,
    paddingHorizontal: 16,
    borderRadius: 8,
  },
  venueActions: { gap: 10, marginBottom: 24 },
  editVenueButton: {
    alignSelf: "flex-start",
    width: 240,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    minHeight: 44,
    paddingHorizontal: 16,
    borderRadius: 8,
    borderWidth: 1.5,
    borderColor: c.accent,
    backgroundColor: c.white,
  },
  editVenueText: { color: c.accent, fontFamily: f.bold, fontSize: 14 },
  manageVenueList: { flex: 1 },
  manageVenueFooter: {
    backgroundColor: c.white,
    borderTopWidth: 1,
    borderTopColor: c.border,
    paddingTop: 12,
  },
  manageVenueFooterInner: {
    width: "100%",
    maxWidth: 760,
    alignSelf: "center",
    paddingHorizontal: 24,
  },
  manageRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    minHeight: 64,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: c.border,
  },
  saveVenueText: { color: c.white, fontFamily: f.bold, fontSize: 14 },
  detailTitle: {
    fontFamily: f.extra,
    fontSize: 27,
    lineHeight: 35,
    letterSpacing: -0.8,
  },
  detailCrowd: {
    gap: 14,
    paddingVertical: 20,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: c.border,
  },
  crowdContext: { gap: 6 },
  contextLine: { flexDirection: "row", gap: 7, alignItems: "center", flexShrink: 1 },
  venueHoursRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    minHeight: 44,
    marginTop: 8,
  },
  venueHoursSchedule: {
    gap: 6,
    paddingTop: 8,
    paddingLeft: 27,
    borderTopWidth: 1,
    borderColor: c.border,
  },
  venueHoursDay: { flexDirection: "row", justifyContent: "space-between", gap: 12 },
  venueHoursTime: { fontSize: 14, lineHeight: 22, flexShrink: 1, textAlign: "right" },
  crowdReportCounts: { flexDirection: "row", alignItems: "flex-start", gap: 7 },
  crowdReportCountLines: { gap: 4 },
  detailFacts: {
    flexDirection: "row",
    paddingVertical: 24,
    borderBottomWidth: 1,
    borderColor: c.border,
  },
  fact: { flex: 1, flexDirection: "row", alignItems: "center", gap: 10 },
  factValue: { fontFamily: f.semibold, fontSize: 14, lineHeight: 22 },
  dollar: { fontSize: 23, color: c.muted },
  detailSection: {
    paddingVertical: 24,
    borderBottomWidth: 1,
    borderBottomColor: c.border,
  },
  trend: { marginTop: 16, marginBottom: 12 },
  miniMap: {
    height: 170,
    borderRadius: 8,
    overflow: "hidden",
    marginTop: 20,
    marginBottom: 16,
  },
  recentReport: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 16,
    borderBottomWidth: 1,
    borderBottomColor: c.border,
  },
  reportAvatar: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: c.accentLight,
    alignItems: "center",
    justifyContent: "center",
  },
  detailCta: {
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: c.white,
    borderTopWidth: 1,
    borderTopColor: c.border,
    paddingHorizontal: 24,
    paddingTop: 16,
  },
  detailCtaInner: { width: "100%", maxWidth: 480, alignSelf: "center" },
  button: {
    minHeight: 50,
    borderRadius: 8,
    backgroundColor: c.cta,
    paddingHorizontal: 20,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
  },
  buttonOutline: {
    borderColor: c.accent,
    borderWidth: 1,
    backgroundColor: c.white,
  },
  buttonText: { color: c.white, fontFamily: f.bold, fontSize: 14 },
  disabled: { opacity: 0.45 },
  guestAuth: {
    width: "100%",
    maxWidth: 420,
    alignSelf: "center",
    paddingTop: 16,
    gap: 16,
  },
  forgotPassword: { minHeight: 44, justifyContent: "center", alignSelf: "flex-start" },
  guestFooter: {
    width: "100%",
    maxWidth: 420,
    alignSelf: "center",
    marginTop: 12,
  },
  guestUtility: {
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  guestUtilityText: { fontSize: 13, fontFamily: f.regular, color: c.muted },
  passwordToggle: {
    flexDirection: "row",
    gap: 8,
    alignItems: "center",
    minHeight: 44,
    alignSelf: "flex-start",
  },
  passwordToggleText: { fontFamily: f.semibold, fontSize: 14, color: c.accent },
  profileIdentity: {
    alignItems: "center",
    gap: 4,
    paddingTop: 16,
    marginBottom: 8,
  },
  profileAvatar: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: c.accentLight,
    alignItems: "center",
    justifyContent: "center",
  },
  profileName: {
    fontSize: 21,
    fontFamily: f.bold,
    lineHeight: 30,
    letterSpacing: -0.4,
    textAlign: "center",
    marginTop: 8,
  },
  profileCounts: {
    flexDirection: "row",
    paddingVertical: 28,
    marginTop: 20,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: c.border,
  },
  countBlock: { flex: 1, alignItems: "center", gap: 4 },
  count: { fontSize: 26, fontFamily: f.bold, lineHeight: 32 },
  countDivider: { width: 1, backgroundColor: c.border },
  settingsRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    minHeight: 60,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: c.border,
  },
  about: { paddingVertical: 16 },
  settingsTitle: { marginTop: 12, marginBottom: 24 },
  accountRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: c.border,
  },
  // Lines the pencil itself up with the right edge of the row.
  accountEdit: { marginRight: -13 },
  // On web this keeps the menu inside the phone-sized column.
  menuRoot: {
    flex: 1,
    width: "100%",
    maxWidth: Platform.OS === "web" ? MOBILE_PREVIEW_WIDTH : undefined,
    alignSelf: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  menuPanel: {
    position: "absolute",
    top: 0,
    bottom: 0,
    right: 0,
    backgroundColor: c.white,
    paddingHorizontal: 8,
  },
  // Every item has a border, so the icons line up with the outlined one.
  menuItem: {
    minHeight: 52,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 7,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "transparent",
  },
  menuItemDanger: { borderColor: c.packed },
  menuItemText: {
    flexShrink: 1,
    fontFamily: f.semibold,
    fontSize: 13,
    lineHeight: 20,
  },
  confirmBox: {
    marginHorizontal: 24,
    padding: 24,
    borderRadius: 18,
    backgroundColor: c.white,
    gap: 8,
  },
  confirmActions: { flexDirection: "row", gap: 12, marginTop: 12 },
  // Eye icon inside the right edge of a password box (same as Registration.tsx).
  fieldWithEye: { paddingRight: 52 },
  eye: {
    position: "absolute",
    right: 2,
    top: 2,
    width: 44,
    height: 44,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  field: {
    borderWidth: 1,
    borderColor: c.muted,
    borderRadius: 8,
    paddingHorizontal: 14,
    minHeight: 48,
    fontFamily: f.regular,
    fontSize: 16,
    color: c.ink,
    backgroundColor: c.white,
  },
  modalRoot: { flex: 1, justifyContent: "flex-end", alignItems: "center" },
  scrim: { ...StyleSheet.absoluteFill, backgroundColor: c.scrim },
  sheet: {
    width: "100%",
    maxWidth: 500,
    maxHeight: "92%",
    backgroundColor: c.white,
    paddingHorizontal: 24,
    paddingTop: 12,
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
  },
  // The grab bar and close button share a row so they line up.
  sheetTopRow: { height: 44, alignItems: "center", justifyContent: "center" },
  sheetTopClose: { position: "absolute", top: 0, right: -10 },
  sheetGrabber: {
    width: 40,
    height: 5,
    borderRadius: 3,
    backgroundColor: c.subtle,
    opacity: 0.5,
  },
  sheetHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    justifyContent: "space-between",
    marginBottom: 14,
  },
  sheetTitle: {
    fontFamily: f.bold,
    fontSize: 22,
    lineHeight: 30,
    letterSpacing: -0.6,
    flex: 1,
  },
  reportVenueName: { fontFamily: f.bold, fontSize: 15, marginBottom: 3 },
  levelOption: {
    borderWidth: 1,
    borderColor: c.border,
    borderRadius: 8,
    padding: 14,
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    minHeight: 75,
  },
  optionMeter: {
    flexDirection: "row",
    gap: 3,
    alignItems: "flex-end",
    width: 29,
  },
  optionTitle: { fontFamily: f.bold, fontSize: 15 },
  optionDetail: { fontSize: 12, color: c.muted, lineHeight: 18 },
  radio: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 1.5,
    borderColor: c.subtle,
    alignItems: "center",
    justifyContent: "center",
  },
  waitHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: 24,
    marginBottom: 12,
  },
  waitOptions: {
    flexDirection: "row",
    gap: 8,
    flexWrap: "wrap",
    marginBottom: 24,
  },
  waitOption: {
    paddingHorizontal: 12,
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
    borderColor: c.border,
    borderWidth: 1,
    borderRadius: 7,
  },
  reportSuccess: { alignItems: "stretch", gap: 16, paddingVertical: 24 },
  successIcon: {
    width: 72,
    height: 72,
    borderRadius: 36,
    alignSelf: "center",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: c.accentLight,
  },
  errorText: { color: c.packed, fontSize: 13, marginVertical: 12 },
  errorBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    padding: 14,
    backgroundColor: c.packedBg,
    borderRadius: 8,
    marginBottom: 16,
  },
  toast: {
    position: "absolute",
    bottom: 100,
    alignSelf: "center",
    maxWidth: "90%",
    backgroundColor: c.ink,
    paddingHorizontal: 18,
    paddingVertical: 12,
    borderRadius: 8,
  },
  toastText: { color: c.white, fontSize: 13 },
});
