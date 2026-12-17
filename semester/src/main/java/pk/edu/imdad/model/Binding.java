package pk.edu.imdad.model;

import java.util.Objects;

/**
 * Immutable snapshot of an exclusive unit binding to a case capability.
 *
 * @param id deterministic binding identifier
 * @param caseId bound case ID
 * @param unitId bound unit ID
 * @param capability fulfilled capability
 * @param stage {@link BindingStage#HELD} or {@link BindingStage#ASSIGNED}
 * @param createdAt logical clock time when created
 * @param expiresAt logical expiry time for {@code HELD}, null for {@code ASSIGNED}
 * @param policyHash active policy hash authorizing the binding
 * @param factsRevision case facts revision authorizing the binding
 * @param etaSeconds travel estimate in whole seconds
 */
public record Binding(
        String id,
        String caseId,
        String unitId,
        Capability capability,
        BindingStage stage,
        long createdAt,
        Long expiresAt,
        String policyHash,
        long factsRevision,
        int etaSeconds
) {
    /**
     * Enforces stage-specific expiry invariants and nonnegative counters.
     */
    public Binding {
        ModelPreconditions.requireId(id, "binding.id");
        ModelPreconditions.requireId(caseId, "binding.caseId");
        ModelPreconditions.requireId(unitId, "binding.unitId");
        Objects.requireNonNull(capability, "capability");
        Objects.requireNonNull(stage, "stage");
        ModelPreconditions.requireNonNegative(createdAt, "createdAt");
        if (stage == BindingStage.HELD) {
            if (expiresAt == null || expiresAt <= createdAt) {
                throw new IllegalArgumentException("HELD binding requires expiresAt > createdAt");
            }
        } else if (expiresAt != null) {
            throw new IllegalArgumentException("ASSIGNED binding must have null expiresAt");
        }
        ModelPreconditions.requireSha256Hex(policyHash, "policyHash");
        ModelPreconditions.requirePositive(factsRevision, "factsRevision");
        if (etaSeconds < 0) {
            throw new IllegalArgumentException("etaSeconds must be nonnegative");
        }
    }
}
