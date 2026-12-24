/** Erreur destinée à l'utilisateur : son message est affiché tel quel. */
export class AppError extends Error {
  constructor(readonly statusCode: number, message: string) {
    super(message);
  }
}
export const notFound = (what: string) => new AppError(404, `${what} introuvable.`);
