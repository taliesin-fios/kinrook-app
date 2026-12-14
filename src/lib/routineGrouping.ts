/**
 * Grouping today's chores into routines for display.
 *
 * The rule that contains all the risk here: **grouping happens AFTER
 * filtering, never before.** The chore screen computes its filtered list
 * exactly as it always has, then hands the result to groupByRoutine. A routine
 * whose chores are all filtered out simply produces no group.
 *
 * That ordering is what lets the filter pills, the describeInstance chokepoint,
 * the done/total counts and the all-done celebration carry on working
 * untouched - grouping is a pure render-time reshuffle of an already-correct
 * list, not a second place where "which chores count" gets decided. Grouping
 * first and filtering inside each group looks equivalent and is not: it reports
 * "2/5" on a tab that is only showing the 2.
 */
import { describeInstance } from './choreStatus';
import type { Chore, ChoreInstance, Routine } from '../types';

export interface RoutineGroup {
  routine: Routine;
  instances: ChoreInstance[];
  /** Counts 'waiting' as done - the child has finished it either way. */
  doneCount: number;
  /** Excludes skipped chores, matching the progress counts elsewhere. */
  totalCount: number;
}

export interface GroupedChores {
  groups: RoutineGroup[];
  /** Chores in no routine, or in one that no longer exists. Input order kept. */
  ungrouped: ChoreInstance[];
}

/** Sort key for a chore within its routine: explicit order first, then title. */
function withinRoutine(a: Chore | undefined, b: Chore | undefined): number {
  const ao = a?.routineOrder ?? Number.MAX_SAFE_INTEGER;
  const bo = b?.routineOrder ?? Number.MAX_SAFE_INTEGER;
  if (ao !== bo) return ao - bo;
  return (a?.title ?? '').localeCompare(b?.title ?? '');
}

export function groupByRoutine(
  instances: ChoreInstance[],
  chores: Chore[],
  routines: Routine[]
): GroupedChores {
  const choreById   = new Map(chores.map((c) => [c.id, c]));
  const routineById = new Map(routines.filter((r) => r.active).map((r) => [r.id, r]));

  const buckets = new Map<string, ChoreInstance[]>();
  const ungrouped: ChoreInstance[] = [];

  for (const inst of instances) {
    const chore = choreById.get(inst.choreId);
    const rid   = chore?.routineId;
    // A routineId pointing at a deleted or retired routine falls through to
    // ungrouped. Keying the map on the id alone would emit a headerless group
    // whose chores nobody could reach.
    if (rid && routineById.has(rid)) {
      if (!buckets.has(rid)) buckets.set(rid, []);
      buckets.get(rid)!.push(inst);
    } else {
      ungrouped.push(inst);
    }
  }

  const groups: RoutineGroup[] = [...buckets.entries()]
    .map(([rid, list]) => {
      const sorted = [...list].sort((a, b) =>
        withinRoutine(choreById.get(a.choreId), choreById.get(b.choreId))
      );
      let doneCount = 0;
      let totalCount = 0;
      for (const inst of sorted) {
        const bucket = describeInstance(inst, chores).bucket;
        if (bucket === null) continue;             // skipped - not part of the day
        totalCount++;
        if (bucket === 'done' || bucket === 'waiting') doneCount++;
      }
      return { routine: routineById.get(rid)!, instances: sorted, doneCount, totalCount };
    })
    .sort((a, b) => {
      if (a.routine.order !== b.routine.order) return a.routine.order - b.routine.order;
      return a.routine.title.localeCompare(b.routine.title);
    });

  return { groups, ungrouped };
}

/**
 * Sort order for a view that shows no groups at all (the Little view).
 *
 * Routine membership still matters there even without the headers: "get
 * dressed" should come before "brush teeth" because that is the order of the
 * morning, not because of how the titles happen to sort.
 */
export function sortByRoutineOrder(
  instances: ChoreInstance[],
  chores: Chore[],
  routines: Routine[]
): ChoreInstance[] {
  const choreById   = new Map(chores.map((c) => [c.id, c]));
  const routineById = new Map(routines.map((r) => [r.id, r]));

  const rank = (inst: ChoreInstance) => {
    const chore = choreById.get(inst.choreId);
    const routine = chore?.routineId ? routineById.get(chore.routineId) : undefined;
    return routine?.order ?? Number.MAX_SAFE_INTEGER;
  };

  return [...instances].sort((a, b) => {
    const ra = rank(a);
    const rb = rank(b);
    if (ra !== rb) return ra - rb;
    return withinRoutine(choreById.get(a.choreId), choreById.get(b.choreId));
  });
}
