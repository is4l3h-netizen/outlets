/** Errors with a stable code and an Arabic message safe to show to users. */
export class AppError extends Error {
  constructor(
    public code: string,
    public userMessage: string,
    public status = 400,
  ) {
    super(`${code}: ${userMessage}`);
  }
}
export const notFound = (what = "العنصر") => new AppError("not_found", `${what} غير موجود`, 404);
export const forbidden = () => new AppError("forbidden", "ليست لديك صلاحية لهذا الإجراء", 403);
