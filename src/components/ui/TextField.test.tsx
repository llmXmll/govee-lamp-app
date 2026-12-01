import { fireEvent, render, screen } from '@testing-library/react-native';

import { TextField } from './TextField';

describe('TextField', () => {
  it('shows the label, names the input after it and reports typing', async () => {
    const onChangeText = jest.fn();
    await render(<TextField testID="ip" label="Lamp IP address" value="" onChangeText={onChangeText} placeholder="192.168.1.42" />);
    expect(screen.getByText('Lamp IP address')).toBeOnTheScreen();
    const input = screen.getByLabelText('Lamp IP address');
    expect(input).toBe(screen.getByTestId('ip'));
    expect(screen.getByPlaceholderText('192.168.1.42')).toBe(input);
    await fireEvent.changeText(input, '192.168.1.7');
    expect(onChangeText).toHaveBeenCalledWith('192.168.1.7');
  });

  it('shows the current value', async () => {
    await render(<TextField testID="name" value="Movie night" onChangeText={jest.fn()} />);
    expect(screen.getByTestId('name')).toHaveDisplayValue('Movie night');
  });

  it('secure hides the text, turns off autocorrect and still reports typing', async () => {
    const onChangeText = jest.fn();
    await render(<TextField testID="key" label="Claude API key" value="sk-ant-123" secure onChangeText={onChangeText} />);
    const input = screen.getByTestId('key');
    expect(input).toHaveProp('secureTextEntry', true);
    expect(input).toHaveProp('autoCorrect', false);
    await fireEvent.changeText(input, 'sk-ant-456');
    expect(onChangeText).toHaveBeenCalledWith('sk-ant-456');
  });

  it('is not secure by default', async () => {
    await render(<TextField testID="name" value="" onChangeText={jest.fn()} />);
    expect(screen.getByTestId('name')).toHaveProp('secureTextEntry', false);
  });

  it('passes multiline, autoCapitalize and keyboardType through', async () => {
    await render(
      <TextField testID="url" value="" onChangeText={jest.fn()} multiline autoCapitalize="none" keyboardType="url" />,
    );
    const input = screen.getByTestId('url');
    expect(input).toHaveProp('multiline', true);
    expect(input).toHaveProp('autoCapitalize', 'none');
    expect(input).toHaveProp('keyboardType', 'url');
  });
});
