import type { Action } from './actions';
import { missingProgramIds } from './availability';

const exists = (id: string) => id === 'builtin-rainbow-flow' || id === 'prog-1';

describe('missingProgramIds', () => {
  it('is empty for actions that name no program, or only known ones', () => {
    expect(missingProgramIds({ kind: 'color', color: '#ff0000' }, exists)).toEqual([]);
    expect(missingProgramIds({ kind: 'runProgram', programId: 'prog-1' }, exists)).toEqual([]);
  });

  it('names an unknown program id, once, including inside a sequence', () => {
    expect(missingProgramIds({ kind: 'runProgram', programId: 'builtin-campfire' }, exists)).toEqual(['builtin-campfire']);
    const seq: Action = {
      kind: 'sequence',
      steps: [
        { kind: 'runProgram', programId: 'builtin-campfire' },
        { kind: 'wait', ms: 10 },
        { kind: 'runProgram', programId: 'builtin-campfire' },
        { kind: 'runProgram', programId: 'gone-too' },
      ],
    };
    expect(missingProgramIds(seq, exists)).toEqual(['builtin-campfire', 'gone-too']);
  });
});
