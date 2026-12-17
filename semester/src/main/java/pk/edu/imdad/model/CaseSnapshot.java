package pk.edu.imdad.model;

import java.util.Collections;
import java.util.EnumMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;

/**
 * Immutable point-in-time snapshot of a simulated case.
 *
 * @param caseId unique case ID
 * @param revision monotonically increasing facts revision
 * @param facts current validated facts
 * @param pin current scene pin or null
 * @param decision latest evaluated IDRL decision or null
 * @param phase current case phase
 * @param missingCapabilities unmet requested capabilities
 * @param alerts active alerts on this case
 * @param candidates ordered candidates per requested capability (defensively copied)
 * @param openedSeq global sequence number when the case opened
 * @param generation material state generation counter
 */
public record CaseSnapshot(
        String caseId,
        long revision,
        Facts facts,
        Pin pin,
        Decision decision,
        CasePhase phase,
        List<Capability> missingCapabilities,
        List<Alert> alerts,
        Map<Capability, List<Candidate>> candidates,
        long openedSeq,
        long generation
) {
    /**
     * Defensively copies all nested collections into unmodifiable containers.
     */
    public CaseSnapshot {
        ModelPreconditions.requireId(caseId, "caseId");
        ModelPreconditions.requirePositive(revision, "revision");
        Objects.requireNonNull(facts, "facts");
        Objects.requireNonNull(phase, "phase");
        missingCapabilities = missingCapabilities == null ? List.of() : List.copyOf(missingCapabilities);
        alerts = alerts == null ? List.of() : List.copyOf(alerts);
        candidates = copyCandidates(candidates);
        ModelPreconditions.requireNonNegative(openedSeq, "openedSeq");
        ModelPreconditions.requirePositive(generation, "generation");
    }

    private static Map<Capability, List<Candidate>> copyCandidates(Map<Capability, List<Candidate>> input) {
        if (input == null || input.isEmpty()) {
            return Map.of();
        }
        EnumMap<Capability, List<Candidate>> copy = new EnumMap<>(Capability.class);
        for (Map.Entry<Capability, List<Candidate>> e : input.entrySet()) {
            if (e.getKey() != null && e.getValue() != null) {
                copy.put(e.getKey(), List.copyOf(e.getValue()));
            }
        }
        return Collections.unmodifiableMap(copy);
    }
}
