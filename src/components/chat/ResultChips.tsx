import { router } from 'expo-router';
import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';

import { RoomLamp } from '@/components/lamp/RoomLamp';
import { AppText, Chip, PressableScale } from '@/components/ui';
import { Colors, Radius, Spacing } from '@/constants/theme';
import { findProgram, player } from '@/lib/engine/player';
import type { LightProgram } from '@/lib/engine/program';
import { defaultParamValues } from '@/lib/engine/normalize';
import { renderFrame } from '@/lib/engine/render';
import { lamp } from '@/lib/lamp/service';
import { useAppStore } from '@/lib/store/store';
import type { ChatActionResult } from '@/lib/store/types';

import { programSubtitle, resultChipAction, type ChipKind } from './chatLogic';
import { Glyph } from './Glyph';

const ICON = 14;

/** Typed routes list only the screens in this build; sibling tasks add the rest. */
const go = (path: string) => router.push(path as Parameters<typeof router.push>[0]);

function runChip(kind: ChipKind, refId: string | undefined) {
  switch (kind) {
    case 'play': {
      const program = refId ? findProgram(refId) : undefined;
      if (program) void player.play(program);
      return;
    }
    case 'open':
      if (refId) go(`/panel/${refId}`);
      return;
    case 'run': {
      const favorite = useAppStore.getState().favorites.find((f) => f.id === refId);
      if (favorite) void lamp.run(favorite.action);
      return;
    }
    case 'ideas':
      go('/library?tab=ideas');
      return;
    case 'none':
      return;
  }
}

/** A saved program: the lamp at sm, the name, "6 s loop · 2 layers", Play and Library. */
function ProgramCard({ program }: { program: LightProgram }) {
  const segments = lamp.profile.segments;
  const frame = useMemo(() => renderFrame(program, 0, defaultParamValues(program), segments), [program, segments]);
  return (
    <View testID={`ai-program-${program.id}`} style={styles.card}>
      <View style={styles.cardTop}>
        <RoomLamp size="sm" colors={frame.colors} brightness={frame.brightness} on testID={`ai-program-${program.id}-lamp`} />
        <View style={styles.cardText}>
          <AppText variant="h3" numberOfLines={1}>
            {program.name}
          </AppText>
          <AppText variant="caption" color="textDim" numberOfLines={1}>
            {programSubtitle(program)}
          </AppText>
        </View>
      </View>
      <View style={styles.cardActions}>
        <PressableScale testID={`ai-program-${program.id}-play`} accessibilityLabel={`Play ${program.name}`} onPress={() => void player.play(program)} style={[styles.action, styles.play]}>
          <Glyph symbol="play.fill" fallback="▶" size={ICON} color="magicText" />
          <AppText variant="callout" color="magicText" style={styles.actionLabel}>
            Play
          </AppText>
        </PressableScale>
        <PressableScale accessibilityLabel="Open the Library" onPress={() => go('/library')} style={[styles.action, styles.library]}>
          <Glyph symbol="books.vertical" fallback="≡" size={ICON} color="text" />
          <AppText variant="callout" style={styles.actionLabel}>
            Library
          </AppText>
        </PressableScale>
      </View>
    </View>
  );
}

/** What the assistant did: program cards for saved programs, chips for everything else. */
export function ResultChips({ results }: { results: ChatActionResult[] }) {
  const programs = useAppStore((s) => s.programs);
  if (results.length === 0) return null;
  return (
    <View style={styles.root}>
      {results.map((r, i) => {
        const program = r.type === 'saveProgram' && r.ok && r.refId ? programs.find((p) => p.id === r.refId) : undefined;
        if (program) return <ProgramCard key={`${r.refId}-${i}`} program={program} />;
        const chip = resultChipAction(r);
        return (
          <View key={`${r.type}-${i}`} style={styles.chipRow}>
            {r.ok ? null : <Glyph symbol="exclamationmark.triangle.fill" fallback="!" size={ICON} color="danger" />}
            <Chip
              testID={`ai-result-${i}`}
              label={chip.label}
              onPress={chip.kind === 'none' ? undefined : () => runChip(chip.kind, r.refId)}
              style={r.ok ? null : styles.failed}
            />
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    gap: Spacing.sm,
    alignItems: 'flex-start',
  },
  chipRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
  },
  failed: {
    borderColor: Colors.dangerEdge,
    backgroundColor: Colors.dangerTint,
  },
  card: {
    alignSelf: 'stretch',
    borderRadius: Radius.lg,
    borderCurve: 'continuous',
    backgroundColor: Colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
    padding: Spacing.md,
    gap: Spacing.md,
  },
  cardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    paddingHorizontal: Spacing.xs,
  },
  cardText: {
    flex: 1,
    gap: Spacing.xs,
  },
  cardActions: {
    flexDirection: 'row',
    gap: Spacing.sm,
  },
  action: {
    flex: 1,
    height: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.sm,
    borderRadius: Radius.pill,
    borderCurve: 'continuous',
  },
  play: {
    backgroundColor: Colors.magic,
  },
  library: {
    backgroundColor: Colors.surfaceRaised,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.borderStrong,
  },
  actionLabel: {
    fontWeight: '600',
  },
});
