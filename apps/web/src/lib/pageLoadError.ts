export class PageLoadError extends Error {
  constructor(readonly cause: unknown) {
    super('Could not load the page module');
  }
}
