package pk.edu.imdad.model;

import java.util.Objects;

/**
 * Immutable snapshot of a simulated emergency unit.
 *
 * @param id unique unit ID
 * @param homeZone home zone ID in the synthetic graph
 * @param capability unit capability
 * @param serviceable whether the unit is currently in service
 * @param status derived status ({@code available}, {@code held}, {@code assigned}, or {@code unavailable})
 */
public record UnitSnapshot(
        String id,
        String homeZone,
        Capability capability,
        boolean serviceable,
        UnitStatus status
) {
    /**
     * Validates unit fields and status consistency.
     */
    public UnitSnapshot {
        ModelPreconditions.requireId(id, "unit.id");
        ModelPreconditions.requireId(homeZone, "unit.homeZone");
        Objects.requireNonNull(capability, "capability");
        Objects.requireNonNull(status, "status");
        if (!serviceable && status != UnitStatus.UNAVAILABLE) {
            throw new IllegalArgumentException("Unserviceable unit must have status UNAVAILABLE");
        }
        if (serviceable && status == UnitStatus.UNAVAILABLE) {
            throw new IllegalArgumentException("Serviceable unit cannot have status UNAVAILABLE");
        }
    }
}
