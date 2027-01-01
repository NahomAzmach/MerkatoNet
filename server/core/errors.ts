/** An expected refusal. The message is written for the person who will read it. */
export class AppError extends Error {
  constructor(message: string, readonly status = 400, readonly code = "invalid", readonly details?: unknown) {
    super(message);
  }
}
export const notFound = (what: string) => new AppError(`${what} was not found.`, 404, "not_found");
