import { router } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { FlatList, ScrollView, StyleSheet, View } from "react-native";
import Animated from "react-native-reanimated";

import { Composer } from "@/components/chat/Composer";
import { ExamplePrompts } from "@/components/chat/ExamplePrompts";
import {
  MessageBubble,
  TypingIndicator,
} from "@/components/chat/MessageBubble";
import { aiBanners, latestAutoOpen } from "@/components/chat/chatLogic";
import {
  AppText,
  Button,
  Glyph,
  PressableScale,
  Screen,
} from "@/components/ui";
import { Colors, Radius, Spacing } from "@/constants/theme";
import { useChatStatus } from "@/hooks/useChat";
import { useHubInfo } from "@/hooks/useHubInfo";
import { useKeyboardLift } from "@/hooks/useKeyboardLift";
import { useConnectionStatus } from "@/hooks/useLamp";
import { useSecret } from "@/hooks/useSecret";
import { chat } from "@/lib/ai/chat";
import { haptic } from "@/lib/haptics";
import { useAppStore } from "@/lib/store/store";
import type { ChatMessage } from "@/lib/store/types";

const ICON = 15;
const openSettings = () => router.push("/settings");

/** AI chat ("Ideas"): describe a look, get a program you can play or save. */
export default function AIScreen() {
  const messages = useAppStore((s) => s.chat);
  const status = useChatStatus();
  const lampError = useConnectionStatus().error;
  const key = useSecret("anthropicApiKey");
  // In hub mode the Mac asks Claude with its own key: this device needs none.
  const remote = useHubInfo().mode === "hub";
  const [draft, setDraft] = useState("");
  const lastSent = useRef("");
  const mountedAt = useRef(Date.now());
  const opened = useRef<string | null>(null);

  const send = useCallback((text: string) => {
    const clean = text.trim();
    if (!clean) return;
    lastSent.current = clean;
    setDraft("");
    haptic("light");
    void chat.send(clean);
  }, []);

  // An error after a turn gives a warning tick; a panel saved with openNow opens right away.
  useEffect(() => {
    if (status.error) haptic("warning");
  }, [status.error]);
  useEffect(() => {
    if (status.busy) return;
    const hit = latestAutoOpen(messages, mountedAt.current);
    if (hit && opened.current !== hit.messageId) {
      opened.current = hit.messageId;
      router.push(`/panel/${hit.refId}`);
    }
  }, [messages, status.busy]);

  const keyboard = useKeyboardLift();
  const banners = aiBanners({
    keyLoading: key.loading,
    keyValue: key.value,
    error: status.error,
    remote,
  });
  const newestAssistant = [...messages]
    .reverse()
    .find((m) => m.role === "assistant" && !m.error)?.id;
  const renderItem = useCallback(
    ({ item }: { item: ChatMessage }) => (
      <MessageBubble
        message={item}
        showSuggestions={item.id === newestAssistant}
        onSuggestion={send}
      />
    ),
    [newestAssistant, send],
  );

  return (
    <Screen
      testID="ai-screen"
      title="Ideas"
      subtitle="Describe a look and Claude builds it"
      scroll={false}
    >
      <View ref={keyboard.ref} style={styles.fill}>
        <Animated.View
          testID="ai-keyboard-lift"
          style={[styles.fill, keyboard.style]}
        >
          {messages.length === 0 ? (
            <ScrollView
              style={styles.fill}
              contentContainerStyle={styles.empty}
              keyboardShouldPersistTaps="handled"
            >
              <ExamplePrompts onPick={send} />
            </ScrollView>
          ) : (
            <FlatList
              testID="ai-list"
              style={styles.fill}
              inverted
              data={messages.slice().reverse()}
              keyExtractor={(m) => m.id}
              renderItem={renderItem}
              contentContainerStyle={styles.list}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="interactive"
              ListHeaderComponent={
                status.busy ? <TypingIndicator /> : undefined
              }
            />
          )}

          <View style={styles.footer}>
            {banners.error ? (
              <View testID="ai-error" style={styles.error}>
                <Glyph
                  symbol="exclamationmark.triangle.fill"
                  fallback="!"
                  size={ICON}
                  color="danger"
                />
                <AppText variant="callout" style={styles.errorText}>
                  {banners.error.message}
                </AppText>
                {banners.settingsButton ? (
                  <Button
                    testID="ai-no-key-settings"
                    label="Settings"
                    variant="secondary"
                    size="sm"
                    onPress={openSettings}
                  />
                ) : (
                  <Button
                    testID="ai-retry"
                    label="Retry"
                    variant="secondary"
                    size="sm"
                    onPress={() => send(lastSent.current)}
                  />
                )}
              </View>
            ) : null}
            {banners.noKeyCard ? (
              <PressableScale
                testID="ai-no-key"
                accessibilityLabel="Add your Claude API key in Settings"
                scaleTo={0.98}
                onPress={openSettings}
                style={styles.noKey}
              >
                <Glyph
                  symbol="key.fill"
                  fallback="⚷"
                  size={ICON}
                  color="textDim"
                />
                <View style={styles.fill}>
                  <AppText variant="h3">Add your Claude API key</AppText>
                  <AppText variant="caption" color="textDim">
                    Ideas need a key from console.anthropic.com. It stays on
                    this phone.
                  </AppText>
                </View>
                <Button
                  testID="ai-no-key-settings"
                  label="Settings"
                  variant="primary"
                  size="sm"
                  onPress={openSettings}
                />
              </PressableScale>
            ) : null}
            {lampError ? (
              <View testID="ai-lamp-error" style={styles.lampError}>
                <Glyph
                  symbol="lightbulb.slash"
                  fallback="!"
                  size={ICON}
                  color="danger"
                />
                <AppText
                  variant="caption"
                  color="danger"
                  numberOfLines={2}
                  style={styles.errorText}
                >
                  Lamp: {lampError}
                </AppText>
              </View>
            ) : null}
            <Composer
              value={draft}
              onChangeText={setDraft}
              onSend={() => send(draft)}
              onCancel={() => chat.cancel()}
              busy={status.busy}
            />
          </View>
        </Animated.View>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
  },
  empty: {
    paddingBottom: Spacing.lg,
  },
  list: {
    gap: Spacing.md,
    paddingVertical: Spacing.sm,
  },
  footer: {
    gap: Spacing.sm,
    paddingTop: Spacing.sm,
  },
  error: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.sm,
    paddingLeft: Spacing.lg,
    paddingRight: Spacing.sm,
    paddingVertical: Spacing.sm,
    borderRadius: Radius.md,
    borderCurve: "continuous",
    backgroundColor: Colors.dangerTint,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.dangerEdge,
  },
  errorText: {
    flex: 1,
  },
  noKey: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.md,
    padding: Spacing.lg,
    borderRadius: Radius.lg,
    borderCurve: "continuous",
    backgroundColor: Colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
  },
  lampError: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.sm,
    paddingHorizontal: Spacing.sm,
  },
});
