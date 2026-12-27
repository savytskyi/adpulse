import { parseRecomputationArgs } from '../../../scripts/recomputeAttribution';

describe('attribution recomputation arguments', () => {
  it('only counts unless --apply is given, and includes the last day', () => {
    const args = ['--workspaceId=workspace-1', '--from=2026-03-01', '--to=2026-03-31'];
    expect(parseRecomputationArgs(args)).toEqual({
      apply: false, scope: { workspaceId: 'workspace-1', fromDate: new Date('2026-03-01'), toDate: new Date('2026-04-01') },
    });
    expect(parseRecomputationArgs([...args, '--apply']).apply).toBe(true);
  });

  it.each([
    [['--from=2026-03-01', '--to=2026-03-31', '--apply']],
    [['--workspaceId=w', '--apply']],
    [['--workspaceId=w', '--from=2026-03-31', '--to=2026-03-01']],
    [['--workspaceId=w', '--from=2026-02-30', '--to=2026-03-01']],
    [['--workspaceId=w', '--from=2026-03-01', '--to=2026-03-31', '--aply']],
    [['--workspaceId=w', '--from=2026-03-01', '--to=2026-03-31', '--apply=false']],
  ])('refuses %j', (args) => {
    expect(() => parseRecomputationArgs(args)).toThrow('Usage');
  });
});
