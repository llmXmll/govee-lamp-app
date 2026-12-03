/**
 * @jest-environment node
 */
import { parseTestPorts } from '../src/testPorts';

test('unset or empty: the real lamp ports (null)', () => {
  expect(parseTestPorts(undefined)).toBeNull();
  expect(parseTestPorts('')).toBeNull();
  expect(parseTestPorts('  ')).toBeNull();
});

test('three port numbers: the fake lamp ports', () => {
  expect(parseTestPorts('{"scan":51001,"listen":0,"command":51003}')).toEqual({ scan: 51001, listen: 0, command: 51003 });
});

test.each(['nope', '[]', 'null', '{"scan":1,"command":2}', '{"scan":0,"listen":0,"command":2}', '{"scan":1,"listen":0,"command":70000}', '{"scan":"1","listen":0,"command":2}', '{"scan":1.5,"listen":0,"command":2}'])(
  'anything else is an error: %s',
  (raw) => {
    expect(parseTestPorts(raw)).toBeInstanceOf(Error);
  },
);
