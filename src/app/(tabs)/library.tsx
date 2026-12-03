/**
 * Library: Programs (collections, everyday built-ins, yours), Panels, Favorites and the idea inbox.
 * Tap to open or run, long-press to delete (after a confirmation).
 */
import { router, useIsFocused } from "expo-router";
import { useState } from "react";
import { StyleSheet, useWindowDimensions, View } from "react-native";

import {
  ConfirmSheet,
  Empty,
  programGroups,
  ProgramGrid,
} from "@/components/library";
import {
  AppText,
  Button,
  Card,
  ListRow,
  Screen,
  SegmentedControl,
  TextField,
} from "@/components/ui";
import { gutter, MaxContentWidth, Spacing } from "@/constants/theme";
import { useLampProfile } from "@/hooks/useLamp";
import { usePlayerState } from "@/hooks/usePlayer";
import type { LightProgram } from "@/lib/engine/program";
import { haptic } from "@/lib/haptics";
import { newId } from "@/lib/ids";
import { findBuiltin } from "@/lib/engine/builtins";
import { player } from "@/lib/engine/player";
import { describeAction } from "@/lib/lamp/actions";
import { missingProgramIds } from "@/lib/lamp/availability";
import { lamp } from "@/lib/lamp/service";
import { useAppStore } from "@/lib/store/store";

type Tab = "programs" | "panels" | "favorites" | "ideas";
const TABS: { value: Tab; label: string }[] = [
  { value: "programs", label: "Programs" },
  { value: "panels", label: "Panels" },
  { value: "favorites", label: "Favorites" },
  { value: "ideas", label: "Ideas" },
];

type Pending = {
  kind: "program" | "panel" | "favorite" | "idea";
  id: string;
  name: string;
} | null;

export default function LibraryScreen() {
  const [tab, setTab] = useState<Tab>("programs");
  const [pending, setPending] = useState<Pending>(null);
  const deleteProgram = useAppStore((s) => s.deleteProgram);
  const deletePanel = useAppStore((s) => s.deletePanel);
  const deleteFavorite = useAppStore((s) => s.deleteFavorite);
  const deleteIdea = useAppStore((s) => s.deleteIdea);

  const confirmDelete = () => {
    if (!pending) return;
    if (pending.kind === "program") {
      if (player.getState().programId === pending.id) player.stop();
      deleteProgram(pending.id);
    } else if (pending.kind === "panel") deletePanel(pending.id);
    else if (pending.kind === "favorite") deleteFavorite(pending.id);
    else deleteIdea(pending.id);
    setPending(null);
  };

  return (
    <Screen title="Library" subtitle="Programs, panels, favourites and ideas" testID="library-screen">
      <SegmentedControl
        options={TABS}
        value={tab}
        onChange={setTab}
        testID="library-tabs"
      />
      {tab === "programs" ? (
        <ProgramsTab
          onDelete={(p) =>
            setPending({ kind: "program", id: p.id, name: p.name })
          }
        />
      ) : null}
      {tab === "panels" ? (
        <PanelsTab
          onDelete={(id, name) => setPending({ kind: "panel", id, name })}
        />
      ) : null}
      {tab === "favorites" ? (
        <FavoritesTab
          onDelete={(id, name) => setPending({ kind: "favorite", id, name })}
        />
      ) : null}
      {tab === "ideas" ? (
        <IdeasTab
          onDelete={(id, name) => setPending({ kind: "idea", id, name })}
        />
      ) : null}
      <ConfirmSheet
        visible={pending !== null}
        title={pending ? `Delete ${pending.name}?` : ""}
        body="This cannot be undone."
        confirmLabel="Delete"
        onConfirm={confirmDelete}
        onCancel={() => setPending(null)}
        testID="library-delete"
      />
    </Screen>
  );
}

function PanelsTab({
  onDelete,
}: {
  onDelete: (id: string, name: string) => void;
}) {
  const panels = useAppStore((s) => s.panels);
  return (
    <View testID="library-panels" style={styles.list}>
      {panels.length === 0 ? (
        <Empty
          icon="grid"
          title="No panels yet"
          body="Ask the AI for a remote, like a movie-night panel."
        />
      ) : (
        <Card padded={false}>
          {panels.map((panel) => (
            <ListRow
              key={panel.id}
              testID={`panel-row-${panel.id}`}
              title={panel.name}
              subtitle={
                panel.description ??
                `${panel.sections.reduce((n, s) => n + s.widgets.length, 0)} controls`
              }
              onPress={() => router.push(`/panel/${panel.id}`)}
              onLongPress={() => onDelete(panel.id, panel.name)}
            />
          ))}
        </Card>
      )}
    </View>
  );
}

