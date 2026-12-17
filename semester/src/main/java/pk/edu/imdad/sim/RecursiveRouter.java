package pk.edu.imdad.sim;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import pk.edu.imdad.model.Candidate;
import pk.edu.imdad.model.Capability;
import pk.edu.imdad.model.UnitSnapshot;
import pk.edu.imdad.model.UnitStatus;
import pk.edu.imdad.model.WorldView;
import pk.edu.imdad.model.ZoneGraphView;
import pk.edu.imdad.model.ports.Router;

/**
 * Recursive connected-component router ranking eligible units by {@code (etaSeconds, unitId)}.
 */
public final class RecursiveRouter implements Router {
    /**
     * Creates a stateless recursive router.
     */
    public RecursiveRouter() {
    }

    /**
     * Ranks eligible free serviceable units across the entire connected component of {@code targetZoneId}.
     *
     * <p>Precondition: {@code graph}, {@code world}, {@code targetZoneId}, and {@code capability} are non-null.
     * <p>Postcondition: returns eligible candidates sorted by {@code (etaSeconds, unitId)} without mutating inputs.
     *
     * @param graph immutable zone graph projection
     * @param world immutable world snapshot
     * @param targetZoneId incident target zone
     * @param capability requested capability
     * @return eligible candidates ordered by {@code (etaSeconds, unitId)}
     */
    @Override
    public List<Candidate> rank(ZoneGraphView graph, WorldView world, String targetZoneId, Capability capability) {
        return search(graph, world, targetZoneId, capability, false);
    }

    /**
     * Ranks all reachable units matching {@code capability} including ineligible ones with exclusion reasons.
     *
     * <p>Precondition: {@code graph}, {@code world}, {@code targetZoneId}, and {@code capability} are non-null.
     * <p>Postcondition: eligible candidates appear first sorted by {@code (etaSeconds, unitId)}, followed by excluded units.
     *
     * @param graph immutable zone graph projection
     * @param world immutable world snapshot
     * @param targetZoneId incident target zone
     * @param capability requested capability
     * @return eligible and excluded candidates
     */
    public List<Candidate> rankAllWithExclusions(ZoneGraphView graph, WorldView world, String targetZoneId, Capability capability) {
        return search(graph, world, targetZoneId, capability, true);
    }

    private List<Candidate> search(
            ZoneGraphView graph,
            WorldView world,
            String targetZoneId,
            Capability capability,
            boolean includeExcluded
    ) {
        Objects.requireNonNull(graph, "graph");
        Objects.requireNonNull(world, "world");
        Objects.requireNonNull(targetZoneId, "targetZoneId");
        Objects.requireNonNull(capability, "capability");

        if (!graph.zones().contains(targetZoneId)) {
            return List.of();
        }

        Map<String, List<UnitSnapshot>> homeIndex = new HashMap<>();
        for (UnitSnapshot u : world.units()) {
            homeIndex.computeIfAbsent(u.homeZone(), k -> new ArrayList<>()).add(u);
        }

        Set<String> seen = new HashSet<>();
        List<Candidate> eligible = new ArrayList<>();
        List<Candidate> excluded = new ArrayList<>();

        visit(targetZoneId, targetZoneId, capability, graph, homeIndex, seen, eligible, excluded, includeExcluded);

        eligible.sort(Comparator.comparingInt(Candidate::etaSeconds).thenComparing(Candidate::unitId));
        if (!includeExcluded) {
            return List.copyOf(eligible);
        }
        excluded.sort(Comparator.comparing(Candidate::unitId));
        List<Candidate> combined = new ArrayList<>(eligible.size() + excluded.size());
        combined.addAll(eligible);
        combined.addAll(excluded);
        return List.copyOf(combined);
    }

    private void visit(
            String zone,
            String targetZoneId,
            Capability capability,
            ZoneGraphView graph,
            Map<String, List<UnitSnapshot>> homeIndex,
            Set<String> seen,
            List<Candidate> eligible,
            List<Candidate> excluded,
            boolean includeExcluded
    ) {
        if (!seen.add(zone)) {
            return;
        }
        List<UnitSnapshot> atHome = homeIndex.getOrDefault(zone, List.of());
        for (UnitSnapshot unit : atHome) {
            if (unit.capability() != capability) {
                continue;
            }
            Map<String, Integer> unitEtas = graph.etaMatrix().get(unit.id());
            Integer eta = unitEtas == null ? null : unitEtas.get(targetZoneId);
            if (!unit.serviceable()) {
                if (includeExcluded) {
                    excluded.add(new Candidate(unit.id(), unit.homeZone(), capability, eta == null ? 0 : eta, false, "UNAVAILABLE"));
                }
                continue;
            }
            if (unit.status() != UnitStatus.AVAILABLE) {
                if (includeExcluded) {
                    excluded.add(new Candidate(unit.id(), unit.homeZone(), capability, eta == null ? 0 : eta, false,
                            unit.status() == UnitStatus.HELD ? "ALREADY_HELD" : "ALREADY_ASSIGNED"));
                }
                continue;
            }
            if (eta == null) {
                if (includeExcluded) {
                    excluded.add(new Candidate(unit.id(), unit.homeZone(), capability, 0, false, "NO_ETA"));
                }
                continue;
            }
            eligible.add(new Candidate(unit.id(), unit.homeZone(), capability, eta, true, null));
        }

        for (String next : graph.adjacency().getOrDefault(zone, List.of())) {
            visit(next, targetZoneId, capability, graph, homeIndex, seen, eligible, excluded, includeExcluded);
        }
    }
}
