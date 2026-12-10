/** `matchMedia` whose results a test can change. */
export class FakeMediaQueries {
  private readonly queries = new Map<string, EventTarget & { matches: boolean }>()

  private query(query: string) {
    let entry = this.queries.get(query)
    if (!entry) {
      entry = Object.assign(new EventTarget(), { matches: false, media: query })
      this.queries.set(query, entry)
    }
    return entry
  }

  matchMedia = (query: string) => this.query(query) as unknown as MediaQueryList

  set(query: string, matches: boolean): void {
    const entry = this.query(query)
    entry.matches = matches
    entry.dispatchEvent(new Event('change'))
  }
}
