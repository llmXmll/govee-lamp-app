# Lamp Studio feel and layout standard

Binding for every UI task (components, screens, sheets). Reviewers check the checklist at the end.

The owner's words (2026-12-01): "I want the app to be buttery smooth and have that classy bounce that
iOS has ... I love aesthetical designs and symmetry and alignment should be correct of things." and
"I love red". He has ADHD: one obvious action per area, instant feedback, little text.

## 1. Motion: buttery smooth, iOS bounce

- **Frame rate.** Animations and finger-tracking run on the UI thread: Reanimated 4 shared values,
  `useAnimatedStyle`, `withSpring`/`withTiming`; gestures with react-native-gesture-handler 3
  (`GestureDetector`). Never `PanResponder`, never `setState` per frame, never `Animated` with
  `useNativeDriver: false`. Target 120 fps on ProMotion iPhones, never below 60.
- **Gestures to JS.** A drag calls `onChange` at most every 50 ms (the lamp takes about 20 commands a
  second) and `onChangeEnd` once on release with the exact final value. The thumb/knob itself follows
  the finger every frame on the UI thread.
- **Springs** (tokens in `src/constants/theme.ts`, `Motion`; Reanimated duration-based configs):

  | Token | Config | Used for |
  |---|---|---|
  | `press` | `{ duration: 250, dampingRatio: 0.7 }` | scale to 0.96 on press-in, back to 1 on release |
  | `snappy` | `{ duration: 350, dampingRatio: 0.85 }` | toggles, segmented-control thumb, selection rings |
  | `bouncy` | `{ duration: 500, dampingRatio: 0.6 }` | things appearing (cards, chips, toasts), thumb release |
  | `gentle` | `{ duration: 450, dampingRatio: 1 }` | colour changes, layout changes, preview glow |

- **Press feedback.** Every tappable thing (buttons, cards with actions, chips, list rows, swatches,
  tiles, lamp segments) is built on one `PressableScale`: the `press` spring, an optional haptic, a
  44 x 44 pt minimum hit area, and an accessibility role and label.
- **Lists** insert, remove and reorder with Reanimated layout animations
  (`LinearTransition.springify()`, `FadeIn`/`FadeOut`); nothing pops in.
- **Native physics wherever iOS offers it.** Scroll views keep the rubber-band bounce (never
  `bounces={false}`, no deceleration overrides). Headers are native stack headers with large titles
  (`headerLargeTitle`, `contentInsetAdjustmentBehavior="automatic"`). The tab bar is `NativeTabs` with
  SF Symbols. Sheets are native: screen-sized ones are expo-router `formSheet` routes with detents and a
  grabber; the component `Sheet` uses React Native `Modal` with `presentationStyle="pageSheet"` on iOS
  (native card sheet, swipe down to close). Confirmations use native alerts and action sheets.
- **Haptics** (expo-haptics) through one helper that honours `settings.haptics`: selection tick on
  discrete changes (segmented control, swatch, segment pick, slider reaching an end or a detent); light
  impact on primary actions; medium impact on power; success notification on save; warning on an error.
  Never one per drag frame.
- **Reduce Motion** (iOS setting): springs become 150 ms fades (`ReduceMotion.System`); colours still
  update.
- **Budget.** During a drag no JS work over 8 ms per frame. Long lists use `FlatList` with stable keys and
  memoised rows. The lamp preview changes colour on the UI thread from the player's frames.

## 2. Layout: symmetry and alignment

- **4-pt grid.** Margins, paddings and gaps use only `Spacing` tokens. No literal numbers for them.
- **One leading edge.** The screen gutter is 16 pt (20 pt when the window is at least 414 pt wide), the
  same as the native large title, so titles, cards, rows and grids all start on that line. Card inner
  padding is 16 pt everywhere.
- **Symmetric grids.** Items in a row (swatches, tiles, scenes, segment buttons) have equal widths and
  equal gaps computed from the container width: `w = (W - (n - 1) * gap) / n`, with the same outer
  margin left and right. A short last row aligns to the grid's leading edge; it is never centred.
- **Corners.** Every rounded view sets `borderCurve: 'continuous'` (the iOS squircle). Radii come only from
  `Radius`. A nested corner's radius = outer radius - inset.
- **Type.** The system font (SF Pro) on Apple's text-style sizes: Large Title 34, Title 2 22, Headline 17
  semibold, Body 17, Callout 16, Footnote 13, Caption 2 11 (labels only). Live numbers (brightness %,
  kelvin, fps, sliders) use `fontVariant: ['tabular-nums']` so they do not jiggle. Texts that sit in one
  row share a baseline.
- **Icons.** SF Symbols (expo-symbols) on iOS, with a plain fallback glyph on web; weight matched to the
  neighbouring text, optically centred in 44 pt targets. Emoji stay as content (program and panel
  emoji), not as UI icons.
- **Touch.** Targets at least 44 x 44 pt with at least 8 pt between neighbours. Safe areas respected:
  nothing under the home indicator, scroll content clears the tab bar.

## 3. Colour

- Dark-first. The accent is the owner's red: `accent '#FF3040'`, `accentText '#FFFFFF'`. The AI accent
  is a warm coral in the same family: `magic '#FF7A5C'`, `magicText '#1A0A06'` (Settings tiles only: the Ideas screen is plain, in red and neutrals, with no sparkle icons).
- `danger` stays iOS system red; because it is close to the accent, errors always pair colour with an
  SF Symbol and words, and destructive actions use native destructive styles.
- No hard-coded colours outside `src/constants/theme.ts`.

## 4. Checklist (every UI review)

1. No `PanResponder`, no JS-thread animation, no `bounces={false}`; drags throttle `onChange` to 50 ms
   and send one exact `onChangeEnd`.
2. Every tappable uses `PressableScale`; springs come from `Motion`; haptics go through the helper.
3. Native large-title headers, `NativeTabs`, `formSheet` sheets with detents.
4. Spacing only from tokens; the 16/20 pt gutter is the one leading edge; grids have equal widths, gaps
   and outer margins; last rows align to the leading edge.
5. `borderCurve: 'continuous'` on rounded views; radii from tokens.
6. Tabular numbers on live values; shared baselines in rows; SF Symbols for icons.
7. Reduce Motion handled; targets at least 44 pt (exception: the 15 stacked lamp segments, whose column is at least
   44 pt wide and acts as one tap/drag target).

Automated guards: `src/constants/design-lint.test.ts` (Task 16) scans `src/app` and `src/components` for
rules 1, 4 and 5 and for hard-coded colours; the web e2e (Task 15) measures the gutter, grid gaps and
outer margins at 393 x 852.
