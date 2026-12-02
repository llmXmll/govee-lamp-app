/**
 * RoomLamp under the default jest-expo environment (no CanvasKit, no `@jest-environment` docblock):
 * screens that show the lamp (Home, cards) test like this, so the Skia mock must not need CanvasKit.
 */
import { render, screen } from '@testing-library/react-native';

import type { RGB } from '@/lib/color';

import { RoomLamp } from './RoomLamp';

const colors: RGB[] = Array.from({ length: 15 }, (_, i) => ({ r: 120 + i * 9, g: 0, b: 20 }));

it('renders without CanvasKit', async () => {
  await render(<RoomLamp colors={colors} brightness={70} on size="lg" />);
  expect(screen.getByTestId('lamp-preview')).toHaveAccessibleName('Lamp on, 70% brightness');
  expect(screen.getAllByTestId(/^lamp-preview-seg-\d+$/)).toHaveLength(15);
});
