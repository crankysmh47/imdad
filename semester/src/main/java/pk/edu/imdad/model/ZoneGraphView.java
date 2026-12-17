package pk.edu.imdad.model;

import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Immutable read-only projection of a zone routing graph passed to workers and routers.
 *
 * @param zones ordered set of known zone IDs
 * @param adjacency symmetric adjacency lists per zone in deterministic sorted order
 * @param etaMatrix nested map {@code unitId -> (zoneId -> etaSeconds)}
 */
public record ZoneGraphView(
        Set<String> zones,
        Map<String, List<String>> adjacency,
        Map<String, Map<String, Integer>> etaMatrix
) {
    /**
     * Defensively copies all nested sets and maps into unmodifiable containers.
     */
    public ZoneGraphView {
        zones = zones == null ? Set.of() : Set.copyOf(zones);
        adjacency = copyAdjacency(adjacency);
        etaMatrix = copyEtaMatrix(etaMatrix);
    }

    private static Map<String, List<String>> copyAdjacency(Map<String, List<String>> src) {
        if (src == null || src.isEmpty()) {
            return Map.of();
        }
        Map<String, List<String>> copy = new LinkedHashMap<>();
        for (Map.Entry<String, List<String>> e : src.entrySet()) {
            copy.put(e.getKey(), List.copyOf(e.getValue()));
        }
        return Collections.unmodifiableMap(copy);
    }

    private static Map<String, Map<String, Integer>> copyEtaMatrix(Map<String, Map<String, Integer>> src) {
        if (src == null || src.isEmpty()) {
            return Map.of();
        }
        Map<String, Map<String, Integer>> copy = new LinkedHashMap<>();
        for (Map.Entry<String, Map<String, Integer>> e : src.entrySet()) {
            copy.put(e.getKey(), Collections.unmodifiableMap(new LinkedHashMap<>(e.getValue())));
        }
        return Collections.unmodifiableMap(copy);
    }
}
