/**
 * A custom panel: its name (the emoji field is not shown), description, the rendered widgets,
 * Edit JSON and Delete (with confirmation).
 */
import { router, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { ActionRow, ConfirmSheet, Empty, JsonSheet, NavBar } from '@/components/library';
import { PanelRenderer } from '@/components/panels/PanelRenderer';
import { AppText, Card, Screen } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { PanelSpecSchema, type Panel, type PanelSpec } from '@/lib/panels/panel';
import { useAppStore } from '@/lib/store/store';


function specOf(panel: Panel): PanelSpec {
  const { id: _id, createdBy: _c, createdAt: _ca, updatedAt: _u, ...spec } = panel;
  return spec;
}

export default function PanelScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const panel = useAppStore((s) => s.panels.find((p) => p.id === id));
  const updatePanel = useAppStore((s) => s.updatePanel);
  const deletePanel = useAppStore((s) => s.deletePanel);
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const json = useMemo(() => (panel ? JSON.stringify(specOf(panel), null, 2) : ''), [panel]);

  if (!panel) {
    return (
      <Screen tabBar={false} testID="panel-screen">
        <NavBar back="Library" backHref="/library" title="Panel" testID="panel-nav" />
        <Empty icon="grid" title="Panel not found" body="It may have been deleted." />
      </Screen>
    );
  }

  const saveJson = (text: string): { error?: string } => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return { error: 'That is not valid JSON.' };
    }
    const result = PanelSpecSchema.safeParse(parsed);
    if (!result.success) {
      const issue = result.error.issues[0];
      return { error: issue ? `${issue.path.join('.') || 'panel'}: ${issue.message}` : 'That is not a panel.' };
    }
    updatePanel(panel.id, { ...result.data, updatedAt: Date.now() });
    return {};
  };
  const remove = () => {
    deletePanel(panel.id);
    setConfirming(false);
    if (router.canGoBack()) router.back();
    else router.replace('/library');
  };

  return (
    <Screen tabBar={false} testID="panel-screen">
      <NavBar back="Library" backHref="/library" title="Panel" testID="panel-nav" />
      <View>
        <AppText variant="h2">{panel.name}</AppText>
        {panel.description ? (
          <AppText color="textDim" style={styles.description}>
            {panel.description}
          </AppText>
        ) : null}
      </View>
      <PanelRenderer panel={panel} />
      <Card padded={false}>
        <ActionRow icon="edit" label="Edit JSON" onPress={() => setEditing(true)} testID="panel-edit-json" />
        <ActionRow icon="trash" label="Delete" destructive onPress={() => setConfirming(true)} testID="panel-delete" />
      </Card>
      <JsonSheet visible={editing} title="Edit JSON" initial={json} onSave={saveJson} onClose={() => setEditing(false)} testID="panel-json" />
      <ConfirmSheet
        visible={confirming}
        title={`Delete ${panel.name}?`}
        body="This cannot be undone."
        confirmLabel="Delete"
        onConfirm={remove}
        onCancel={() => setConfirming(false)}
        testID="panel-confirm"
      />
    </Screen>
  );
}


const styles = StyleSheet.create({
  description: {
    marginTop: Spacing.xs,
  },
});
