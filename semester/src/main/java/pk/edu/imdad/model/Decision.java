package pk.edu.imdad.model;

import java.util.List;
import java.util.Objects;

/**
 * Immutable output produced by evaluating an IDRL policy over case facts.
 *
 * @param action primary triage action (defaults to {@link Action#CLARIFY})
 * @param urgency triage urgency (defaults to {@link Urgency#UNKNOWN})
 * @param resources deduplicated ordered list of requested unit capabilities
 * @param rules ordered list of matched rule names
 * @param notes ordered list of emitted notes
 * @param policyHash SHA-256 hex digest of the evaluated policy
 * @param factsRevision case facts revision evaluated
 */
public record Decision(
        Action action,
        Urgency urgency,
        List<Capability> resources,
        List<String> rules,
        List<String> notes,
        String policyHash,
        long factsRevision
) {
    /**
     * Validates non-null fields and copies lists immutably.
     */
    public Decision {
        Objects.requireNonNull(action, "action");
        Objects.requireNonNull(urgency, "urgency");
        resources = resources == null ? List.of() : List.copyOf(resources);
        rules = rules == null ? List.of() : List.copyOf(rules);
        notes = notes == null ? List.of() : List.copyOf(notes);
        ModelPreconditions.requireSha256Hex(policyHash, "policyHash");
        ModelPreconditions.requirePositive(factsRevision, "factsRevision");
    }
}
