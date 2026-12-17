package pk.edu.imdad.model;

import java.util.List;
import java.util.Objects;

/**
 * Immutable audit trace record capturing rule evaluation and committed transitions.
 *
 * @param seq global committed sequence number
 * @param eventId originating event identifier
 * @param caseId affected case identifier or null for global events
 * @param cycleId coordinator cycle identifier
 * @param factsRevision evaluated facts revision or null when not case-specific
 * @param policyHash active policy hash during evaluation
 * @param matchedRules ordered list of matched rule names
 * @param proposedEffects ordered list of rule effects or allocations proposed
 * @param actualChanges ordered list of state transitions actually committed
 * @param rejectedReasons ordered list of rejection or gate block reasons
 * @param oldUnitId previous bound unit ID when replaced or lost, else null
 * @param newUnitId new bound unit ID when allocated, else null
 * @param logicalTime simulation logical clock seconds
 */
public record Trace(
        long seq,
        String eventId,
        String caseId,
        long cycleId,
        Long factsRevision,
        String policyHash,
        List<String> matchedRules,
        List<String> proposedEffects,
        List<String> actualChanges,
        List<String> rejectedReasons,
        String oldUnitId,
        String newUnitId,
        long logicalTime
) {
    /**
     * Validates counters, identifiers, and copies lists immutably.
     */
    public Trace {
        ModelPreconditions.requireNonNegative(seq, "seq");
        Objects.requireNonNull(eventId, "eventId");
        ModelPreconditions.requireNonNegative(cycleId, "cycleId");
        if (factsRevision != null) {
            ModelPreconditions.requirePositive(factsRevision, "factsRevision");
        }
        ModelPreconditions.requireSha256Hex(policyHash, "policyHash");
        matchedRules = matchedRules == null ? List.of() : List.copyOf(matchedRules);
        proposedEffects = proposedEffects == null ? List.of() : List.copyOf(proposedEffects);
        actualChanges = actualChanges == null ? List.of() : List.copyOf(actualChanges);
        rejectedReasons = rejectedReasons == null ? List.of() : List.copyOf(rejectedReasons);
        ModelPreconditions.requireNonNegative(logicalTime, "logicalTime");
    }
}
