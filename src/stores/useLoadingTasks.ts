import { create } from 'zustand';
import type { LoadingTask } from '../components/ui/LoadingStatus';

export const useLoadingTasks = create<{ tasks: Map<number, LoadingTask> }>(() => ({ tasks: new Map() }));
let nextTaskId = 0;

export function beginLoading(label: string) {
  const id = ++nextTaskId;
  useLoadingTasks.setState(({ tasks }) => ({ tasks: new Map(tasks).set(id, { label }) }));
  return () => useLoadingTasks.setState((state) => {
    if (!state.tasks.has(id)) return state;
    const tasks = new Map(state.tasks);
    tasks.delete(id);
    return { tasks };
  });
}

export async function runLoading<T>(label: string, action: () => Promise<T>): Promise<T> {
  const done = beginLoading(label);
  try {
    return await action();
  } finally {
    done();
  }
}
