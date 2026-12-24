import type { LoraModel } from '@/api/loraModels'
import type { ProjectSummary, TaskView } from '@/api/projects'
import { projectState, projectTask, type ProjectState, type TrainedModel } from './state'

/** How the model list is ordered. */
export type ModelSort = 'recent' | 'name' | 'steps' | 'status'

export const MODEL_SORTS: readonly ModelSort[] = ['recent', 'name', 'steps', 'status']

/** Text as search compares it: width and case folded, katakana read as hiragana, so that
 * かずま finds カズマ and ｶｽﾞﾏ. */
export function searchForm(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[ァ-ヶ]/g, (char) => String.fromCharCode(char.charCodeAt(0) - 0x60))
}

/** Whether `name` holds every word of `query`; an empty query matches every name. */
export function matchesSearch(name: string, query: string): boolean {
  const haystack = searchForm(name)
  return searchForm(query)
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => haystack.includes(word))
}

const collator = new Intl.Collator('ja', { numeric: true, sensitivity: 'base' })

/** Working projects first, then the trained, then those not trained yet. */
const STATUS_RANK: Record<ProjectState['kind'], number> = {
  training: 0,
  preprocessing: 1,
  transcribing: 2,
  downloading: 3,
  trained: 4,
  unusable: 5,
  ready: 6,
  untrained: 7,
  empty: 8,
}

const later = (a: string, b: string) => (a < b ? 1 : a > b ? -1 : 0)

export function sortProjects(
  projects: readonly ProjectSummary[],
  sort: ModelSort,
  trained: Map<string, TrainedModel>,
  tasks: readonly TaskView[] | undefined,
): ProjectSummary[] {
  const byName = (a: ProjectSummary, b: ProjectSummary) => collator.compare(a.name, b.name)
  const recent = (a: ProjectSummary, b: ProjectSummary) =>
    later(a.updated, b.updated) || byName(a, b)
  const steps = (project: ProjectSummary) => trained.get(project.id)?.step ?? -1
  const rank = (project: ProjectSummary) =>
    STATUS_RANK[
      projectState(project, projectTask(tasks, project.root), trained.get(project.id)).kind
    ]
  const compare = {
    recent,
    name: byName,
    steps: (a: ProjectSummary, b: ProjectSummary) => steps(b) - steps(a) || byName(a, b),
    status: (a: ProjectSummary, b: ProjectSummary) => rank(a) - rank(b) || recent(a, b),
  }[sort]
  return [...projects].sort(compare)
}

/** Imported models have no status of their own: that order lists them by recency. */
export function sortLoraModels(loraModels: readonly LoraModel[], sort: ModelSort): LoraModel[] {
  const byName = (a: LoraModel, b: LoraModel) => collator.compare(a.name, b.name)
  const recent = (a: LoraModel, b: LoraModel) => later(a.created, b.created) || byName(a, b)
  const compare = {
    recent,
    name: byName,
    steps: (a: LoraModel, b: LoraModel) => (b.step ?? -1) - (a.step ?? -1) || byName(a, b),
    status: recent,
  }[sort]
  return [...loraModels].sort(compare)
}
