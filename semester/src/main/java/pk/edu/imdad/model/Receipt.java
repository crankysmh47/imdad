package pk.edu.imdad.model;

import java.util.List;
import java.util.Objects;

/**
 * Immutable receipt returned upon committing or idempotently replaying a command.
 *
 * @param runId simulation run ID
 * @param eventId command event ID
 * @param seq global committed sequence number
 * @param eventType command type string
 * @param changedCaseIds ordered list of case IDs altered by this command
 * @param policyHash active policy hash after commit
 * @param logicalTime simulation logical clock seconds at commit
 * @param idempotentReplay true if returned from the idempotency cache without re-execution
 */
public record Receipt(
        String runId,
        String eventId,
        long seq,
        String eventType,
        List<String> changedCaseIds,
        String policyHash,
        long logicalTime,
        boolean idempotentReplay
) {
    /**
     * Validates receipt fields and copies case list immutably.
     */
    public Receipt {
        ModelPreconditions.requireId(runId, "runId");
        ModelPreconditions.requireId(eventId, "eventId");
        ModelPreconditions.requireNonNegative(seq, "seq");
        if (eventType == null || eventType.isBlank()) {
            throw new IllegalArgumentException("eventType must be nonblank");
        }
        changedCaseIds = changedCaseIds == null ? List.of() : List.copyOf(changedCaseIds);
        ModelPreconditions.requireSha256Hex(policyHash, "policyHash");
        ModelPreconditions.requireNonNegative(logicalTime, "logicalTime");
    }
}
