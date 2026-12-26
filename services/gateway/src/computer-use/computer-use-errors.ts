export const COMPUTER_USE_ERROR_CODES = [
  "COMPUTER_USE_UNAVAILABLE", "COMPUTER_USE_BUSY", "COMPUTER_USE_NOT_FOUND",
  "COMPUTER_USE_CONTROL_REQUIRED", "COMPUTER_USE_LEASE_INVALID",
  "COMPUTER_USE_SENSITIVE_INPUT_BLOCKED", "COMPUTER_USE_VM_FAILED",
] as const;
export type ComputerUseErrorCode = typeof COMPUTER_USE_ERROR_CODES[number];
export interface ComputerUseActiveLeaseInfo {
  sessionId: string;
  taskBotId?: string;
  acquiredAt: string;
}
export interface ComputerUseErrorDetails {
  busyReason?: "shared_lease_occupied" | string;
  activeLease?: ComputerUseActiveLeaseInfo;
  activeSessionCount?: number;
}
export class ComputerUseError extends Error {
  constructor(
    readonly code: ComputerUseErrorCode,
    readonly details?: ComputerUseErrorDetails,
  ) {
    super(code);
    this.name = "ComputerUseError";
  }
}
// 绝不把底层错误 cause、动作文本或截图传给客户端。
export function computerUseErrorResponse(error: unknown) {
  const isCuError = error instanceof ComputerUseError;
  const code = isCuError ? error.code : "COMPUTER_USE_VM_FAILED";
  const details = isCuError ? error.details : undefined;
  const isSharedLeaseConflict = code === "COMPUTER_USE_BUSY" && details?.busyReason === "shared_lease_occupied";
  const status = code === "COMPUTER_USE_NOT_FOUND" ? 404
    : code === "COMPUTER_USE_UNAVAILABLE" ? 503
    : isSharedLeaseConflict ? 409
    : code === "COMPUTER_USE_BUSY" ? 429
    : code === "COMPUTER_USE_VM_FAILED" ? 502 : 409;
  const body: Record<string, unknown> = { error: code };
  if (isSharedLeaseConflict) {
    body.busyReason = "shared_lease_occupied";
    if (details?.activeLease) body.activeLease = details.activeLease;
    if (typeof details?.activeSessionCount === "number") body.activeSessionCount = details.activeSessionCount;
  }
  return { status, headers: { "Cache-Control": "no-store" }, body };
}
export function invalidControl(): never { throw new ComputerUseError("COMPUTER_USE_CONTROL_REQUIRED"); }
