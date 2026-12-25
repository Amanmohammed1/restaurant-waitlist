/** An error with a message that is safe and useful to show to the person using the app. */
export class AppError extends Error {
  constructor(
    public statusCode: number,
    message: string,
  ) {
    super(message);
  }
}
export const notFound = (what: string) => new AppError(404, `${what} was not found.`);
