export type GatewayHealthRelayE2eeInfo = {
  enabled: boolean;
  gatewayId: string;
  publicKey: string;
  safetyNumber: string;
};

export type GatewayHealthInput = {
  gatewayName: string;
  gatewayVersion: string;
  gatewayInstanceId?: string;
  runningCommit?: string;
  buildVerification?: "verified" | "mismatch" | "missing";
  startedAt?: string;
  relayE2ee?: GatewayHealthRelayE2eeInfo;
};

export function buildGatewayHealthResponse(
  input: GatewayHealthInput,
  now: () => Date = () => new Date(),
) {
  return {
    ok: true as const,
    gatewayName: input.gatewayName,
    gatewayVersion: input.gatewayVersion,
    timestamp: now().toISOString(),
    ...(input.gatewayInstanceId ? { gatewayInstanceId: input.gatewayInstanceId } : {}),
    ...(input.runningCommit ? { runningCommit: input.runningCommit } : {}),
    ...(input.buildVerification ? { buildVerification: input.buildVerification } : {}),
    ...(input.startedAt ? { startedAt: input.startedAt } : {}),
    ...(input.relayE2ee ? { relayE2ee: input.relayE2ee } : {}),
  };
}
