import { render, screen } from '@testing-library/react-native';

import { Colors } from '@/constants/theme';

import { initialOf, personColor } from './Avatar';
import { PeopleChip } from './PeopleChip';

/** The initials are decoration for a screen reader (the chip's label says it all). */
const hidden = { includeHiddenElements: true };

describe('PeopleChip', () => {
  it('shows the count and the first three coloured initials', async () => {
    await render(<PeopleChip count={4} names={['Apurv', 'rahul', 'Maya', 'Zed']} />);
    expect(screen.getByText('4 here')).toBeOnTheScreen();
    expect(screen.getByTestId('people-chip').props.accessibilityLabel).toBe('4 people here');
    expect(screen.getByText('A', hidden)).toBeOnTheScreen();
    expect(screen.getByText('R', hidden)).toBeOnTheScreen();
    expect(screen.getByText('M', hidden)).toBeOnTheScreen();
    expect(screen.queryByText('Z', hidden)).toBeNull();
    expect(screen.getByTestId('people-chip-avatar-0')).toHaveStyle({ backgroundColor: Colors.accent });
    expect(screen.getByTestId('people-chip-avatar-1')).toHaveStyle({ backgroundColor: Colors.tileIndigo });
    expect(screen.getByTestId('people-chip-avatar-2')).toHaveStyle({ backgroundColor: Colors.tileTeal });
  });

  it('shows the count alone when the hub sent no names', async () => {
    await render(<PeopleChip count={1} names={[]} />);
    expect(screen.getByText('1 here')).toBeOnTheScreen();
    expect(screen.getByTestId('people-chip').props.accessibilityLabel).toBe('1 person here');
    expect(screen.queryByTestId('people-chip-avatar-0')).toBeNull();
  });
});

describe('avatars', () => {
  it('uses the first letter, upper case; a blank name gets a question mark', () => {
    expect(initialOf(' rahul')).toBe('R');
    expect(initialOf('')).toBe('?');
  });

  it("colours a person by their place among the people here, else by the name alone", () => {
    expect(personColor('Rahul', ['Apurv', 'Rahul'])).toBe('tileIndigo');
    expect(personColor('Rahul', [])).toBe(personColor('Rahul', ['Maya']));
  });
});
