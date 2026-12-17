package pk.edu.imdad.model;

import java.util.List;
import java.util.Objects;

/**
 * Immutable published snapshot of the entire simulation world.
 *
 * @param runId active simulation run ID
 * @param seq latest committed sequence number
 * @param now current logical clock seconds
 * @param activePolicy active policy summary
 * @param cases immutable case snapshots sorted by case ID
 * @param units immutable unit snapshots sorted by unit ID
 * @param bindings immutable active bindings sorted by binding ID
 * @param pendingOrder deterministic pending resolution order of waiting/open case IDs
 * @param alerts active alerts
 * @param traces audit trace records (latest 100 for state view or full view)
 */
public record WorldView(
        String runId,
        long seq,
        long now,
        PolicySummary activePolicy,
        List<CaseSnapshot> cases,
        List<UnitSnapshot> units,
        List<Binding> bindings,
        List<String> pendingOrder,
        List<Alert> alerts,
        List<Trace> traces
) {
    /**
     * Validates fields and copies all lists into unmodifiable collections.
     */
    public WorldView {
        ModelPreconditions.requireId(runId, "runId");
        ModelPreconditions.requireNonNegative(seq, "seq");
        ModelPreconditions.requireNonNegative(now, "now");
        Objects.requireNonNull(activePolicy, "activePolicy");
        cases = cases == null ? List.of() : List.copyOf(cases);
        units = units == null ? List.of() : List.copyOf(units);
        bindings = bindings == null ? List.of() : List.copyOf(bindings);
        pendingOrder = pendingOrder == null ? List.of() : List.copyOf(pendingOrder);
        alerts = alerts == null ? List.of() : List.copyOf(alerts);
        traces = traces == null ? List.of() : List.copyOf(traces);
    }
}
