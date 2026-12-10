import { useQuery } from '@tanstack/react-query'
import { settingsKeys, taskDetail } from '@/api/settings'

const DETAIL_MS = 2000

/** The record of a running task, which carries what its events do not: the rate and, for the
 * resource files, whether they are downloaded or checked. */
export function useTaskDetail(taskId: string | undefined) {
  const detail = useQuery({
    queryKey: [...settingsKeys.tasks, taskId],
    queryFn: ({ signal }) => taskDetail(taskId!, signal),
    enabled: taskId !== undefined,
    refetchInterval: DETAIL_MS,
  })
  return taskId === undefined
    ? undefined
    : (detail.data as (typeof detail.data & { action?: string }) | undefined)
}
