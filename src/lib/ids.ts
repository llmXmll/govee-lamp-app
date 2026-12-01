/** Short unique id: `${prefix}-` + lowercase base36, e.g. "prog-lq3k9a1x7f2m". Not cryptographic. */
let counter = 0;

export function newId(prefix: string): string {
  counter = (counter + 1) % 1296; // 36^2
  const seq = counter.toString(36).padStart(2, '0');
  let rand = '';
  for (let i = 0; i < 5; i++) rand += Math.floor(Math.random() * 36).toString(36);
  return `${prefix}-${Date.now().toString(36)}${seq}${rand}`;
}
