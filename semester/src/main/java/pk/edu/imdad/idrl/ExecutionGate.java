package pk.edu.imdad.idrl;

import java.util.List;
import java.util.Objects;
import pk.edu.imdad.model.Action;
import pk.edu.imdad.model.Capability;
import pk.edu.imdad.model.Decision;
import pk.edu.imdad.model.Facts;
import pk.edu.imdad.model.Hazard;
import pk.edu.imdad.model.HazardStatus;
import pk.edu.imdad.model.Pin;

/**
 * Independent runtime execution gate enforcing safety invariants regardless of policy text.
 */
public final class ExecutionGate {
    /**
     * Outcome of evaluating {@link ExecutionGate#check(Decision, Facts, Pin, boolean)}.
     *
     * @param policyConflict true if requested capabilities violate safety invariants or contradict action
     * @param allowHold true if new unit holds may be created for this case
     * @param permittedCapabilities capabilities permitted for allocation (empty if blocked)
     * @param rejectionReason machine-readable block reason or null when permitted
     */
    public record GateOutcome(
            boolean policyConflict,
            boolean allowHold,
            List<Capability> permittedCapabilities,
            String rejectionReason
    ) {
        /** Copies permitted capabilities immutably. */
        public GateOutcome {
            permittedCapabilities = permittedCapabilities == null ? List.of() : List.copyOf(permittedCapabilities);
        }
    }

    private ExecutionGate() {
    }

    /**
     * Validates a policy {@link Decision} against independent runtime safety invariants.
     *
     * @param decision raw IDRL decision
     * @param facts normalized facts
     * @param pin current scene pin or null
     * @param factsCurrent true when the decision matches the case's current facts revision
     * @return gate outcome controlling allocation
     */
    public static GateOutcome check(Decision decision, Facts facts, Pin pin, boolean factsCurrent) {
        Objects.requireNonNull(decision, "decision");
        Objects.requireNonNull(facts, "facts");

        boolean requestsFire = decision.resources().contains(Capability.FIRE);
        boolean fireEvidencedReported = facts.hazards().get(Hazard.FIRE) == HazardStatus.REPORTED
                && facts.evidenceFields().contains("hazards.fire");
        if (requestsFire && !fireEvidencedReported) {
            return new GateOutcome(
                    true,
                    false,
                    List.of(),
                    "POLICY_CONFLICT: fire capability requested without evidenced reported fire"
            );
        }

        if (decision.action() != Action.SUGGEST_DISPATCH && !decision.resources().isEmpty()) {
            return new GateOutcome(
                    true,
                    false,
                    List.of(),
                    "POLICY_CONFLICT: resources requested alongside non-dispatch action " + decision.action().wire()
            );
        }

        if (decision.action() != Action.SUGGEST_DISPATCH || decision.resources().isEmpty()) {
            return new GateOutcome(false, false, List.of(), null);
        }

        if (!factsCurrent) {
            return new GateOutcome(false, false, List.of(), "STALE_FACTS");
        }

        if (pin == null || !pin.confirmed()) {
            return new GateOutcome(false, false, List.of(), "UNCONFIRMED_PIN");
        }

        return new GateOutcome(false, true, decision.resources(), null);
    }
}