function FavoritesTab({
  onDelete,
}: {
  onDelete: (id: string, name: string) => void;
}) {
  const saved = useAppStore((s) => s.favorites);
  const programs = useAppStore((s) => s.programs);
  // A favourite whose program is gone (a removed built-in) is skipped.
  const exists = (id: string) => programs.some((p) => p.id === id) || findBuiltin(id) !== undefined;
  const favorites = saved.filter((f) => missingProgramIds(f.action, exists).length === 0);
  return (
    <View testID="library-favorites" style={styles.list}>
      {favorites.length === 0 ? (
        <Empty
          icon="bolt"
          title="No favorites yet"
          body="Save a look from Home or ask the AI to remember one."
        />
      ) : (
        <Card padded={false}>
          {favorites.map((fav) => (
            <ListRow
              key={fav.id}
              testID={`favorite-row-${fav.id}`}
              title={fav.name}
              subtitle={describeAction(fav.action)}
              onPress={() => {
                haptic("medium");
                void lamp.run(fav.action);
              }}
              onLongPress={() => onDelete(fav.id, fav.name)}
            />
          ))}
        </Card>
      )}
    </View>
  );
}

function ProgramsTab({ onDelete }: { onDelete: (p: LightProgram) => void }) {
  const lampProfile = useLampProfile();
  const { width } = useWindowDimensions();
  const contentWidth = Math.min(width, MaxContentWidth) - 2 * gutter(width);
  const segments = lampProfile.segments;
  const programs = useAppStore((s) => s.programs);
  const playing = usePlayerState();
  // Previews only tick while this tab is the one on screen.
  const focused = useIsFocused();
  return (
    <View testID="library-programs" style={styles.groups}>
      {programGroups(programs).map((group) => (
        <ProgramGrid
          key={group.id}
          title={group.title}
          programs={group.programs}
          width={contentWidth}
          segments={segments}
          playingId={playing.programId}
          active={focused}
          onOpen={(p) => router.push(`/program/${p.id}`)}
          onLongPress={group.id === "yours" ? onDelete : undefined}
          onPlay={(p) => void player.play(p)}
          onStop={() => player.stop()}
        />
      ))}
    </View>
  );
}

function IdeasTab({
  onDelete,
}: {
  onDelete: (id: string, name: string) => void;
}) {
  const ideas = useAppStore((s) => s.ideas);
  const addIdea = useAppStore((s) => s.addIdea);
  const [title, setTitle] = useState("");
  const [details, setDetails] = useState("");
  const add = () => {
    const name = title.trim();
    if (!name) return;
    addIdea({
      id: newId("idea"),
      title: name,
      details: details.trim(),
      createdAt: Date.now(),
      status: "new",
      source: "user",
    });
    haptic("success");
    setTitle("");
    setDetails("");
  };
  return (
    <View testID="library-ideas" style={styles.list}>
      <Card style={styles.form}>
        <AppText variant="h3">New idea</AppText>
        <TextField
          label="Title"
          value={title}
          onChangeText={setTitle}
          placeholder="A look I want"
          testID="library-ideas-title"
        />
        <TextField
          label="Details"
          value={details}
          onChangeText={setDetails}
          placeholder="What it should feel like"
          multiline
          testID="library-ideas-details"
        />
        <Button
          label="Add idea"
          onPress={add}
          disabled={title.trim().length === 0}
          testID="library-ideas-add"
        />
      </Card>
      {ideas.length === 0 ? (
        <Empty
          icon="bulb"
          title="No ideas yet"
          body="Jot one down above; the AI can turn it into a program later."
        />
      ) : (
        <Card padded={false}>
          {[...ideas].reverse().map((idea) => (
            <ListRow
              key={idea.id}
              testID={`idea-row-${idea.id}`}
              title={idea.title}
              subtitle={idea.details || idea.status}
              onLongPress={() => onDelete(idea.id, idea.title)}
            />
          ))}
        </Card>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  groups: {
    gap: Spacing.xl,
  },
  list: {
    gap: Spacing.lg,
  },
  form: {
    gap: Spacing.md,
  },
});
