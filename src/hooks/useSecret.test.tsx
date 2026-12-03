import { act, renderHook, waitFor } from '@testing-library/react-native';

import { getSecret, setSecret } from '../lib/store/secrets';
import { useHubSecret, useSecret } from './useSecret';

const mockCallHub = jest.fn();
jest.mock('@/lib/hub/mode', () => ({ callHub: (...a: unknown[]) => mockCallHub(...a) }));

describe('useSecret', () => {
  it('loads the value, then save() updates it and value re-renders', async () => {
    await setSecret('goveeApiKey', 'first');
    const { result } = await renderHook(() => useSecret('goveeApiKey'));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.value).toBe('first');

    await act(async () => {
      await result.current.save('second');
    });
    expect(result.current.value).toBe('second');
    expect(await getSecret('goveeApiKey')).toBe('second');

    await act(async () => {
      await result.current.save(null);
    });
    expect(result.current.value).toBeNull();
  });
});

describe('useHubSecret', () => {
  it("a save through one copy updates every copy of that name (Settings' row follows its editor)", async () => {
    mockCallHub.mockImplementation(async (method: string) => (method === 'secrets.has' ? false : undefined));
    const { result } = await renderHook(() => ({
      row: useHubSecret('anthropicApiKey', true),
      editor: useHubSecret('anthropicApiKey', true),
      other: useHubSecret('githubToken', true),
    }));
    await waitFor(() => expect(result.current.row.set).toBe(false));

    await act(async () => {
      await result.current.editor.save(' sk-ant-key ');
    });
    expect(mockCallHub).toHaveBeenCalledWith('secrets.set', 'anthropicApiKey', 'sk-ant-key');
    expect(result.current.editor.set).toBe(true);
    expect(result.current.row.set).toBe(true);
    expect(result.current.other.set).toBe(false);

    await act(async () => {
      await result.current.editor.save(null);
    });
    expect(result.current.row.set).toBe(false);
  });
});
