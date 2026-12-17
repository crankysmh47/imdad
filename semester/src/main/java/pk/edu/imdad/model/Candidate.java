package pk.edu.imdad.model;

import java.util.Objects;

/**
 * Immutable candidate unit ranking entry returned by recursive graph routing.
 *
 * @param unitId candidate unit ID
 * @param homeZone unit home zone ID
 * @param capability unit capability
 * @param etaSeconds estimated travel time in whole seconds (when eligible or known)
 * @param eligible whether the unit can currently be claimed
 * @param exclusionReason null if eligible, otherwise reason excluded (e.g., {@code UNAVAILABLE}, {@code ALREADY_BOUND}, {@code NO_ETA})
 */
public record Candidate(
        String unitId,
        String homeZone,
        Capability capability,
        int etaSeconds,
        boolean eligible,
        String exclusionReason
) {
    /**
     * Validates candidate fields.
     */
    public Candidate {
        ModelPreconditions.requireId(unitId, "unitId");
        ModelPreconditions.requireId(homeZone, "homeZone");
        Objects.requireNonNull(capability, "capability");
        if (etaSeconds < 0) {
            throw new IllegalArgumentException("etaSeconds must be nonnegative");
        }
    }
}
