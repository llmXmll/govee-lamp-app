import { isValidIp } from './ip';

describe('isValidIp', () => {
  it.each(['192.168.1.42', ' 192.168.1.1 ', '10.0.0.1', '0.0.0.0', '255.255.255.255'])('accepts %j', (ip) => {
    expect(isValidIp(ip)).toBe(true);
  });

  it.each(['256.1.1.1', '192.168.1', '192.168.1.1.1', 'lamp.local', '', '192.168.1.-1', '1.2.3.4a', '1.2.3.1000'])('rejects %j', (ip) => {
    expect(isValidIp(ip)).toBe(false);
  });
});
