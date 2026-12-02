import { router } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { FlatList, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from 'react-native';

import { Composer } from '@/components/chat/Composer';
import { ExamplePrompts } from '@/components/chat/ExamplePrompts';
import { Glyph } from '@/components/chat/Glyph';
import { MessageBubble, TypingIndicator } from '@/components/chat/MessageBubble';
import { aiBanners, latestAutoOpen } from '@/components/chat/chatLogic';
import { AppText, Button, PressableScale, Screen } from '@/components/ui';
import { Colors, Radius, Spacing } from '@/constants/theme';
import { useChatStatus } from '@/hooks/useChat';
import { useConnectionStatus } from '@/hooks/useLamp';
import { useSecret } from '@/hooks/useSecret';
import { chat } from '@/lib/ai/chat';
import { haptic } from '@/lib/haptics';
import { useAppStore } from '@/lib/store/store';
import type { ChatMessage } from '@/lib/store/types';

const ICON = 15;
const go = (path: string) => router.push(path as Parameters<typeof router.push>[0]);
const openSettings = () => go('/settings');

/** "Claude" pill at the right of the title. */
function ClaudePill() {
  return (
    <View style={styles.pill} accessibilityLabel="Powered by Claude">
      <Glyph symbol="sparkle" fallback="✦" size={ICON - 2} color="magic" />
      <AppText variant="caption" color="magic" style={styles.pillText}>
        Claude
      </AppText>
    </View>
  );
}

/** AI chat ("Ideas"): describe a look, get a program you can play or save. */
export default function AIScreen() {
  const messages = useAppStore((s) => s.chat);
  const status = useChatStatus();
  const lampError = useConnectionStatus().error;
  const key = useSecret('anthropicApiKey');
  const [draft, setDraft] = useState('');
  const lastSent = useRef('');
  const mountedAt = useRef(Date.now());
  const opened = useRef<string | null>(null);

  const send = useCallback((text: string) => {
    const clean = text.trim();
    if (!clean) return;
    lastSent.current = clean;
    setDraft('');
    haptic('light');
    void chat.send(clean);
  }, []);

  // An error after a turn gives a warning tick; a panel saved with openNow opens right away.
  useEffect(() => {
    if (status.error) haptic('warning');
  }, [status.error]);
  useEffect(() => {
    if (status.busy) return;
    const hit = latestAutoOpen(messages, mountedAt.current);
    if (hit && opened.current !== hit.messageId) {
      opened.current = hit.messageId;
      go(`/panel/${hit.refId}`);
    }
  }, [messages, status.busy]);

  const banners = aiBanners({ keyLoading: key.loading, keyValue: key.value, error: status.error });
  const newestAssistant = [...messages].reverse().find((m) => m.role === 'assistant' && !m.error)?.id;
  const renderItem = useCallback(
    ({ item }: { item: ChatMessage }) => <MessageBubble message={item} showSuggestions={item.id === newestAssistant} onSuggestion={send} />,
    [newestAssistant, send],
  );

  return (
    <Screen testID="ai-screen" title="Ideas" headerRight={<ClaudePill />} scroll={false}>
      <KeyboardAvoidingView style={styles.fill} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        {messages.length === 0 ? (
          <ScrollView style={styles.fill} contentContainerStyle={styles.empty} keyboardShouldPersistTaps="handled">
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
            ListHeaderComponent={status.busy ? <TypingIndicator /> : undefined}
          />
        )}

        <View style={styles.footer}>
          {banners.error ? (
            <View testID="ai-error" style={styles.error}>
              <Glyph symbol="exclamationmark.triangle.fill" fallback="!" size={ICON} color="danger" />
              <AppText variant="callout" style={styles.errorText}>
                {banners.error.message}
              </AppText>
              {banners.settingsButton ? (
                <Button testID="ai-no-key-settings" label="Settings" variant="secondary" size="sm" onPress={openSettings} />
              ) : (
                <Button testID="ai-retry" label="Retry" variant="secondary" size="sm" onPress={() => send(lastSent.current)} />
              )}
            </View>
          ) : null}
          {banners.noKeyCard ? (
            <PressableScale testID="ai-no-key" accessibilityLabel="Add your Claude API key in Settings" scaleTo={0.98} onPress={openSettings} style={styles.noKey}>
              <Glyph symbol="key.fill" fallback="⚷" size={ICON} color="magic" />
              <View style={styles.fill}>
                <AppText variant="h3">Add your Claude API key</AppText>
                <AppText variant="caption" color="textDim">
                  Ideas need a key from console.anthropic.com. It stays on this phone.
                </AppText>
              </View>
              <Button testID="ai-no-key-settings" label="Settings" variant="magic" size="sm" onPress={openSettings} />
            </PressableScale>
          ) : null}
          {lampError ? (
            <View testID="ai-lamp-error" style={styles.lampError}>
              <Glyph symbol="lightbulb.slash" fallback="!" size={ICON} color="danger" />
              <AppText variant="caption" color="danger" numberOfLines={2} style={styles.errorText}>
                Lamp: {lampError}
              </AppText>
            </View>
          ) : null}
          <Composer value={draft} onChangeText={setDraft} onSend={() => send(draft)} onCancel={() => chat.cancel()} busy={status.busy} />
        </View>
      </KeyboardAvoidingView>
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
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs,
    paddingHorizontal: Spacing.md,
    minHeight: 44,
    borderRadius: Radius.pill,
    borderCurve: 'continuous',
    backgroundColor: Colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
  },
  pillText: {
    fontWeight: '600',
  },
  error: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    paddingLeft: Spacing.lg,
    paddingRight: Spacing.sm,
    paddingVertical: Spacing.sm,
    borderRadius: Radius.md,
    borderCurve: 'continuous',
    backgroundColor: Colors.dangerTint,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.dangerEdge,
  },
  errorText: {
    flex: 1,
  },
  noKey: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    padding: Spacing.lg,
    borderRadius: Radius.lg,
    borderCurve: 'continuous',
    backgroundColor: Colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
  },
  lampError: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    paddingHorizontal: Spacing.sm,
  },
});
