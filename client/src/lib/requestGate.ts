// Discard results from obsolete requests, including stale finally blocks.
export class RequestGate {
  private generation = 0;
  begin(): number { return ++this.generation; }
  snapshot(): number { return this.generation; }
  invalidate(): void { this.generation++; }
  isCurrent(token: number): boolean { return token === this.generation; }
}
