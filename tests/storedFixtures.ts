/**
 * For tests that set up a family with useChoreStore.setState().
 *
 * In the app, whatever is in memory is also in IndexedDB. Actions that decide
 * from the stored rows (generation, deductions, edits) rely on that, so a
 * fixture that exists only in memory describes a state the app cannot be in.
 * This writes memory to the database just before each such action. Not for
 * stale-tab tests, where the two differ on purpose (staleTabWrites.test.ts).
 */
import { beforeEach } from 'vitest';
import { dbClear, dbPutMany } from '../src/db/indexedDB';
import { useChoreStore } from '../src/store/choreStore';

async function storeMemory(): Promise<void> {
  const { chores, instances, redemptions } = useChoreStore.getState();
  await dbClear('chores');
  await dbClear('choreInstances');
  await dbClear('rewardRedemptions');
  await dbPutMany('chores', chores);
  await dbPutMany('choreInstances', instances);
  await dbPutMany('rewardRedemptions', redemptions);
}

/** Call once at the top of a test file, after its imports. */
export function keepFixturesStored(): void {
  const { generateInstances, applyPenalty, grantBonusPoints, updateChore, setRequireApprovalDefault } =
    useChoreStore.getState();
  const stored = <A extends unknown[], R>(action: (...args: A) => Promise<R>) =>
    async (...args: A): Promise<R> => { await storeMemory(); return action(...args); };
  beforeEach(() => {
    useChoreStore.setState({
      generateInstances: stored(generateInstances),
      applyPenalty: stored(applyPenalty),
      grantBonusPoints: stored(grantBonusPoints),
      updateChore: stored(updateChore),
      setRequireApprovalDefault: stored(setRequireApprovalDefault),
    });
  });
}
