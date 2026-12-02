import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { ColorWheel } from '@/components/color/ColorWheel';
import { QUICK_COLORS } from '@/components/color/palettes';
import { Swatches } from '@/components/color/Swatches';
import { AppText } from '@/components/ui/AppText';
import { Button } from '@/components/ui/Button';
import { Sheet } from '@/components/ui/Sheet';
import { Spacing } from '@/constants/theme';
import { parseHex, toHex, type RGB } from '@/lib/color';

export type WheelSheetProps = {
  visible: boolean;
  title?: string;
  value: RGB;
  /** Every change while the sheet is open (wheel drags at most every 50 ms, swatch taps). */
  onChange: (rgb: RGB) => void;
  onClose: () => void;
  testID?: string;
};

/** The "more colours" sheet: the hue wheel, the quick swatches and the picked hex, then Done. */
export function WheelSheet({ visible, title = 'Pick a colour', value, onChange, onClose, testID }: WheelSheetProps) {
  const prefix = testID ?? 'wheel-sheet';
  const [color, setColor] = useState(value);
  useEffect(() => {
    if (visible) setColor(value);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);
  const pick = (rgb: RGB) => {
    setColor(rgb);
    onChange(rgb);
  };
  return (
    <Sheet visible={visible} onClose={onClose} title={title} testID={prefix}>
      <View style={styles.body}>
        <ColorWheel value={color} onChange={pick} onChangeEnd={pick} testID={`${prefix}-wheel`} />
        <AppText variant="caption" color="textDim" mono center>
          {toHex(color)}
        </AppText>
        <Swatches
          colors={QUICK_COLORS}
          selected={toHex(color)}
          onSelect={(hex) => {
            const rgb = parseHex(hex);
            if (rgb) pick(rgb);
          }}
          testID={`${prefix}-swatch`}
        />
        <Button label="Done" onPress={onClose} full testID={`${prefix}-done`} />
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: {
    alignItems: 'stretch',
    gap: Spacing.lg,
    paddingBottom: Spacing.lg,
  },
});
