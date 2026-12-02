import { render, screen, within } from '@testing-library/react-native';
import { Text } from 'react-native';

import { Colors, Type } from '@/constants/theme';

import { Screen } from './Screen';

describe('Screen', () => {
  it('shows the large title with its one-line description in body size, dimmed', async () => {
    await render(
      <Screen title="Library" subtitle="Your programs, panels and favourites">
        <Text>body</Text>
      </Screen>,
    );
    expect(screen.getByText('Library')).toHaveStyle({ fontSize: Type.title.fontSize, fontWeight: '700' });
    expect(screen.getByText('Your programs, panels and favourites')).toHaveStyle({ fontSize: Type.body.fontSize, color: Colors.textDim });
    expect(screen.getByText('Your programs, panels and favourites').props.numberOfLines).toBe(1);
  });

  it('puts headerRight on the title row only, so the description keeps the full width', async () => {
    await render(
      <Screen testID="ideas" title="Ideas" subtitle="Describe a look and Claude builds it" headerRight={<Text testID="pill">Claude</Text>}>
        <Text>body</Text>
      </Screen>,
    );
    const row = within(screen.getByTestId('ideas-title-row'));
    expect(row.getByText('Ideas')).toBeOnTheScreen();
    expect(row.getByTestId('pill')).toBeOnTheScreen();
    expect(row.queryByText('Describe a look and Claude builds it')).toBeNull();
    expect(screen.getByText('Describe a look and Claude builds it')).toBeOnTheScreen();
  });
});
