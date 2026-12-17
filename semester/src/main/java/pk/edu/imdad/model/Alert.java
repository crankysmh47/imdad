package pk.edu.imdad.model;

import java.util.List;
import java.util.Objects;

/**
 * Immutable alert raised on a case (such as shortage escalation, policy conflict, or manual review).
 *
 * @param code alert code
 * @param caseId associated case ID
 * @param message human-readable alert text
 * @param createdAt logical clock time in seconds when raised
 * @param missingCapabilities unmet capabilities if shortage-related
 */
public record Alert(
        String code,
        String caseId,
        String message,
        long createdAt,
        List<Capability> missingCapabilities
) {
    /**
     * Validates fields and copies capability list immutably.
     */
    public Alert {
        if (code == null || code.isBlank()) {
            throw new IllegalArgumentException("Alert code must be nonblank");
        }
        ModelPreconditions.requireId(caseId, "caseId");
        message = Objects.requireNonNull(message, "message");
        ModelPreconditions.requireNonNegative(createdAt, "createdAt");
        missingCapabilities = missingCapabilities == null ? List.of() : List.copyOf(missingCapabilities);
    }
}
