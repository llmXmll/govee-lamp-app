import { act, renderHook, waitFor } from '@testing-library/react-native';

import { getSecret, setSecret } from '../lib/store/secrets';
import { useSecret } from './useSecret';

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
