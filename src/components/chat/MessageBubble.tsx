import { useEffect } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withDelay, withRepeat, withSequence, withTiming } from 'react-native-reanimated';

import { AppText, Chip } from '@/components/ui';
import { Colors, Radius, Spacing } from '@/constants/theme';
import type { ChatMessage } from '@/lib/store/types';

import { Glyph } from './Glyph';
import { ResultChips } from './ResultChips';

export type MessageBubbleProps = {
  message: ChatMessage;
  /** Suggestions are offered only on the newest assistant message. */
  showSuggestions?: boolean;
  onSuggestion?: (text: string) => void;
};

const SPARK = 22;
const SPARK_ICON = 12;

/** "Lamp Studio" with the coral spark, above an assistant bubble. */
function Sender() {
  return (
    <View style={styles.sender}>
      <View style={styles.spark}>
        <Glyph symbol="sparkle" fallback="✦" size={SPARK_ICON} color="magicText" />
      </View>
      <AppText variant="caption" color="textDim" style={styles.senderName}>
        Lamp Studio
      </AppText>
    </View>
  );
}

/** One chat message: the user's in red at the right, the assistant's in card grey with its results. */
export function MessageBubble({ message, showSuggestions, onSuggestion }: MessageBubbleProps) {
  if (message.role === 'user') {
    return (
      <View testID={`ai-msg-${message.id}`} style={styles.userRow}>
        <View style={[styles.bubble, styles.user]}>
          <AppText color="accentText">{message.text}</AppText>
        </View>
      </View>
    );
  }
  const failed = !!message.error;
  const suggestions = showSuggestions ? message.suggestions ?? [] : [];
  return (
    <View testID={`ai-msg-${message.id}`} style={styles.assistantRow}>
      <Sender />
      <View style={[styles.bubble, styles.assistant, failed ? styles.failed : null]}>
        {failed ? <Glyph symbol="exclamationmark.triangle.fill" fallback="!" size={SPARK_ICON + 2} color="danger" /> : null}
        <AppText style={styles.assistantText}>{message.text}</AppText>
      </View>
      {message.actions?.length ? <ResultChips results={message.actions} /> : null}
      {suggestions.length ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.suggestions} keyboardShouldPersistTaps="handled">
          {suggestions.map((s, i) => (
            <Chip key={s} testID={`ai-suggestion-${i}`} label={s} onPress={() => onSuggestion?.(s)} />
          ))}
        </ScrollView>
      ) : null}
    </View>
  );
}

const DOT = 7;
const DOT_PERIOD_MS = 900;
const DOT_STAGGER_MS = 150;

function Dot({ delay }: { delay: number }) {
  const opacity = useSharedValue(0.3);
  useEffect(() => {
    opacity.set(
      withDelay(delay, withRepeat(withSequence(withTiming(1, { duration: DOT_PERIOD_MS / 2, easing: Easing.inOut(Easing.quad) }), withTiming(0.3, { duration: DOT_PERIOD_MS / 2 })), -1)),
    );
  }, [delay, opacity]);
  const style = useAnimatedStyle(() => ({ opacity: opacity.get() }));
  return <Animated.View style={[styles.dot, style]} />;
}

/** The assistant is thinking: three breathing dots in an assistant bubble. */
export function TypingIndicator() {
  return (
    <View testID="ai-typing" accessibilityLabel="Thinking" style={styles.assistantRow}>
      <Sender />
      <View style={[styles.bubble, styles.assistant, styles.typing]}>
        {[0, 1, 2].map((i) => (
          <Dot key={i} delay={i * DOT_STAGGER_MS} />
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  userRow: {
    alignItems: 'flex-end',
  },
  assistantRow: {
    alignItems: 'flex-start',
    gap: Spacing.sm,
  },
  bubble: {
    maxWidth: '84%',
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
    borderRadius: Radius.lg,
    borderCurve: 'continuous',
  },
  user: {
    backgroundColor: Colors.accent,
    borderBottomRightRadius: Radius.xs,
    borderCurve: 'continuous',
  },
  assistant: {
    backgroundColor: Colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
    borderBottomLeftRadius: Radius.xs,
    borderCurve: 'continuous',
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
  },
  assistantText: {
    flexShrink: 1,
  },
  failed: {
    backgroundColor: Colors.dangerTint,
    borderColor: Colors.dangerEdge,
  },
  sender: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
  },
  spark: {
    width: SPARK,
    height: SPARK,
    borderRadius: Radius.pill,
    borderCurve: 'continuous',
    backgroundColor: Colors.magic,
    alignItems: 'center',
    justifyContent: 'center',
  },
  senderName: {
    fontWeight: '600',
  },
  suggestions: {
    flexDirection: 'row',
    gap: Spacing.sm,
    paddingTop: Spacing.xs,
  },
  typing: {
    gap: Spacing.sm,
    minHeight: 44,
  },
  dot: {
    width: DOT,
    height: DOT,
    borderRadius: Radius.pill,
    borderCurve: 'continuous',
    backgroundColor: Colors.textDim,
  },
});
