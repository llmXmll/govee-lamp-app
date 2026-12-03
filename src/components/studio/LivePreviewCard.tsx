/**
 * Studio's PreviewCard fed by the live preview (usePreviewFrame: the player's frames while a program
 * plays, else the lamp). On its own, so a frame re-renders this card only, not the tab around it
 * (the painter strip, swatches and chips); memo'd, so the tab's own re-renders pass it by.
 */
import { memo } from 'react';

import { usePreviewFrame } from '@/hooks/usePlayer';

import { PreviewCard, type PreviewCardProps } from './PreviewCard';

export type LivePreviewCardProps = Omit<PreviewCardProps, 'colors' | 'brightness' | 'on' | 'animatedFrame'>;

export const LivePreviewCard = memo(function LivePreviewCard(props: LivePreviewCardProps) {
  const preview = usePreviewFrame();
  return <PreviewCard {...props} colors={preview.colors} brightness={preview.brightness} on={preview.on} />;
});
