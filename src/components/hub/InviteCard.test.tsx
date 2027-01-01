import * as Clipboard from 'expo-clipboard';
import { fireEvent, render, screen } from '@testing-library/react-native';

import { InviteCard, qrModules } from './InviteCard';

jest.mock('@/lib/haptics', () => ({ haptic: jest.fn() }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(async () => true) }));

describe('InviteCard', () => {
  it('shows the hub link with its QR code and copies it', async () => {
    await render(<InviteCard url="http://apurvs-mac.local:8080" />);
    expect(screen.getByText('Invite friends')).toBeOnTheScreen();
    expect(screen.getByText('Scan the code or send the link. Works on this Wi-Fi.')).toBeOnTheScreen();
    expect(screen.getByText('http://apurvs-mac.local:8080')).toBeOnTheScreen();
    expect(screen.getByLabelText('QR code for the invite link')).toBeOnTheScreen();

    await fireEvent.press(screen.getByTestId('invite-copy'));
    expect(Clipboard.setStringAsync).toHaveBeenCalledWith('http://apurvs-mac.local:8080');
    expect(screen.getByText('Copied')).toBeOnTheScreen();
  });
});

describe('qrModules', () => {
  it('is a square QR code with the three finder patterns', () => {
    const m = qrModules('http://apurvs-mac.local:8080');
    expect(m.length).toBeGreaterThanOrEqual(21);
    expect(m.every((row) => row.length === m.length)).toBe(true);
    const finder = (y: number, x: number) => [0, 6].every((d) => m[y + d]!.slice(x, x + 7).every(Boolean)) && m[y + 3]![x + 3] === true && m[y + 1]![x + 1] === false;
    expect(finder(0, 0)).toBe(true);
    expect(finder(0, m.length - 7)).toBe(true);
    expect(finder(m.length - 7, 0)).toBe(true);
  });
});
