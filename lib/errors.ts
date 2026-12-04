export class GhError extends Error {
  constructor(m: string, public status: number) { super(m); }
}
